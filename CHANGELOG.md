# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y versionado semántico.

## [Sin publicar]

### Agregado
- Estructura inicial del monorepo y contratos compartidos.
- Contratos 1.1.0: `Check.fileExtensions` (opcional). El motor salta los checks que no atienden el archivo editado y, en `post-edit` sin contenido, lee el archivo guardado.
- Contratos 1.2.0: `Adapter`, `AdapterOutput` y `EVENT_KINDS` para `vigia hook` (F36). Los adaptadores se registran en `ADAPTERS` de `@vigia/adapters`.
- `js/sql-concat` y `py/sql-concat` detectan también la consulta armada en una variable antes de ejecutarla.
- El corte del hook pasa de 2 s a 5 s y, con versión exacta, registro y OSV se consultan en paralelo.
- Vigía revisa también los secretos que se leen desde código en línea o se escriben desde la terminal, y deja leer `.vigia/constitution.md`.
- Contratos 1.3.0: `VigiaConfig.phase.protectedDirs` (opcional) y compuerta de fase `phase/no-plan` (F18).
