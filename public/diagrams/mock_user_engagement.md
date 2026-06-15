# Mock User Engagement Flow

```mermaid
flowchart LR
  A[User sees message] --> B{Action}
  B -- Click --> C[Product page visit]
  B -- Read only --> D[No click]
  B -- Fail/delivery error --> E[Failed]
  C --> F[Checkout or Add to Cart]
  F --> G[Purchase]
  D --> H[No immediate action]
  H --> I[Future retargeting via Copilot]

  style A fill:#fef3f2,stroke:#e11d48
  style G fill:#dcfce7,stroke:#16a34a
```