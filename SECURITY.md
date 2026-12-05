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

Un falso positivo o una regla que no detecta un patrón nuevo es un issue normal: usa la plantilla "Nueva regla o falso positivo".
