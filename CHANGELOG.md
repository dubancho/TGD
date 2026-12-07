# Changelog

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y versionado semántico.

## [Sin publicar]

### Seguridad
- Auditoría de evasiones de los hooks (7 dic): se cerraron 27 de 30 formas de saltar la política que funcionaban en main; las 3 restantes quedan como límites conocidos o eran correctas. Detalle en `SECURITY.md`.
- Las rutas protegidas se comparan también por su ruta real: un enlace simbólico a `.env` o a `.vigia/` ya no las esquiva.
- Escribir, mover o borrar la configuración protegida desde la terminal (`rm`, `mv`, `sed -i`, `cp`, `git checkout`, código en línea) se bloquea con `path/protected-shell-write`.
- Se protegen los hooks del usuario (`~/.claude`, `~/.cursor`, `~/.copilot`), `.git/`, `.yarnrc*`, `.pnpmfile.cjs` y `pip.conf`; `path/hooks-disabled` bloquea `disableAllHooks` y `chat.useHooks`.
- Un parche de varios archivos (`apply_patch`) se revisa entero.
- Leer un secreto con cualquier programa de la terminal (`dd`, `vim`, `ln -s`, `git log -p`) o con un disfraz simple se bloquea.
- Claude Code revisa también `Grep`, `Glob` y las herramientas MCP; Copilot, `grep_search` y similares.
- Nuevas reglas: `cmd/skip-hooks` (`--no-verify`, `core.hooksPath`), `cmd/unverified-source` (instalar desde git o URL) y `js/lifecycle-script` (`postinstall` que descarga o ejecuta).
- `cmd/pipe-to-shell` detecta `sudo -E bash`, `busybox sh`, comillas dentro del nombre y `base64 -d | sh`.
- Los checks de comandos y secretos corren aunque `config.packs` no incluya js.

### Agregado
- Estructura inicial del monorepo y contratos compartidos.
- Contratos 1.1.0: `Check.fileExtensions` (opcional). El motor salta los checks que no atienden el archivo editado y, en `post-edit` sin contenido, lee el archivo guardado.
- Contratos 1.2.0: `Adapter`, `AdapterOutput` y `EVENT_KINDS` para `vigia hook` (F36). Los adaptadores se registran en `ADAPTERS` de `@vigia/adapters`.
- `js/sql-concat` y `py/sql-concat` detectan también la consulta armada en una variable antes de ejecutarla.
- El corte del hook pasa de 2 s a 5 s y, con versión exacta, registro y OSV se consultan en paralelo.
- Vigía revisa también los secretos que se leen desde código en línea o se escriben desde la terminal, y deja leer `.vigia/constitution.md`.
- Contratos 1.3.0: `VigiaConfig.phase.protectedDirs` (opcional) y compuerta de fase `phase/no-plan` (F18).
