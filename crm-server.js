/**
 * Fashion Brand Mini-CRM Server
 * Multi-intent segmentation + post-campaign matplotlib analytics.
 */

require("dotenv").config();

const path = require("path");
const fs = require("fs");
const { execFile } = require("child_process");
const { promisify } = require("util");
const express = require("express");
const axios = require("axios");
const { createClient } = require("@supabase/supabase-js");

const execFileAsync = promisify(execFile);

const app = express();
const PORT = process.env.CRM_PORT || 3000;
const CHANNEL_URL = process.env.CHANNEL_SERVICE_URL || "http://localhost:4000";
const CALLBACK_URL = process.env.CALLBACK_URL || "http://localhost:3000/api/webhooks/receipt";
const PYTHON_BIN = process.env.PYTHON_BIN || "python3";
const AI_SCRIPT = path.join(__dirname, "ai_generator.py");
const CHART_PATH = path.join(__dirname, "public", "charts", "latest_campaign.png");

let supabase = null;
const activeCampaigns = new Map();
let useLocal = false;
const LOCAL_DB_PATH = path.join(__dirname, "data", "mock_db.json");

function initSupabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key || url.includes("your-project")) {
    console.warn("[crm] SUPABASE_URL or key missing — set .env before running campaigns");
    // Fallback to a small local JSON dataset so the app remains functional
    useLocal = true;
    try { ensureLocalDB(); } catch (e) { console.warn('[crm] Local DB ensure failed', e.message); }
    return null;
  }
  supabase = createClient(url, key);
  console.log("[crm] Supabase client initialized");
  return supabase;
}

initSupabase();

fs.mkdirSync(path.join(__dirname, "public", "charts"), { recursive: true });

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ─── Helpers ──────────────────────────────────────────────────────────────────

function tokenize(text = "") {
  return text.toLowerCase().split(/[\s_\-/]+/).filter((t) => t.length > 1);
}

const KEYWORD_SYNONYMS = {
  trousers: ["pants", "trouser", "linen"],
  pants: ["trousers", "trouser", "linen"],
  jacket: ["denim", "outerwear"],
  dress: ["midi", "floral", "gown"],
  sweater: ["knit", "jumper", "outerwear"],
  bag: ["tote", "handbag"],
};

function keywordMatches(text = "", keyword = "") {
  const hay = text.toLowerCase();
  const tokens = tokenize(keyword);
  const expanded = new Set(tokens);
  for (const t of tokens) {
    (KEYWORD_SYNONYMS[t] || []).forEach((s) => expanded.add(s));
  }
  return [...expanded].some((t) => {
    const stem = t.endsWith("s") ? t.slice(0, -1) : t;
    return hay.includes(t) || (stem.length > 2 && hay.includes(stem));
  });
}

function productMatchesKeyword(product, keyword) {
  const blob = [product.name, product.category, product.slug.replace(/_/g, " ")].join(" ");
  return keywordMatches(blob, keyword);
}

function pickChannel(shopper) {
  if (shopper.phone) return "WhatsApp";
  if (shopper.email) return "Email";
  return "SMS";
}

