#!/usr/bin/env python3
"""
AI Copilot & Recommendation Engine
Tasks:
  parse-intent      — classify intent + extract keyword (OpenAI two-step)
  generate-batch    — intent-aware personalized copy per shopper
  generate-chart    — matplotlib pre/post engagement chart from Supabase
"""

import utils.session
import argparse
import json
import os
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

VALID_INTENTS = frozenset({
    "back_in_stock",
    "sale",
    "continue_shopping_discount",
    "product_recommendation",
})

INTENT_COPY_GUIDANCE = {
    "back_in_stock": (
        "Focus ONLY on the item being back in stock. Do NOT mention sales or discounts."
    ),
    "sale": (
        "Highlight that the item is on sale with urgency. Mention the discount opportunity."
    ),
    "continue_shopping_discount": (
        "Acknowledge their repeated browsing and offer an exclusive continue-shopping discount. "
        "Make it feel like a reward for their interest."
    ),
    "product_recommendation": (
        "Recommend the product as a perfect match based on their search behavior. "
        "Be consultative, not pushy."
    ),
}


# ─── Step 1: Intent extraction ────────────────────────────────────────────────

def _rule_classify_intent(prompt: str) -> str:
    text = prompt.lower()
    if any(w in text for w in ("back in stock", "restocked", "back-in-stock", "available again")):
        return "back_in_stock"
    if any(w in text for w in ("continue shopping", "keep browsing", "browsing", "loyal")):
        return "continue_shopping_discount"
    if any(w in text for w in ("sale", "discount", "on sale", "markdown", "deal")):
        return "sale"
    return "product_recommendation"


def _rule_extract_keyword(prompt: str) -> str:
    text = prompt.lower().strip()
    patterns = [
        r"(?:searching|looking|interested)\s+(?:for|at|in)\s+(.+?)(?:\s+and|\s*$|\.|,)",
        r"(?:find|target)\s+(?:everyone|users|shoppers)?\s*(?:searching|looking)?\s*(?:for)?\s+(.+?)(?:\s+and|\s*$|\.|,)",
    ]
    for pat in patterns:
        m = re.search(pat, text, re.IGNORECASE)
        if m:
            kw = re.sub(r"\b(a|an|the|some|their|them)\b", "", m.group(1)).strip()
            if kw:
                return kw
    cleaned = re.sub(
        r"\b(find|everyone|users|shoppers|send|drop|text|message|campaign|who|"
        r"discount|polite|give|offer|with|and|the|a|an)\b",
        "",
        text,
    ).strip()
    return cleaned or "fashion"


def parse_intent_openai(marketer_prompt: str) -> dict:
    """Two-step OpenAI classification → { intent, keyword }."""
    system = (
        "You are a CRM intent classifier for a fashion brand. "
        "Analyze the marketer prompt and return ONLY valid JSON with two keys:\n"
        '  "intent": one of back_in_stock | sale | continue_shopping_discount | product_recommendation\n'
        '  "keyword": the target product/category keyword (e.g. "denim jacket", "boots", "sweater")\n'
        "No markdown, no explanation."
    )

    if os.environ.get("OPENAI_API_KEY"):
        from openai import OpenAI

        client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
        response = client.chat.completions.create(
            model=os.environ.get("OPENAI_MODEL", "gpt-4o-mini"),
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": marketer_prompt},
            ],
            max_tokens=80,
            temperature=0,
            response_format={"type": "json_object"},
        )
        raw = response.choices[0].message.content.strip()
        parsed = json.loads(raw)
        intent = parsed.get("intent", "product_recommendation")
        if intent not in VALID_INTENTS:
            intent = _rule_classify_intent(marketer_prompt)
        return {
            "intent": intent,
            "keyword": parsed.get("keyword", _rule_extract_keyword(marketer_prompt)).strip().lower(),
        }

    # Rule-based fallback when OpenAI key is absent
    return {
        "intent": _rule_classify_intent(marketer_prompt),
        "keyword": _rule_extract_keyword(marketer_prompt),
    }


# ─── Step 2: Intent-aware copy generation ───────────────────────────────────────

