const { useState, useEffect, useCallback, useRef } = React;

const STATUS_STYLES = {
  pending:   "bg-amber-100 text-amber-800",
  sent:      "bg-blue-100 text-blue-800",
  delivered: "bg-emerald-100 text-emerald-800",
  read:      "bg-emerald-100 text-emerald-700",
  clicked:   "bg-green-100 text-green-800",
  failed:    "bg-red-100 text-red-800",
};

const INTENT_LABELS = {
  back_in_stock: "Back in Stock",
  sale: "Sale / Discount",
  continue_shopping_discount: "Continue Shopping Discount",
  product_recommendation: "Product Recommendation",
};

function StatusPill({ status }) {
  const cls = STATUS_STYLES[status] || STATUS_STYLES.pending;
  return (
    <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize ${cls}`}>
      {status}
    </span>
  );
}

function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4500);
    return () => clearTimeout(t);
  }, [onClose]);

  const colors = { success: "bg-emerald-700", error: "bg-red-700", info: "bg-blue-700" };
  return (
    <div className={`fixed bottom-6 right-6 z-50 px-5 py-3 rounded-xl text-white text-sm font-medium shadow-xl ${colors[type]}`}>
      {message}
    </div>
  );
}

function ChatBubble({ role, content }) {
  const isUser = role === "user";
  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] px-4 py-3 rounded-2xl text-sm leading-relaxed ${
        isUser
          ? "bg-brand-500 text-white rounded-br-md"
          : "bg-slate-100 text-slate-800 border border-slate-200 rounded-bl-md"
      }`}>
        {!isUser && <span className="text-xs font-semibold text-slate-400 block mb-1">Copilot</span>}
        {content}
      </div>
    </div>
  );
}

