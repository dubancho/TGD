# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y versionado semántico.

## [Sin publicar]

### Agregado
- Estructura inicial del monorepo y contratos compartidos.
- Contratos 1.1.0: `Check.fileExtensions` (opcional). El motor salta los checks que no atienden el archivo editado y, en `post-edit` sin contenido, lee el archivo guardado.
- Contratos 1.2.0: `Adapter`, `AdapterOutput` y `EVENT_KINDS` para `vigia hook` (F36). Los adaptadores se registran en `ADAPTERS` de `@vigia/adapters`.
- `js/sql-concat` y `py/sql-concat` detectan también la consulta armada en una variable antes de ejecutarla.
- Contratos 1.3.0: `VigiaConfig.phase.protectedDirs` (opcional) y compuerta de fase `phase/no-plan` (F18).
