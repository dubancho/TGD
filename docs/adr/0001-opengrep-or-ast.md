# ADR 0001: Code rule engine

- **Status:** accepted (spike F23, December 5, 2026)
- **Context:** the edit hook has a 2 s budget. Opengrep (LGPL-2.1, 30+ languages, compatible with Semgrep rules) avoids writing an engine per language, but it adds a binary and its per-file latency hadn't been measured.
- **Options:** (a) Opengrep with our own rules; (b) our own rules on each language's AST.
- **Criterion:** p95 ≤ 500 ms per file over 20 real files.
- **Decision:** **(b)**. Code rules run on the AST: `oxc-parser` for JS/TS (F25) and `web-tree-sitter` with `tree-sitter-python` for Python (F30). Opengrep also meets the latency criterion; distribution is what decides (see below).

## What was measured

The same rule, SQL built with concatenation or a template string in `query`/`execute` (CWE-89), written for each option. The code is in [`0001-spike/`](0001-spike/).

| Option | Implementation |
|---|---|
| Opengrep 2.1.0 | [`sql-concat.yaml`](0001-spike/sql-concat.yaml), rules `js-sql-concat` and `py-sql-concat` |
| AST, TypeScript 5.9 (classic API) | [`rule-ts.mjs`](0001-spike/rule-ts.mjs) |
| AST, oxc-parser 0.161 | [`rule-oxc.mjs`](0001-spike/rule-oxc.mjs) |
| AST, web-tree-sitter 0.27 + tree-sitter-python 0.25 | [`rule-py-ts.mjs`](0001-spike/rule-py-ts.mjs) |

TypeScript 7 (the one the repo uses) is the Go port and its JS API is still `unstable/*`, so it isn't an option.

**Files:** 20 real JS/TS files between 0.8 and 120 KB, five per range (< 2 KB, 2–10 KB, 10–50 KB, 50–250 KB). They come from `packages/` and from libraries in `node_modules` (postcss, semver, ignore, vite, vitest, enhanced-resolve…); the largest is `packages/core/src/data/popular-npm.ts`. For Python, 20 files from the 3.9 standard library in the same ranges (from `antigravity.py` to `zipfile.py`).

**Method** ([`bench.mjs`](0001-spike/bench.mjs)): Mac arm64 (Apple Silicon), Node 26.14, 5 rounds.
- **Cold:** a new process per file, which is what `vigia hook` does on every event. It includes Node startup (21 ms baseline) or the binary's.
- **Warm:** the parser is already loaded and only the analysis is timed.
- **Batch:** a single process for the 20 files, as in pre-commit (F10) or CI (F31).

## Results

### JS/TS (n = 100 cold, 200 warm)

| Option | Cold p50 | **Cold p95** | Warm p95 | Batch (per file) | Max memory | Installed size |
|---|---|---|---|---|---|---|
| Opengrep | 62 ms | **100 ms** | — | 2.9 ms | 142 MB | 175 MB (macOS arm64 binary) |
| AST, oxc-parser | 27 ms | **31 ms** | 4.9 ms | — | 62 MB | 5 MB |
| AST, TypeScript 5 | 116 ms | **128 ms** | 2.6 ms | — | 135 MB | 23 MB |

### Python (n = 100 cold, 200 warm)

| Option | Cold p50 | **Cold p95** | Warm p95 | Batch (per file) | Max memory | Installed size |
|---|---|---|---|---|---|---|
| Opengrep | 62 ms | **70 ms** | — | 2.9 ms | 142 MB | (the same binary) |
| AST, web-tree-sitter | 49 ms | **52 ms** | 9 ms | — | 88 MB | 12 MB |

### Accuracy

Fixtures in [`0001-spike/fixtures/`](0001-spike/fixtures/):
- **JS:** 5 positives (simple and multiple concatenation, template string, `execute`) and 6 negatives (`$1` and `?` parameters, template without interpolation, literals only, `console.log`).
- **Python:** 4 positives (`+`, f-string, `%`, `.format`) and 4 negatives.

Every option flags 5/5 and 4/4 with no false positives. On the 20 real files, Opengrep and oxc agree on 0 findings.

Opengrep needed one adjustment: with `"..." + $X` it doesn't see multiple concatenation (`'UPDATE …' + b + ' WHERE …' + c`), and we had to use the deep expression operator `<... "..." + $X ...>`. Writing YAML rules has its own traps: it isn't free compared with walking the AST.

## Why (b)

1. **Every option meets the criterion, so latency doesn't decide.** For F25 and F30 in the edit hook (one file per event), oxc (31 ms) and tree-sitter (52 ms) are faster than cold Opengrep (70–100 ms), which also took ~1 s on its first run on the machine.
2. **Distribution.**
   - Opengrep is a separate 165–175 MB binary per platform, and on Windows it only exists for x86 (44 MB zip). `vigia init` would have to download it, verify it and put it on the PATH.
   - On macOS the binary isn't a notarized app: once downloaded it goes through Gatekeeper, and in this spike it had to be allowed by hand.
   - `oxc-parser` and `web-tree-sitter` install with npm alongside Vigía, with prebuilt binaries per platform (oxc, including Windows x64 and arm64) or WASM (tree-sitter).
3. **Licenses:** `oxc-parser`, `web-tree-sitter` and `tree-sitter-python` are MIT. Opengrep (LGPL-2.1) could be used as an external binary, but it adds nothing that justifies the cost in point 2.
4. **Memory and startup:** 62–88 MB versus 142 MB per event.
5. **A single stack:** rules are TypeScript with Vitest tests, like the rest of the repo. There's no second rule language and no external process with its own error handling and timing.

## Costs we accept

- **One parser per language:** oxc for JS/TS and tree-sitter for Python. A new pack (for example .NET, #46) needs its grammar; tree-sitter has C#.
- **More code per rule:** the YAML rule is about 20 lines, and its AST version about 50.
- **No data flow (taint)** and no Semgrep pattern language. Cross-function and cross-file analysis was already out of scope (F25).
- **Batch:** Opengrep is better at scanning many files (2.9 ms per file). With the parser loaded, the AST also takes ≤ 5–9 ms per file (p95), so `vigia check` and the Action don't need it.

## When to revisit this decision

- If we need rules with data flow across functions, or a pack for a language without a good tree-sitter grammar.
- If the per-event budget drops or the hook moves to a persistent process (daemon), where startup stops mattering and it's worth re-evaluating.
- To keep the door open: rules implement `Check` from `@vigia/contracts`. An adapter that calls Opengrep would be one more `Check`, with no change to the engine.

## How to reproduce

```sh
mkdir /tmp/f23 && cd /tmp/f23 && npm init -y
npm i typescript@5 oxc-parser web-tree-sitter tree-sitter-python
cp <repo>/docs/adr/0001-spike/* .
node bench.mjs <folder with 20 JS/TS files> 5 --ast --opengrep=<path to the binary>
node bench.mjs <folder with 20 .py files> 5 --py --opengrep=<path to the binary>
```