function suggestCampaignChannel(targets) {
  const counts = { WhatsApp: 0, Email: 0, SMS: 0 };
  for (const t of targets) counts[t.channel] = (counts[t.channel] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "WhatsApp";
}

function recipientForChannel(shopper, channel) {
  if (channel === "Email") return shopper.email;
  return shopper.phone || shopper.email;
}

function sizeMatches(product, preferredSize) {
  const sizes = product.available_sizes || [];
  return sizes.includes("Universal") || sizes.includes(preferredSize);
}

async function runPython(task, extraArgs = []) {
  const { stdout } = await execFileAsync(PYTHON_BIN, [AI_SCRIPT, "--task", task, ...extraArgs], {
    env: { ...process.env },
    timeout: 120000,
    maxBuffer: 1024 * 512,
  });
  return JSON.parse(stdout.trim());
}

async function parseMarketerIntent(marketerPrompt) {
  try {
    const result = await runPython("parse-intent", ["--prompt", marketerPrompt]);
    return {
      intent: result.intent || "product_recommendation",
      keyword: result.keyword || marketerPrompt.toLowerCase(),
    };
  } catch (err) {
    console.warn("[crm] Intent parse failed, using fallback:", err.message);
    return { intent: "product_recommendation", keyword: marketerPrompt.toLowerCase() };
  }
}

async function generateBatchCopy(payloads) {
  if (!payloads.length) return [];
  try {
    return await runPython("generate-batch", ["--batch-json", JSON.stringify(payloads)]);
  } catch (err) {
    console.warn('[crm] generate-batch failed, falling back to simple templates:', err.message);
    return payloads.map((p) => ({
      ...p,
      message: `${p.shopper_name.split(' ')[0]}, we found ${p.targeted_product_name} in size ${p.preferred_size}. Thanks for shopping with us!`,
    }));
  }
}

async function generateAnalyticsChart(campaignStartAt) {
  try {
    const args = ["--campaign-start", campaignStartAt];
    const result = await runPython("generate-chart", args);
    console.log("[crm] Analytics chart generated:", result.chart_path || CHART_PATH);
    return { ok: true, chartUrl: `/charts/latest_campaign.png?t=${Date.now()}`, metrics: result.metrics };
  } catch (err) {
    console.error("[crm] Chart generation failed:", err.message);
    return { ok: false, error: err.message };
  }
}

// ---- Local DB helpers (fallback when Supabase is not configured) ----
function ensureLocalDB() {
  try {
    const dir = path.dirname(LOCAL_DB_PATH);
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(LOCAL_DB_PATH)) {
      const sample = {
        products: [
          { id: "p1", name: "Denim Jacket", category: "jacket", slug: "denim_jacket", available_sizes: ["S","M","L"], inventory_count: 5, is_on_sale: false },
          { id: "p2", name: "Knit Sweater", category: "sweater", slug: "knit_sweater", available_sizes: ["M","L"], inventory_count: 8, is_on_sale: true }
        ],
        shoppers: [
          { id: "s1", name: "Alice Green", preferred_size: "M", email: "alice@example.com", phone: "", wishlist: ["denim_jacket"], search_history: [ { search_term: "denim jacket", searched_at: new Date().toISOString() } ] },
          { id: "s2", name: "Bob Stone", preferred_size: "L", email: "bob@example.com", phone: "+1555123456", wishlist: [], search_history: [ { search_term: "knit sweater", searched_at: new Date().toISOString() }, { search_term: "sweater", searched_at: new Date().toISOString() } ] }
        ],
        communications: []
      };
      fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(sample, null, 2));
      console.log('[crm] Created local mock DB at', LOCAL_DB_PATH);
    }
  } catch (err) {
    console.error('[crm] ensureLocalDB error:', err.message);
  }
}

function loadLocalDB() {
  try {
    return JSON.parse(fs.readFileSync(LOCAL_DB_PATH, 'utf8'));
  } catch (err) {
    console.error('[crm] loadLocalDB failed:', err.message);
    return { products: [], shoppers: [], communications: [] };
  }
}

function saveLocalDB(db) {
  try {
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(db, null, 2));
  } catch (err) {
    console.error('[crm] saveLocalDB failed:', err.message);
  }
}

async function getProductsLocal() {
  const db = loadLocalDB();
  return db.products || [];
}

async function getShoppersLocal() {
  const db = loadLocalDB();
  return db.shoppers || [];
}

async function getCommunicationsLocal() {
  const db = loadLocalDB();
  return db.communications || [];
}

async function insertCommunicationLocal(record) {
  const db = loadLocalDB();
  const id = (Math.random().toString(36).slice(2, 10));
  const now = new Date().toISOString();
  const comm = { id, status: record.status || 'pending', created_at: now, updated_at: now, ...record };
  db.communications = db.communications || [];
  db.communications.push(comm);
  saveLocalDB(db);
  return comm;
}

async function updateCommunicationLocal(id, patch) {
  const db = loadLocalDB();
  db.communications = db.communications || [];
  const idx = db.communications.findIndex((c) => c.id === id);
  if (idx === -1) return null;
  db.communications[idx] = { ...db.communications[idx], ...patch, updated_at: new Date().toISOString() };
  saveLocalDB(db);
  return db.communications[idx];
}


function buildTarget(shopper, product, searchTerm, campaignIntent) {
  return {
    shopper_id: shopper.id,
    shopper_name: shopper.name,
    preferred_size: shopper.preferred_size,
    targeted_product_name: product.name,
    product_slug: product.slug,
    product_category: product.category,
    search_term: searchTerm,
    is_on_sale: product.is_on_sale,
    campaign_intent: campaignIntent,
    channel: pickChannel(shopper),
    email: shopper.email,
    phone: shopper.phone,
  };
}

