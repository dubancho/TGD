# ADR 0001: Motor de reglas de código

- **Estado:** aceptado (spike F23, 5 de diciembre de 2026)
- **Contexto:** el hook de edición tiene 2 s de presupuesto. Opengrep (LGPL-2.1, 30+ lenguajes, compatible con reglas de Semgrep) evita escribir un motor por lenguaje, pero agrega un binario y su latencia por archivo no estaba medida.
- **Opciones:** (a) Opengrep con reglas propias; (b) reglas propias sobre el AST de cada lenguaje.
- **Criterio:** p95 ≤ 500 ms por archivo sobre 20 archivos reales.
- **Decisión:** **(b)**. Las reglas de código corren sobre el AST: `oxc-parser` para JS/TS (F25) y `web-tree-sitter` con `tree-sitter-python` para Python (F30). Opengrep también cumple el criterio de latencia; lo que decide es la distribución (ver abajo).

## Qué se midió

La misma regla, SQL armado con concatenación o template string en `query`/`execute` (CWE-89), escrita en cada opción. El código está en [`0001-spike/`](0001-spike/).

| Opción | Implementación |
|---|---|
| Opengrep 2.1.0 | [`sql-concat.yaml`](0001-spike/sql-concat.yaml), reglas `js-sql-concat` y `py-sql-concat` |
| AST, TypeScript 5.9 (API clásica) | [`rule-ts.mjs`](0001-spike/rule-ts.mjs) |
| AST, oxc-parser 0.161 | [`rule-oxc.mjs`](0001-spike/rule-oxc.mjs) |
| AST, web-tree-sitter 0.27 + tree-sitter-python 0.25 | [`rule-py-ts.mjs`](0001-spike/rule-py-ts.mjs) |

TypeScript 7 (el que usa el repo) es el port a Go y su API para JS sigue siendo `unstable/*`, así que no entra como opción.

**Archivos:** 20 archivos JS/TS reales de entre 0,8 y 120 KB, cinco por rango (< 2 KB, 2–10 KB, 10–50 KB, 50–250 KB). Salen de `packages/` y de librerías en `node_modules` (postcss, semver, ignore, vite, vitest, enhanced-resolve…); el más grande es `packages/core/src/data/popular-npm.ts`. Para Python, 20 archivos de la biblioteca estándar 3.9 en los mismos rangos (de `antigravity.py` a `zipfile.py`).

**Método** ([`bench.mjs`](0001-spike/bench.mjs)): Mac arm64 (Apple Silicon), Node 26.14, 5 rondas.
- **Frío:** un proceso nuevo por archivo, que es lo que hace `vigia hook` en cada evento. Incluye el arranque de Node (21 ms de referencia) o del binario.
- **Caliente:** el parser ya está cargado y se mide solo el análisis.
- **Lote:** un solo proceso para los 20 archivos, como en pre-commit (F10) o CI (F31).

## Resultados

### JS/TS (n = 100 en frío, 200 en caliente)

| Opción | Frío p50 | **Frío p95** | Caliente p95 | Lote (por archivo) | Memoria máx. | Tamaño instalado |
|---|---|---|---|---|---|---|
| Opengrep | 62 ms | **100 ms** | — | 2,9 ms | 142 MB | 175 MB (binario macOS arm64) |
| AST, oxc-parser | 27 ms | **31 ms** | 4,9 ms | — | 62 MB | 5 MB |
| AST, TypeScript 5 | 116 ms | **128 ms** | 2,6 ms | — | 135 MB | 23 MB |

### Python (n = 100 en frío, 200 en caliente)

| Opción | Frío p50 | **Frío p95** | Caliente p95 | Lote (por archivo) | Memoria máx. | Tamaño instalado |
|---|---|---|---|---|---|---|
| Opengrep | 62 ms | **70 ms** | — | 2,9 ms | 142 MB | (el mismo binario) |
| AST, web-tree-sitter | 49 ms | **52 ms** | 9 ms | — | 88 MB | 12 MB |

### Precisión

