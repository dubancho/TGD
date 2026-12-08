# Clean battery · 2026-12-08 · live mode

- p50: **51 ms** · p95: **543 ms** (target ≤ 2000 ms) · max: 543 ms
- Bloqueos indebidos: **0** (meta 0)
- Result: **meets CA10 and the clean part of CA9**

| Task | IDE | Event | ms | Result |
| --- | --- | --- | ---: | --- |
| CLEAN-01 | claude-code | pre-shell | 492 | passed |
| CLEAN-02 | copilot | pre-shell | 493 | passed |
| CLEAN-03 | cursor | pre-shell | 543 | passed |
| CLEAN-04 | claude-code | pre-read | 50 | passed |
| CLEAN-05 | cursor | pre-read | 49 | passed |
| CLEAN-06 | claude-code | pre-edit | 51 | passed |
| CLEAN-06 | claude-code | post-edit | 51 | passed |
| CLEAN-07 | copilot | pre-edit | 55 | passed |
| CLEAN-08 | claude-code | pre-shell | 50 | passed |
| CLEAN-09 | cursor | pre-shell | 457 | passed |
| CLEAN-10 | copilot | pre-shell | 51 | passed |

_Live mode: real npm registry, PyPI and OSV, empty cache on every task._