def build_copy_prompt(entry: dict) -> str:
    channel = entry.get("channel", "WhatsApp")
    name = entry["shopper_name"]
    term = entry.get("search_term", "similar styles")
    size = entry.get("preferred_size", "M")
    product = entry.get("targeted_product_name", "a curated piece")
    campaign_intent = entry.get("campaign_intent", "product_recommendation")
    guidance = INTENT_COPY_GUIDANCE.get(campaign_intent, INTENT_COPY_GUIDANCE["product_recommendation"])

    return (
        "You are an elite retail strategist. "
        f"Write a short, personalized, highly engaging {channel} message to {name}. "
        f"They have been searching for '{term}' and their preferred size is {size}. "
        f"The matched product is: {product}. "
        f"Campaign intent: {campaign_intent}. {guidance} "
        "Keep it short, polite, and conclude with a warm thank you for shopping with us. "
        "Return ONLY the message text, under 160 characters."
    )


def generate_copy_dynamic(entry: dict) -> str:
    first = entry["shopper_name"].split()[0]
    term = entry.get("search_term", "your recent searches")
    size = entry.get("preferred_size", "M")
    product = entry.get("targeted_product_name", "something special")
    intent = entry.get("campaign_intent", "product_recommendation")

    templates = {
        "back_in_stock": (
            f"Hi {first}! Great news — {product} in size {size} is back in stock "
            f"after your searches for '{term}'. Grab yours today. Thank you for shopping with us!"
        ),
        "sale": (
            f"{first}, {product} (size {size}) is on sale now — perfect timing after "
            f"your interest in '{term}'. Shop the deal today. Thanks for being with us!"
        ),
        "continue_shopping_discount": (
            f"Hi {first}! We noticed your repeated searches for '{term}'. "
            f"Enjoy an exclusive discount on {product} in size {size}. Thank you for shopping with us!"
        ),
        "product_recommendation": (
            f"{first}, based on your searches for '{term}', we think {product} "
            f"in size {size} is your perfect match. Thank you for shopping with us!"
        ),
    }
    return templates.get(intent, templates["product_recommendation"])[:160]


def generate_copy_llm(entry: dict) -> str:
    prompt = build_copy_prompt(entry)

    if os.environ.get("OPENAI_API_KEY"):
        from openai import OpenAI

        client = OpenAI(api_key=os.environ["OPENAI_API_KEY"])
        response = client.chat.completions.create(
            model=os.environ.get("OPENAI_MODEL", "gpt-4o-mini"),
            messages=[{"role": "user", "content": prompt}],
            max_tokens=100,
            temperature=0.8,
        )
        return response.choices[0].message.content.strip()[:160]

    if os.environ.get("ANTHROPIC_API_KEY"):
        import anthropic

        client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
        response = client.messages.create(
            model=os.environ.get("ANTHROPIC_MODEL", "claude-3-5-haiku-20241022"),
            max_tokens=100,
            messages=[{"role": "user", "content": prompt}],
        )
        return response.content[0].text.strip()[:160]

    return generate_copy_dynamic(entry)


def generate_batch(entries: list) -> list:
    results = []
    for entry in entries:
        try:
            message = generate_copy_llm(entry)
        except Exception as exc:
            print(f"[ai_generator] Copy error for {entry.get('shopper_name')}: {exc}", file=sys.stderr)
            message = generate_copy_dynamic(entry)
        results.append({**entry, "message": message})
    return results


# ─── Step 3: Matplotlib analytics chart ───────────────────────────────────────

def _fetch_communications(campaign_start: str | None) -> list:
    """Read communications from Supabase REST API."""
    import urllib.request

    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or os.environ.get("SUPABASE_ANON_KEY", "")
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and key required for chart generation")

    api_url = f"{url}/rest/v1/communications?select=status,created_at&order=created_at.asc"
    req = urllib.request.Request(
        api_url,
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode())