function App() {
  const [input, setInput] = useState("");
  const [chatLog, setChatLog] = useState([
    { role: "assistant", content: "Hi! Tell me your campaign goal — e.g. \"Find shoppers searching for denim jackets and notify them it's back in stock.\"" },
  ]);
  const [analysis, setAnalysis] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [sending, setSending] = useState(false);
  const [communications, setCommunications] = useState([]);
  const [chartSrc, setChartSrc] = useState(null);
  const [campaignStartAt, setCampaignStartAt] = useState(null);
  const [toast, setToast] = useState(null);
  const chatEndRef = useRef(null);
  const prevCommCountRef = useRef(0);

  const showToast = (message, type = "info") => setToast({ message, type });

  const refreshChart = useCallback((startAt) => {
    const ts = Date.now();
    setChartSrc(`/charts/latest_campaign.png?t=${ts}`);
    if (startAt) setCampaignStartAt(startAt);
  }, []);

  const fetchCommunications = useCallback(async () => {
    try {
      const res = await fetch("/api/communications");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setCommunications(data);

      if (campaignStartAt && data.length > prevCommCountRef.current) {
        const campaignComms = data.filter(
          (c) => new Date(c.created_at) >= new Date(campaignStartAt)
        );
        const allTerminal = campaignComms.length > 0 && campaignComms.every(
          (c) => ["delivered", "read", "clicked", "failed"].includes(c.status)
        );
        if (allTerminal) refreshChart(campaignStartAt);
      }
      prevCommCountRef.current = data.length;
    } catch (err) {
      console.error("Ledger poll failed:", err.message);
    }
  }, [campaignStartAt, refreshChart]);

  useEffect(() => {
    fetchCommunications();
    const interval = setInterval(fetchCommunications, 2000);
    return () => clearInterval(interval);
  }, [fetchCommunications]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatLog, analysis]);

  const appendChat = (role, content) => {
    setChatLog((prev) => [...prev, { role, content }]);
  };

  const handleSubmit = async (e) => {
    e?.preventDefault();
    if (!input.trim() || analyzing) return;

    const prompt = input.trim();
    setInput("");
    appendChat("user", prompt);
    setAnalyzing(true);
    setAnalysis(null);

    try {
      const res = await fetch("/api/campaign/analyze-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketerPrompt: prompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      setAnalysis(data);

      const intentLabel = INTENT_LABELS[data.intent] || data.intent;
      if (!data.targets?.length) {
        appendChat(
          "assistant",
          `Parsed intent: ${intentLabel} · keyword: "${data.keyword}". No matching shoppers found — try a broader keyword.`
        );
        showToast("No matching shoppers found", "info");
      } else {
        appendChat(
          "assistant",
          `Intent: ${intentLabel} · Keyword: "${data.keyword}" · Found ${data.targets.length} shopper(s). Suggested channel: ${data.suggestedChannel}. Review targets below and approve when ready.`
        );
        showToast(`Found ${data.targets.length} target(s)`, "success");
      }
    } catch (err) {
      appendChat("assistant", `Analysis failed: ${err.message}`);
      showToast(`Analysis failed: ${err.message}`, "error");
    } finally {
      setAnalyzing(false);
    }
  };

  const approveAndSend = async () => {
    if (!analysis?.targets?.length) return;
    setSending(true);
    try {
      const res = await fetch("/api/campaign/approve-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targets: analysis.targets }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      appendChat("assistant", `Campaign dispatched to ${data.created} shopper(s). Analytics chart will update as delivery webhooks arrive.`);
      showToast(data.message, "success");
      setCampaignStartAt(data.campaignStartAt);
      setAnalysis(null);
      await fetchCommunications();

      setTimeout(() => refreshChart(data.campaignStartAt), 9000);
    } catch (err) {
      showToast(`Send failed: ${err.message}`, "error");
    } finally {
      setSending(false);
    }
  };

  const shortId = (id) => (id ? `${id.slice(0, 8)}…` : "—");

  return (
    <div className="min-h-screen">
      <header className="bg-gradient-to-r from-brand-900 to-slate-800 text-white shadow-lg">
        <div className="max-w-6xl mx-auto px-6 py-6">
          <h1 className="text-2xl font-bold tracking-tight">Fashion Brand Mini-CRM</h1>
          <p className="text-slate-300 text-sm mt-1">AI Copilot · Multi-Intent Targeting · Live Analytics</p>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-8">
        {/* Chat-first Copilot */}
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100">
            <h2 className="text-lg font-semibold text-slate-800">Copilot Command Chat</h2>
            <p className="text-xs text-slate-500 mt-1">Type campaign goals in natural language</p>
          </div>

          <div className="px-6 py-4 h-64 overflow-y-auto space-y-3 bg-slate-50/50">
            {chatLog.map((msg, i) => (
              <ChatBubble key={i} role={msg.role} content={msg.content} />
            ))}
            {analyzing && (
              <div className="flex justify-start">
                <div className="bg-slate-100 px-4 py-2 rounded-2xl text-sm text-slate-500 animate-pulse">
                  Analyzing intent…
                </div>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>

          <form onSubmit={handleSubmit} className="px-6 py-4 border-t border-slate-100 flex gap-3">
            <input
              type="text"
              className="flex-1 px-4 py-3 rounded-xl border border-slate-200 focus:ring-2 focus:ring-brand-500 focus:border-transparent text-sm"
              placeholder='e.g. "Find users searching for knit sweaters — back in stock alert"'
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={analyzing}
            />
            <button
              type="submit"
              disabled={analyzing || !input.trim()}
              className="px-6 py-3 bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white font-semibold rounded-xl text-sm transition-colors"
            >
              Analyze Intent
            </button>
          </form>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          {/* Intelligence Action Center */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
            <h2 className="text-lg font-semibold text-slate-800 mb-4">Intelligence Action Center</h2>

            {!analysis ? (
              <p className="text-sm text-slate-400 text-center py-12">
                Submit a command above to see segmented targets and message previews.
              </p>
            ) : (
              <>
                <div className="mb-4 p-3 bg-slate-50 rounded-xl text-sm space-y-1">
                  <p><span className="font-semibold">Intent:</span> {INTENT_LABELS[analysis.intent] || analysis.intent}</p>
                  <p><span className="font-semibold">Keyword:</span> &ldquo;{analysis.keyword}&rdquo;</p>
                  <p><span className="font-semibold">AI Suggestion:</span> {analysis.suggestedChannel}</p>
                </div>

                {analysis.targets.length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-6">No targets matched.</p>
                ) : (
                  <div className="space-y-3 max-h-80 overflow-y-auto">
                    {analysis.targets.map((t) => (
                      <div key={t.shopper_id} className="border border-slate-200 rounded-xl p-3 text-sm">
                        <p className="font-semibold">{t.shopper_name} · Size {t.preferred_size}</p>
                        <p className="text-xs text-slate-500 mt-1">
                          Searched: &ldquo;{t.search_term}&rdquo; → {t.targeted_product_name}
                        </p>
                        <p className="mt-2 text-slate-700 bg-slate-50 p-2 rounded-lg text-xs leading-relaxed">
                          {t.message_preview}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

                {analysis.targets.length > 0 && (
                  <button
                    onClick={approveAndSend}
                    disabled={sending}
                    className="mt-4 w-full py-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-bold rounded-xl text-sm"
                  >
                    {sending ? "Sending Campaign…" : "Approve & Send Campaign"}
                  </button>
                )}
              </>
            )}
          </section>

          {/* Analytics Chart */}
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
            <h2 className="text-lg font-semibold text-slate-800 mb-4">Campaign Performance</h2>
            <p className="text-xs text-slate-500 mb-4">Pre vs Post Message Engagement (auto-updates after campaign)</p>
            <div className="bg-slate-50 rounded-xl border border-slate-100 p-4 flex items-center justify-center min-h-[280px]">
              {chartSrc ? (
                <img
                  id="analytics-chart"
                  src={chartSrc}
                  alt="User Engagement Metrics Pre vs Post"
                  className="max-w-full h-auto rounded-lg"
                  onError={() => setChartSrc(null)}
                />
              ) : (
                <p className="text-sm text-slate-400 text-center">
                  Chart will appear here after your first campaign completes.
                </p>
              )}
            </div>
          </section>
        </div>

        {/* Live Campaign Ledger */}
        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-800">Live Campaign Ledger</h2>
            <span className="text-xs text-slate-500 bg-slate-100 px-3 py-1 rounded-full">Auto-refresh · 2s</span>
          </div>

          {communications.length === 0 ? (
            <p className="text-center text-slate-400 py-12 text-sm">No communications yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left">
                    <th className="px-6 py-3 text-xs font-semibold text-slate-500 uppercase">ID</th>
                    <th className="px-6 py-3 text-xs font-semibold text-slate-500 uppercase">Shopper</th>
                    <th className="px-6 py-3 text-xs font-semibold text-slate-500 uppercase">Channel</th>
                    <th className="px-6 py-3 text-xs font-semibold text-slate-500 uppercase">Search Term</th>
                    <th className="px-6 py-3 text-xs font-semibold text-slate-500 uppercase">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {communications.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-mono text-xs text-slate-500" title={c.id}>{shortId(c.id)}</td>
                      <td className="px-6 py-3 font-medium">{c.shopper_name}</td>
                      <td className="px-6 py-3 text-slate-600">{c.channel}</td>
                      <td className="px-6 py-3 text-slate-500 text-xs">{c.search_term || "—"}</td>
                      <td className="px-6 py-3"><StatusPill status={c.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  );
}

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(<App />);
