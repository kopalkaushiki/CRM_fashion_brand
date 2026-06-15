# Before vs After Prompt Flow

```mermaid
sequenceDiagram
  participant User as Marketer
  participant UI as Copilot UI
  participant Server as CRM Server
  participant AI as AI Generator
  participant DB as (Supabase / Local DB)

  User->>UI: Enter campaign prompt
  UI->>Server: POST /api/campaign/analyze-intent
  Server->>AI: parse-intent
  AI-->>Server: intent + keyword
  Server->>DB: segmentShoppers(intent, keyword)
  DB-->>Server: shoppers + searches + products
  Server->>AI: generate-batch (personalized messages)
  AI-->>Server: message previews
  Server-->>UI: response (targets + previews)

  Note over Server,DB: APPROVE -> /api/campaign/approve-send
  Server->>DB: insert communications
  Server->>Channel: dispatch messages
  Channel-->>Server: webhook receipts
  Server->>DB: update communication status
  Server->>AI: generate-chart (post-campaign)
  AI-->>Server: chart path
```