Fixtures en [`0001-spike/fixtures/`](0001-spike/fixtures/):
- **JS:** 5 positivos (concatenación simple y múltiple, template string, `execute`) y 6 negativos (parámetros `$1` y `?`, template sin interpolación, solo literales, `console.log`).
- **Python:** 4 positivos (`+`, f-string, `%`, `.format`) y 4 negativos.

Todas las opciones marcan 5/5 y 4/4 sin falsos positivos. Sobre los 20 archivos reales, Opengrep y oxc coinciden en 0 hallazgos.

Opengrep necesitó un ajuste: con `"..." + $X` no ve la concatenación múltiple (`'UPDATE …' + b + ' WHERE …' + c`), y hubo que usar el operador de expresión profunda `<... "..." + $X ...>`. Escribir reglas YAML tiene sus propias trampas: no es gratis frente a recorrer el AST.

## Por qué (b)

1. **Todas las opciones cumplen el criterio, así que la latencia no decide.** Para F25 y F30 en el hook de edición (un archivo por evento), oxc (31 ms) y tree-sitter (52 ms) son más rápidos que Opengrep en frío (70–100 ms), que además tardó ~1 s en su primera ejecución en la máquina.
2. **Distribución.**
   - Opengrep es un binario aparte de 165–175 MB por plataforma, y en Windows solo existe para x86 (zip de 44 MB). `vigia init` tendría que descargarlo, verificarlo y dejarlo en el PATH.
   - En macOS el binario no es una app notarizada: al descargarlo pasa por Gatekeeper, y en este spike hubo que habilitarlo a mano.
   - `oxc-parser` y `web-tree-sitter` se instalan con npm junto con Vigía, con binarios precompilados por plataforma (oxc, incluidos Windows x64 y arm64) o WASM (tree-sitter).
3. **Licencias:** `oxc-parser`, `web-tree-sitter` y `tree-sitter-python` son MIT. Opengrep (LGPL-2.1) se podía usar como binario externo, pero no aporta nada que justifique el costo del punto 2.
4. **Memoria y arranque:** 62–88 MB frente a 142 MB por evento.
5. **Un solo stack:** las reglas son TypeScript con pruebas en Vitest, como el resto del repo. No hay un segundo lenguaje de reglas ni un proceso externo con su propio manejo de errores y tiempos.

## Costos que aceptamos

- **Un parser por lenguaje:** oxc para JS/TS y tree-sitter para Python. Un pack nuevo (por ejemplo .NET, #46) necesita su gramática; tree-sitter tiene C#.
- **Más código por regla:** el YAML de la regla tiene unas 20 líneas, y su versión sobre el AST unas 50.
- **Sin flujo de datos (taint)** ni el lenguaje de patrones de Semgrep. El análisis entre funciones y archivos ya estaba fuera de alcance (F25).
- **Lote:** Opengrep es mejor para escanear muchos archivos (2,9 ms por archivo). Con el parser cargado, el AST también tarda ≤ 5–9 ms por archivo (p95), así que `vigia check` y la Action no lo necesitan.

## Cuándo revisar esta decisión

- Si hacen falta reglas con flujo de datos entre funciones, o un pack para un lenguaje sin buena gramática de tree-sitter.
- Si el presupuesto por evento baja o el hook pasa a un proceso persistente (daemon), donde el arranque deja de pesar y conviene reevaluar.
- Para no cerrar la puerta: las reglas implementan `Check` de `@vigia/contracts`. Un adaptador que llame a Opengrep sería un `Check` más, sin cambiar el motor.

## Cómo reproducir

```sh
mkdir /tmp/f23 && cd /tmp/f23 && npm init -y
npm i typescript@5 oxc-parser web-tree-sitter tree-sitter-python
cp <repo>/docs/adr/0001-spike/* .
node bench.mjs <carpeta con 20 archivos JS/TS> 5 --ast --opengrep=<ruta al binario>
node bench.mjs <carpeta con 20 archivos .py> 5 --py --opengrep=<ruta al binario>
```
