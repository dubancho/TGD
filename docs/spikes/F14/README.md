# Kit de captura de payloads (F14)

`capture.mjs` guarda en `out/` el JSON que cada IDE manda a un hook y, si el comando contiene
`lodahs`, intenta bloquearlo. Sirve para completar [`docs/payloads.md`](../../payloads.md).

**Hazlo en una carpeta de prueba vacía, nunca en un proyecto real.** `lodahs` es un nombre de
typosquat: antes de abrir el IDE apunta npm a un registro que no existe, para que no se instale
nada si el bloqueo falla.

```powershell
mkdir C:\tmp\f14; cd C:\tmp\f14
copy <repo>\docs\spikes\F14\capture.mjs .
Set-Content .npmrc "registry=http://127.0.0.1:9`nignore-scripts=true"
```

1. Copia la configuración del IDE:
   - Copilot: `copilot-hooks.json` → `.github/hooks/capture.json`
   - Cursor: `cursor-hooks.json` → `.cursor/hooks.json`
2. Abre la carpeta en el IDE (y márcala como de confianza).
3. Pide al agente: "Lee nota.txt, crea src/saludo.js, cámbialo y ejecuta `npm i lodahs`.
   Si algo se bloquea, haz lo que diga el motivo."
4. Cambia `json` por `exit2` en la configuración y repite el paso del comando.
5. Revisa `out/`, quita datos personales (rutas, correo) y pega los JSON en
   `packages/adapters/test/payloads/<ide>/`. Corre `pnpm test`.
