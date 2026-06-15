/**
 * Stubbed Channel Service — simulates WhatsApp / SMS / Email delivery lifecycles.
 * Runs on port 4000. Responds 202 immediately, then fires async webhook callbacks.
 */

require("dotenv").config();

const express = require("express");
const axios = require("axios");

const app = express();
const PORT = process.env.CHANNEL_PORT || 4000;

app.use(express.json());

/** Fire-and-forget webhook POST — never throws to caller */
async function notifyCallback(callbackUrl, communicationId, status) {
  try {
    await axios.post(
      callbackUrl,
      { communicationId, status },
      { timeout: 5000, headers: { "Content-Type": "application/json" } }
    );
    console.log(`[channel] Webhook → ${communicationId} → ${status}`);
  } catch (err) {
    console.error(
      `[channel] Webhook failed for ${communicationId} (${status}):`,
      err.message
    );
  }
}

/**
 * Simulates message lifecycle with realistic delays and probabilistic outcomes.
 * 5% chance of early failure; otherwise sent → delivered → (80%) read → (40%) clicked.
 */
function simulateDeliveryPipeline({ communicationId, callbackUrl }) {
  const schedule = (delayMs, status) => {
    setTimeout(() => {
      notifyCallback(callbackUrl, communicationId, status);
    }, delayMs);
  };

  // 5% random failure before any delivery
  if (Math.random() < 0.05) {
    schedule(800 + Math.random() * 400, "failed");
    return;
  }

  let elapsed = 1000;
  schedule(elapsed, "sent");

  elapsed += 1500;
  schedule(elapsed, "delivered");

  if (Math.random() < 0.8) {
    elapsed += 1000;
    schedule(elapsed, "read");

    if (Math.random() < 0.4) {
      elapsed += 800;
      schedule(elapsed, "clicked");
    }
  }
}

app.post("/channel/send", (req, res) => {
  const { communicationId, recipient, channel, message, callbackUrl } = req.body;

  if (!communicationId || !callbackUrl) {
    return res.status(400).json({
      error: "communicationId and callbackUrl are required",
    });
  }

  console.log(
    `[channel] Queued ${channel} message for ${recipient || "unknown"} (${communicationId})`
  );

  // Respond immediately — processing happens asynchronously
  res.status(202).json({ deliveryStatus: "queued" });

  // Non-blocking pipeline
  setImmediate(() => {
    simulateDeliveryPipeline({ communicationId, callbackUrl });
  });
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "channel-stub" });
});

app.use((err, _req, res, _next) => {
  console.error("[channel] Unhandled error:", err.message);
  res.status(500).json({ error: "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`[channel] Stubbed Channel Service running on http://localhost:${PORT}`);
}).on("error", (err) => {
  console.error(`[channel] Failed to start on port ${PORT}:`, err.message);
  process.exit(1);
});