function countKeywordSearches(searches, keyword) {
  return searches.filter((s) => keywordMatches(s.search_term, keyword)).length;
}

/**
 * Intent-specific Supabase segmentation.
 */
async function segmentShoppers({ intent, keyword }) {
  let products = [];
  let shoppers = [];
  let allComms = [];

  if (supabase && !useLocal) {
    const [{ data: prodData, error: prodErr }, { data: shopData, error: shopErr }] = await Promise.all([
      supabase.from("products").select("*"),
      supabase.from("shoppers").select("*, search_history(*)"),
    ]);
    if (prodErr) throw prodErr;
    if (shopErr) throw shopErr;
    products = prodData || [];
    shoppers = shopData || [];
    const { data: commData } = await supabase.from("communications").select("shopper_id");
    allComms = commData || [];
  } else {
    products = await getProductsLocal();
    shoppers = await getShoppersLocal();
    allComms = await getCommunicationsLocal();
  }

  const messagedShoppers = new Set((allComms || []).map((c) => c.shopper_id));
  const targetMap = new Map();

  for (const shopper of shoppers || []) {
    const searches = shopper.search_history || [];
    const wishlist = shopper.wishlist || [];
    const candidates = [];

    for (const product of products || []) {
      if (!productMatchesKeyword(product, keyword)) continue;
      if (!sizeMatches(product, shopper.preferred_size)) continue;

      const matchingSearches = searches.filter((s) =>
        keywordMatches(s.search_term, keyword) || keywordMatches(s.search_term, product.name)
      );
      const wishlistHit = wishlist.includes(product.slug);
      const searchHits = matchingSearches.length;

      let eligible = false;

      if (intent === "back_in_stock") {
        eligible = product.inventory_count > 0 && (wishlistHit || searchHits > 0);
      } else if (intent === "continue_shopping_discount") {
        eligible = searchHits >= 2 && !messagedShoppers.has(shopper.id);
      } else if (intent === "sale") {
        eligible = product.is_on_sale && product.inventory_count > 0 && (wishlistHit || searchHits > 0);
      } else {
        // product_recommendation
        eligible = product.inventory_count > 0 && (wishlistHit || searchHits > 0);
      }

      if (!eligible) continue;

      const bestSearch =
        matchingSearches.sort(
          (a, b) => new Date(b.searched_at) - new Date(a.searched_at)
        )[0]?.search_term || product.name;

      candidates.push({
        product,
        search_term: bestSearch,
        score: searchHits + (wishlistHit ? 2 : 0) + (product.is_on_sale && intent === "sale" ? 3 : 0),
      });
    }

    if (!candidates.length) continue;
    candidates.sort((a, b) => b.score - a.score);
    const top = candidates[0];
    targetMap.set(shopper.id, buildTarget(shopper, top.product, top.search_term, intent));
  }

  return Array.from(targetMap.values());
}

async function dispatchToChannel(communication, shopper, channel) {
  const payload = {
    communicationId: communication.id,
    recipient: recipientForChannel(shopper, channel),
    channel,
    message: communication.message_body,
    callbackUrl: CALLBACK_URL,
  };

  try {
    await axios.post(`${CHANNEL_URL}/channel/send`, payload, { timeout: 5000 });
    console.log(`[crm] Dispatched ${communication.id} via ${channel}`);
  } catch (err) {
    console.error(`[crm] Channel dispatch failed for ${communication.id}:`, err.message);
    if (supabase && !useLocal) {
      await supabase.from("communications").update({ status: "failed" }).eq("id", communication.id);
    } else {
      await updateCommunicationLocal(communication.id, { status: "failed" });
    }
  }
}

function trackCampaign(commIds, startedAt) {
  activeCampaigns.set(startedAt, { commIds, startedAt, chartGenerated: false });
}

