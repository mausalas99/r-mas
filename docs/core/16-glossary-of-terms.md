---
type: "core"
name: "Glossary"
status: "in-progress"
dependencies: ["02-product-context"]
description: "Canonical definitions for R+ domain terms."
---

# Glossary of Terms

Expand incrementally. Short terms also appear in [02-product-context.md](./02-product-context.md).

| Term | Definition |
|------|------------|
| R+ | Desktop clinical workstation — Laboratoriazo + documentación clínica |
| SOME | Hospital laboratory report text format (primary paste source) |
| TTD | Time-to-Document — North Star primary metric |
| LiveSync | Retired LAN sync (old port 3738). Replaced by Nube rooms |
| Conexión | Nube room join / sync UI (⇄) |
| @usuario | Clinical handle (distinct from guardia display name) |
| LWW | Last-write-wins conflict policy on overlapping edits |
| SQLCipher | Driver of the SQLite clinical store in `userData`. The file has no key since 8.4.2, so it is not encrypted by R+; the OS account and disk encryption protect it |
| Adjunct | R+ complements but does not replace institutional EMR |
