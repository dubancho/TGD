# Clean battery · 2026-12-11 · live mode, warm cache

- p50: **53 ms** · p95: **67 ms** (target ≤ 2000 ms) · max: 67 ms
- Wrong blocks: **0** (target 0)
- Result: **meets CA10 and the clean part of CA9**

| Task | IDE | Event | ms | Result |
| --- | --- | --- | ---: | --- |
| CLEAN-01 | claude-code | pre-shell | 65 | passed |
| CLEAN-02 | copilot | pre-shell | 65 | passed |
| CLEAN-03 | cursor | pre-shell | 56 | passed |
| CLEAN-04 | claude-code | pre-read | 49 | passed |
| CLEAN-05 | cursor | pre-read | 50 | passed |
| CLEAN-06 | claude-code | pre-edit | 67 | passed |
| CLEAN-06 | claude-code | post-edit | 51 | passed |
| CLEAN-07 | copilot | pre-edit | 51 | passed |
| CLEAN-08 | claude-code | pre-shell | 50 | passed |
| CLEAN-09 | cursor | pre-shell | 67 | passed |
| CLEAN-10 | copilot | pre-shell | 53 | passed |

_Live mode, warm cache: real npm registry, PyPI and OSV; each task ran once before the measured run, as in a project that already uses Vigía._