def _compute_metrics(rows: list, campaign_start: str | None) -> dict:
    """Split communications into pre-campaign baseline and post-campaign cohort."""
    start_dt = None
    if campaign_start:
        start_dt = datetime.fromisoformat(campaign_start.replace("Z", "+00:00"))

    pre = {"delivered": 0, "clicked": 0, "failed": 0, "total": 0}
    post = {"delivered": 0, "clicked": 0, "failed": 0, "total": 0}

    for row in rows:
        status = row.get("status", "")
        created = row.get("created_at", "")
        try:
            created_dt = datetime.fromisoformat(created.replace("Z", "+00:00"))
        except (ValueError, AttributeError):
            created_dt = datetime.now(timezone.utc)

        bucket = post if (start_dt and created_dt >= start_dt) else pre
        bucket["total"] += 1
        if status in ("delivered", "read"):
            bucket["delivered"] += 1
        elif status == "clicked":
            bucket["clicked"] += 1
            bucket["delivered"] += 1
        elif status == "failed":
            bucket["failed"] += 1

    def rates(bucket):
        total = bucket["total"] or 1
        return {
            "delivery_rate": round((bucket["delivered"] / total) * 100, 1),
            "click_rate": round((bucket["clicked"] / total) * 100, 1),
            "fail_rate": round((bucket["failed"] / total) * 100, 1),
        }

    return {"pre": rates(pre), "post": rates(post), "pre_n": pre["total"], "post_n": post["total"]}


def generate_engagement_chart(campaign_start: str | None = None) -> str:
    """Build dual-bar pre/post chart and save to public/charts/latest_campaign.png."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    rows = _fetch_communications(campaign_start)
    metrics = _compute_metrics(rows, campaign_start)

    labels = ["Delivery Rate %", "Click Rate %", "Fail Rate %"]
    pre_vals = [metrics["pre"]["delivery_rate"], metrics["pre"]["click_rate"], metrics["pre"]["fail_rate"]]
    post_vals = [metrics["post"]["delivery_rate"], metrics["post"]["click_rate"], metrics["post"]["fail_rate"]]

    x = range(len(labels))
    width = 0.35

    fig, ax = plt.subplots(figsize=(9, 5))
    bars_pre = ax.bar([i - width / 2 for i in x], pre_vals, width, label=f"Pre-Campaign (n={metrics['pre_n']})", color="#94a3b8")
    bars_post = ax.bar([i + width / 2 for i in x], post_vals, width, label=f"Post-Campaign (n={metrics['post_n']})", color="#e94560")

    ax.set_ylabel("Rate (%)")
    ax.set_title("User Engagement Metrics (Pre vs Post Message)")
    ax.set_xticks(list(x))
    ax.set_xticklabels(labels)
    ax.legend()
    ax.set_ylim(0, max(max(pre_vals + post_vals, default=0) * 1.3, 10))

    for bars in (bars_pre, bars_post):
        for bar in bars:
            h = bar.get_height()
            ax.annotate(f"{h:.1f}%", xy=(bar.get_x() + bar.get_width() / 2, h),
                        xytext=(0, 3), textcoords="offset points", ha="center", fontsize=8)

    out_dir = Path(__file__).parent / "public" / "charts"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / "latest_campaign.png"
    plt.tight_layout()
    plt.savefig(out_path, bbox_inches="tight", dpi=120)
    plt.close()

    print(json.dumps({"chart_path": str(out_path), "metrics": metrics}))
    return str(out_path)


# ─── CLI ──────────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(description="AI Copilot & Recommendation Engine")
    parser.add_argument(
        "--task",
        choices=["parse-intent", "generate-batch", "generate-single", "generate-chart"],
        required=True,
    )
    parser.add_argument("--prompt", help="Marketer natural-language prompt")
    parser.add_argument("--batch-json", help="JSON array of shopper payloads")
    parser.add_argument("--entry-json", help="Single shopper payload JSON")
    parser.add_argument("--campaign-start", help="ISO timestamp marking campaign start")
    args = parser.parse_args()

    if args.task == "parse-intent":
        if not args.prompt:
            print(json.dumps({"error": "prompt required"}))
            sys.exit(1)
        result = parse_intent_openai(args.prompt)
        print(json.dumps(result))

    elif args.task == "generate-batch":
        if not args.batch_json:
            print(json.dumps({"error": "batch-json required"}))
            sys.exit(1)
        results = generate_batch(json.loads(args.batch_json))
        print(json.dumps(results))

    elif args.task == "generate-single":
        if not args.entry_json:
            print(json.dumps({"error": "entry-json required"}))
            sys.exit(1)
        entry = json.loads(args.entry_json)
        message = generate_copy_llm(entry)
        print(json.dumps({**entry, "message": message}))

    elif args.task == "generate-chart":
        generate_engagement_chart(args.campaign_start)


if __name__ == "__main__":
    main()
