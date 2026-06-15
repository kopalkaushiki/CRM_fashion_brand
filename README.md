# 🛍️ AI-Native Mini CRM & Stubbed Channel Gateway

An event-driven, AI-powered Mini CRM designed for direct-to-consumer fashion brands. This system bridges the gap between raw intent data (wishlists, search history) and hyper-personalized messaging using a chat-first Copilot interface and a decoupled asynchronous webhook architecture.

🌐 **Live Frontend Demo:** [https://publicfashioncrm.vercel.app/]

---

## 🏗️ System Architecture & Key Features

*   **Chat-First Copilot:** Marketers use natural language to query the database. The system uses OpenAI structured outputs to parse intent (e.g., "restock", "discount") and isolate high-value audience segments.
*   **Decoupled Channel Gateway:** Implements a fully stubbed, asynchronous messaging service on a separate network port. It accurately simulates network latencies, delivery tracking, and click-through rates.
*   **Event-Driven Webhook Loop:** The Stubbed Channel Service processes message lifecycles (Pending ➡️ Sent ➡️ Delivered ➡️ Clicked) and fires HTTP POST callbacks back to the CRM to update the relational ledger.
*   **Dynamic Visual Analytics:** Uses Python and Matplotlib to instantly compute pre- vs. post-campaign conversion metrics, passing the visual data to the frontend as a lightweight Base64 string to bypass file-system race conditions.

---

## 🛠️ Tech Stack
*   **Database:** Supabase (PostgreSQL)
*   **Main CRM Backend:** Node.js (Express)
*   **AI & Analytics Engine:** Python 3 (OpenAI API, Matplotlib)
*   **Channel Service:** Node.js (Express)
*   **Process Manager:** PM2

---

## ⚙️ Environment Setup

Before running the project, create a `.env` file in the root directory and add the following keys:

```env
OPENAI_API_KEY="sk-your-openai-api-key"
SUPABASE_URL="[https://your-project-id.supabase.co](https://your-project-id.supabase.co)"
SUPABASE_SERVICE_ROLE_KEY="your-supabase-secret-key"

Installation & Running the Servers
This application uses PM2 to manage and run both the CRM server and the Stubbed Channel Service concurrently.

1. Install Dependencies
Bash
# Install Node modules
npm install

# Install Python dependencies
python3 -m pip install -r requirements.txt
2. Start the Services
Bash
# Install PM2 globally if you don't have it
npm install -g pm2

# Start the Stubbed Channel Service (Gateway)
pm2 start channel-stub-server.js --name channel-stub

# Start the Main CRM Server (Allocating extra memory if needed)
pm2 start --node-args="--max_old_space_size=2048" crm-server.js --name crm

Monitor the Webhook Loop
To watch the real-time asynchronous callbacks between the CRM and the Channel Service, monitor the PM2 logs:

Bash
pm2 logs --lines 200
