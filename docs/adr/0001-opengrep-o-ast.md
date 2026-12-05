# ADR 0001: Motor de reglas de código

- **Estado:** propuesto (se decide con el spike F23, lunes 7 de diciembre)
- **Contexto:** el hook de edición tiene 2 s de presupuesto. Opengrep (LGPL-2.1, 30+ lenguajes, compatible con reglas de Semgrep) evita escribir un motor por lenguaje, pero agrega un binario y su latencia por archivo no está medida.
- **Opciones:** (a) Opengrep con reglas propias; (b) reglas propias sobre el AST de TypeScript para el MVP.
- **Criterio:** p95 ≤ 500 ms por archivo sobre 20 archivos reales.
- **Decisión:** pendiente.