async function checkCampaignCompletion(startedAt) {
  const campaign = activeCampaigns.get(startedAt);
  if (!campaign || campaign.chartGenerated) return;
  let data = [];
  if (supabase && !useLocal) {
    const { data: commData, error } = await supabase.from("communications").select("id, status").in("id", campaign.commIds);
    if (error || !commData?.length) return;
    data = commData;
  } else {
    const comms = await getCommunicationsLocal();
    data = (comms || []).filter((c) => campaign.commIds.includes(c.id));
    if (!data.length) return;
  }

  const terminal = new Set(["delivered", "read", "clicked", "failed"]);
  const allDone = data.every((c) => terminal.has(c.status) || c.status === "sent");
  const anyClicked = data.some((c) => ["clicked", "read", "delivered", "failed"].includes(c.status));

  if (allDone && anyClicked) {
    campaign.chartGenerated = true;
    await generateAnalyticsChart(startedAt);
  }
}

async function sendCampaign(targets, campaignStartAt) {
  const enriched = await generateBatchCopy(targets);
  const created = [];
  const commIds = [];

  for (const entry of enriched) {
    let shopper = null;
    if (supabase && !useLocal) {
      const { data, error } = await supabase.from("shoppers").select("*").eq("id", entry.shopper_id).single();
      if (error || !data) continue;
      shopper = data;
    } else {
      const shoppers = await getShoppersLocal();
      shopper = (shoppers || []).find((s) => s.id === entry.shopper_id);
      if (!shopper) continue;
    }

    let comm = null;
    if (supabase && !useLocal) {
      const { data, error } = await supabase
        .from("communications")
        .insert({
          shopper_id: entry.shopper_id,
          channel: entry.channel,
          status: "pending",
          message_body: entry.message,
          product_slug: entry.product_slug,
          search_term: entry.search_term,
        })
        .select()
        .single();
      if (error) {
        console.error(`[crm] Insert failed for ${entry.shopper_name}:`, error.message);
        continue;
      }
      comm = data;
    } else {
      comm = await insertCommunicationLocal({
        shopper_id: entry.shopper_id,
        channel: entry.channel,
        status: "pending",
        message_body: entry.message,
        product_slug: entry.product_slug,
        search_term: entry.search_term,
      });
    }

    commIds.push(comm.id);
    created.push({ ...comm, shopper_name: entry.shopper_name, message_preview: entry.message });
    dispatchToChannel(comm, shopper, entry.channel);
  }

  if (commIds.length) {
    trackCampaign(commIds, campaignStartAt);
    setTimeout(() => generateAnalyticsChart(campaignStartAt), 8000);
  }

  return created;
}

// ─── Routes ───────────────────────────────────────────────────────────────────

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.get("/api/communications", async (_req, res) => {
  try {
    if (supabase && !useLocal) {
      const { data, error } = await supabase
        .from("communications")
        .select("*, shoppers(name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      res.json(
        (data || []).map((row) => ({
          id: row.id,
          shopper_id: row.shopper_id,
          shopper_name: row.shoppers?.name || "Unknown",
          channel: row.channel,
          status: row.status,
          message_body: row.message_body,
          product_slug: row.product_slug,
          search_term: row.search_term,
          created_at: row.created_at,
          updated_at: row.updated_at,
        }))
      );
    } else {
      const comms = await getCommunicationsLocal();
      const shoppers = await getShoppersLocal();
      const out = (comms || [])
        .slice()
        .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
        .map((row) => ({
          id: row.id,
          shopper_id: row.shopper_id,
          shopper_name: (shoppers.find((s) => s.id === row.shopper_id) || {}).name || "Unknown",
          channel: row.channel,
          status: row.status,
          message_body: row.message_body,
          product_slug: row.product_slug,
          search_term: row.search_term,
          created_at: row.created_at,
          updated_at: row.updated_at,
        }));
      res.json(out);
    }
  } catch (err) {
    console.error("[crm] GET /api/communications:", err.message);
    res.status(500).json({ error: "Failed to fetch communications" });
  }
});

app.post("/api/campaign/analyze-intent", async (req, res) => {
  const { marketerPrompt } = req.body;
  if (!marketerPrompt?.trim()) {
    return res.status(400).json({ error: "marketerPrompt is required" });
  }

  try {
    const parsed = await parseMarketerIntent(marketerPrompt);
    const targets = await segmentShoppers(parsed);

    if (!targets.length) {
      return res.json({
        intent: parsed.intent,
        keyword: parsed.keyword,
        suggestedChannel: "WhatsApp",
        targets: [],
        message: `No shoppers matched intent '${parsed.intent}' for keyword '${parsed.keyword}'`,
      });
    }

    const withPreviews = await generateBatchCopy(targets);

    res.json({
      intent: parsed.intent,
      keyword: parsed.keyword,
      suggestedChannel: suggestCampaignChannel(targets),
      targets: withPreviews.map((t) => ({
        shopper_id: t.shopper_id,
        shopper_name: t.shopper_name,
        preferred_size: t.preferred_size,
        targeted_product_name: t.targeted_product_name,
        product_slug: t.product_slug,
        product_category: t.product_category,
        search_term: t.search_term,
        is_on_sale: t.is_on_sale,
        campaign_intent: t.campaign_intent,
        channel: t.channel,
        message_preview: t.message,
      })),
    });
  } catch (err) {
    console.error("[crm] analyze-intent error:", err.message);
    res.status(500).json({ error: "Intent analysis failed", detail: err.message });
  }
});

