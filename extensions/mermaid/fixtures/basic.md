# Mermaid

```mermaid
flowchart LR
  A[Write] --> B{Reads well?}
  B -->|yes| C[Publish]
  B -->|no| A
```

A sequence, then one that can't be read:

```mermaid
sequenceDiagram
  participant You
  participant Vault
  You->>Vault: Save
  Vault-->>You: Saved
```

```mermaid
flowchart LR
  A --> 
```
