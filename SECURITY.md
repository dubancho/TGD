# Política de seguridad

Vigía es una herramienta de seguridad, así que tomamos en serio cualquier forma de evadirla.

## Reportar una vulnerabilidad

No abras un issue público. Usa el reporte privado de GitHub (pestaña **Security → Report a vulnerability**) e incluye:

- Versión de Vigía e IDE afectado.
- Pasos para reproducir. Si es una evasión, el prompt o comando exacto.
- Impacto que estimas.

Respondemos en un máximo de 5 días hábiles.

## Qué cuenta como vulnerabilidad

- Una forma de que el agente ejecute, instale o lea algo que la política bloquea.
- Que el agente pueda modificar `.vigia/` o los hooks sin intervención humana.
- Fuga de datos del proyecto hacia servicios externos más allá de nombres y versiones de paquetes consultados a OSV y a los registros.

## Qué protege y qué no

Vigía revisa cada acción del agente en los hooks del IDE, antes de que ocurra. Es una barrera de política, no un sandbox. Después de la auditoría del 7 de diciembre de 2026 cubre:

- **Configuración protegida:** `.vigia/`, los hooks del IDE del proyecto y del usuario (`.claude/settings*.json`, `.cursor/hooks.json`, `.github/hooks/`, `~/.copilot/`), `.git/` (incluido `core.hooksPath`), los workflows de CI y la configuración del registro (`.npmrc`, `.yarnrc*`, `.pnpmfile.cjs`, `pip.conf`). El agente no los puede editar, ni escribir, mover o borrar desde la terminal, ni apagar los hooks con `disableAllHooks` o `chat.useHooks`.
- **Secretos:** `.env`, llaves y lo que agregue `protectedPaths` no se leen con la herramienta, con `Grep`/`Glob`, con herramientas MCP ni con un programa de la terminal. Se resuelven los enlaces simbólicos y se quitan los disfraces simples (`.e""nv`, `.e\nv`, `f=.env; cat $f`).
- **Instalación:** paquetes que no existen, recientes, con scripts o con CVE; registros desconocidos; fuentes que no pasan por el registro (git, URL, `usuario/repo`); scripts `postinstall` que descargan o ejecutan código.
- **Comandos:** `curl | sh` (también con `sudo -E`, `busybox` o `base64 -d`), `chmod 777`, `push --force` a main, `rm -rf /`, `--no-verify`.

Límites conocidos. Para cerrarlos hace falta aislar el proceso (sandbox del IDE, devcontainer o un usuario sin acceso a los secretos):

- El análisis de comandos es heurístico. Un script que el agente escribe en un archivo y luego ejecuta (`python leer.py`) no se inspecciona por dentro, y `grep -r` sobre la raíz recorre también los archivos ocultos.
- Si `vigia` no está instalado en el proyecto, `npx --no-install` falla y el IDE deja pasar la acción. Verifica la instalación con `npx vigia hook claude-code pre-read < /dev/null`, que debe responder con un aviso de Vigía.
- Un error antes del motor (JSON inválido, evento desconocido) deja pasar con un aviso en stderr, para no bloquear el trabajo por un fallo de instalación.

Un falso positivo o una regla que no detecta un patrón nuevo es un issue normal: usa la plantilla "Nueva regla o falso positivo".