app.post("/api/campaign/approve-send", async (req, res) => {
  if (!supabase && !useLocal) return res.status(503).json({ error: "Supabase not configured" });

  const { targets } = req.body;
  if (!Array.isArray(targets) || !targets.length) {
    return res.status(400).json({ error: "targets array is required" });
  }

  try {
    const campaignStartAt = new Date().toISOString();
    const created = await sendCampaign(targets, campaignStartAt);

    res.json({
      message: `Campaign sent to ${created.length} shopper(s)`,
      created: created.length,
      communications: created,
      campaignStartAt,
      chartUrl: `/charts/latest_campaign.png`,
    });
  } catch (err) {
    console.error("[crm] approve-send error:", err.message);
    res.status(500).json({ error: "Campaign send failed", detail: err.message });
  }
});

app.post("/api/campaign/generate-chart", async (req, res) => {
  const { campaignStartAt } = req.body;
  const result = await generateAnalyticsChart(campaignStartAt || new Date().toISOString());
  res.json(result);
});

app.post("/api/campaign/trigger-back-in-stock", async (req, res) => {
  if (!supabase && !useLocal) return res.status(503).json({ error: "Supabase not configured" });

  try {
    const parsed = req.body?.marketerPrompt
      ? await parseMarketerIntent(req.body.marketerPrompt)
      : { intent: "back_in_stock", keyword: "" };
    const targets = await segmentShoppers(parsed);

    if (!targets.length) {
      return res.json({ message: "No matching shoppers found", created: 0, communications: [] });
    }

    const campaignStartAt = new Date().toISOString();
    const created = await sendCampaign(targets, campaignStartAt);
    res.json({
      message: `Campaign triggered for ${created.length} shopper(s)`,
      created: created.length,
      communications: created,
      campaignStartAt,
    });
  } catch (err) {
    console.error("[crm] trigger-back-in-stock error:", err.message);
    res.status(500).json({ error: "Campaign trigger failed", detail: err.message });
  }
});

app.post("/api/webhooks/receipt", async (req, res) => {
  const { communicationId, status } = req.body;

  if (!communicationId || !status) {
    return res.status(400).json({ error: "communicationId and status are required" });
  }

  const valid = ["pending", "sent", "delivered", "read", "clicked", "failed"];
  if (!valid.includes(status)) {
    return res.status(400).json({ error: `Invalid status: ${status}` });
  }

  try {
    let updated = null;
    if (supabase && !useLocal) {
      const { data, error } = await supabase
        .from("communications")
        .update({ status })
        .eq("id", communicationId)
        .select()
        .single();
      if (error) {
        return res.status(404).json({ error: "Communication not found or update failed" });
      }
      updated = data;
    } else {
      const u = await updateCommunicationLocal(communicationId, { status });
      if (!u) return res.status(404).json({ error: "Communication not found or update failed" });
      updated = u;
    }

    console.log(`Communication [${communicationId}] updated to [${status}]`);

    for (const [startedAt, campaign] of activeCampaigns.entries()) {
      if (campaign.commIds.includes(communicationId)) {
        checkCampaignCompletion(startedAt);
      }
    }

    res.json({ ok: true, communication: updated });
  } catch (err) {
    console.error("[crm] Webhook error:", err.message);
    res.status(500).json({ error: "Webhook processing failed" });
  }
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "crm", supabase: !!supabase });
});

app.use((err, _req, res, _next) => {
  console.error("[crm] Unhandled error:", err.message);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`[crm] Fashion Brand Mini-CRM running on http://localhost:${PORT}`);
}).on("error", (err) => {
  console.error(`[crm] Failed to start on port ${PORT}:`, err.message);
  process.exit(1);
});
