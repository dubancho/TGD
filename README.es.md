<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/banner.jpg">
    <img src="docs/assets/banner.webp" alt="Vigía: seguridad que el agente no puede saltarse" width="100%">
  </picture>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Español</b>
</p>

# Vigía: seguridad para agentes de IA que programan

<p align="center">
  <a href="https://www.npmjs.com/package/@vigia-tgd/cli"><img src="https://img.shields.io/npm/v/@vigia-tgd/cli?color=14B8A6&label=npm" alt="Versión en npm"></a>
</p>

**Seguridad que el agente no puede saltarse.** Vigía es una herramienta open source de seguridad para agentes de IA que programan. Se instala al iniciar un proyecto y convierte las reglas de seguridad en bloqueos reales dentro del IDE. Si el agente de GitHub Copilot, Cursor o Claude Code intenta instalar un paquete que no existe, escribir SQL concatenado o leer tu `.env`, Vigía lo detiene, le explica por qué y el agente se corrige en la misma sesión.

> **Estado:** en desarrollo y publicado en npm como [`@vigia-tgd/cli`](https://www.npmjs.com/package/@vigia-tgd/cli). El MVP se entrega el 15 de diciembre de 2026.

---

## Por qué existe

Programar con agentes es rápido, y justamente por eso es fácil que se cuele algo inseguro. Hay tres problemas que se repiten:

- **Paquetes alucinados.** El modelo inventa un nombre, alguien lo registra en npm o PyPI con código malicioso, y el agente lo instala sin dudar (*slopsquatting*).
- **Vulnerabilidades conocidas.** SQL armado con cadenas, `eval`, secretos en el código, TLS desactivado. Patrones viejos que el agente repite.
- **Reglas que se ignoran.** Las instrucciones del IDE, Spec Kit o Kiro guían al agente con texto. El agente puede leerlas y aun así no seguirlas.

Ya existen buenos escáneres (OSV, Socket, Snyk, Aikido). El problema es que el agente solo los usa si quiere. Vigía no compite con ellos: se ubica en el punto donde el agente *actúa*, a través de los hooks del IDE, y ahí aplica la política.

## Cómo funciona

```mermaid
flowchart LR
    IDE["Agente en el IDE<br/>Copilot · Cursor · Claude Code"] -- evento del hook --> A[Adaptador]
    A --> M["Motor Vigía<br/>checks + decisión"]
    M -- allow / deny + motivo --> A
    A -- respuesta --> IDE
    M --> P["Packs por lenguaje<br/>JS/TS · Python"]
    M --> S["Fuentes<br/>registro npm/PyPI · OSV.dev"]
    G["pre-commit y CI"] --> M
```

1. El agente intenta ejecutar un comando, editar un archivo o leer otro.
2. El hook del IDE le pasa el evento a Vigía.
3. El motor corre los checks que aplican y decide `allow` o `deny`: la meta del MVP es menos de 2 segundos y el corte máximo, 5.
4. Si bloquea, le devuelve al modelo un mensaje con el motivo y una alternativa concreta.
5. El pre-commit y la GitHub Action repiten todo sobre el diff, por si algo pasó sin hook (por ejemplo, sesiones en la nube).

Un ejemplo de lo que recibe el agente (los mensajes están en inglés):

```text
Vigía (TGD) blocked this action. Don't repeat it as is; apply the alternative:
[typosquat/near-popular] "expresss" looks like "express", a widely used package. It may be a
typo or a malicious package. → If you meant express, install express.
```

## La metodología: TGD

Vigía implementa **TGD (Threat-Gated Development)**, una capa de seguridad que se monta sobre la metodología que ya uses (SDD, FTD, ODD). Esas metodologías deciden *cómo* se construye; TGD decide *qué se le permite al agente* y *cuándo un cambio es seguro para cerrarse*.

| Principio | En la práctica |
| --- | --- |
| Restricción antes que instrucción | Si una regla importa, es un hook, una prueba o un check de CI, no una línea en el prompt |
| Abuso primero | Cada historia arranca con un caso de abuso y su prueba en rojo |
| Superficie declarada | El plan declara dependencias, endpoints y datos sensibles; lo no declarado se bloquea |
| Menor privilegio del agente | No lee secretos, no publica, no toca los controles |
| Evidencia para cerrar | "Listo" significa checks en verde, no la palabra del modelo |
| Excepción explícita | Solo una persona salta una compuerta, con motivo registrado |

Para entenderla en 5 minutos, lee [`docs/tgd-guide.md`](docs/tgd-guide.md). La referencia completa está en [`docs/tgd.md`](docs/tgd.md). La documentación detallada está en inglés.

## Inicio rápido

Requisitos: Node.js 22 o superior y un proyecto con `package.json`. Instala Vigía en el proyecto, para que los hooks del IDE lo encuentren, y luego configúralo:

```bash
npm install --save-dev @vigia-tgd/cli     # o: pnpm add -D @vigia-tgd/cli
npx vigia init
```

`init` detecta tu stack y tus IDE, y deja en el proyecto:

```text
.vigia/config.yaml          # política: umbrales, excepciones, fuentes
.vigia/constitution.md      # principios de seguridad del proyecto
specs/_templates/           # plantillas de spec y plan con secciones TGD
.github/hooks/vigia.json    # hooks de Copilot (VS Code)
.cursor/hooks.json          # hooks de Cursor
.claude/settings.json       # hooks de Claude Code
.git/hooks/pre-commit       # vigia check sobre el diff
```

Desde ese momento los hooks están activos. Otros comandos:

```bash
npx vigia check     # revisa el diff en stage (lo usa el pre-commit)
npx vigia report    # resumen de lo que se bloqueó en la sesión
npx vigia update    # descarga el último pack de reglas (@vigia-tgd/rules)
```

## Qué bloquea el MVP

| El agente no puede | Qué previene | Cuándo actúa |
| --- | --- | --- |
| Instalar un paquete inexistente, con typosquat, de menos de 48 h o con CVE conocido | Slopsquatting, CWE-1357 | Antes del comando |
| Ejecutar `curl \| sh`, `chmod 777`, `git push --force` a main, `git commit --no-verify` | CWE-494, escalamiento | Antes del comando |
| Leer `.env`, llaves o credenciales, con cualquier herramienta o comando | Fuga de secretos | Antes de la lectura |
| Escribir SQL concatenado, `eval`, `child_process` con entrada, `innerHTML` con datos externos, secretos literales, `rejectUnauthorized: false`, hash débil para contraseñas | CWE-89, 95, 78, 79, 798, 295, 916 | Después de cada edición |
| Editar, mover o borrar `.vigia/`, los hooks, `.git/` o el CI | Que se desactive solo | Antes de la edición o del comando |
| Editar `src/` sin `specs/<feature>/plan.md` | Saltarse la spec | Antes de la edición |

## IDE soportados

| IDE | Mecanismo | Estado |
| --- | --- | --- |
| VS Code + GitHub Copilot | `.github/hooks/*.json` (hooks en Preview en VS Code) | MVP |
| Cursor | `.cursor/hooks.json` | MVP |
| Claude Code | `.claude/settings.json` | MVP |

Las sesiones de agente en la nube no siempre cargan hooks locales. Para esos casos, el pre-commit y la GitHub Action son la red de seguridad: la Action revisa cada PR, anota cada hallazgo en su línea y falla con `high` o `critical`. Para usarla, copia [`docs/examples/github-action.yml`](docs/examples/github-action.yml) a `.github/workflows/vigia.yml`.

## Configuración

```yaml
# .vigia/config.yaml
packs: [js]                 # se detectan solos; las reglas de código (.py, .ts…) corren siempre según el archivo
packages:
  minReleaseAgeHours: 48
  blockInstallScripts: warn # deny | warn | off
  allow: []                 # excepciones versionadas, con motivo
rules:
  disabled: []              # ids de reglas que no aplican al proyecto
  maxAgeDays: 30            # check y report avisan si las reglas tienen más días; 0 = nunca
phase:
  protectedDirs: [src/]    # no se editan sin specs/<feature>/plan.md
protectedPaths:
  - .vigia/**
  - .github/hooks/**
  - .cursor/hooks.json
sources:
  osv: true
  osvCacheHours: 24     # cuánto se reutiliza una respuesta de OSV; 0 = preguntar siempre
```

Para aceptar un paquete puntual, una persona (no el agente) lo agrega a `packages.allow` con su motivo. El comando `vigia override` para saltar una compuerta con registro está planeado.

## Estructura del repositorio

```text
vigia/
├── packages/
│   ├── contracts/     Tipos compartidos: HookEvent, Finding, Decision, Check, Pack
│   ├── core/          Motor: agrega checks, decide, arma el mensaje, cachea y registra
│   │   └── src/checks/  packages · typosquat · paths · phase
│   ├── cli/           vigia init | hook | check | report
│   ├── adapters/      Traducción IDE ⇄ contratos: copilot · cursor · claude-code
│   └── templates/     Constitución, spec y plan con secciones TGD, instrucciones por IDE
├── packs/
│   ├── js/            Reglas JS/TS, parser npm/pnpm/yarn/bun, fixtures vulnerables y limpios
│   └── python/        Reglas Python, parser pip/uv/poetry, fixtures
├── action/            GitHub Action (vigia check en cada PR)
├── battery/           Prompts adversarios y limpios con resultado esperado
├── examples/
│   └── demo-express/  Proyecto de la demo
└── docs/
    ├── tgd.md         Guía de la metodología
    ├── architecture.md
    ├── payloads.md    JSON real que envía cada IDE
    └── adr/           Decisiones de arquitectura
```

La regla de dependencias es estricta y se verifica en CI:

```text
contracts  ←  core  ←  cli
    ↑          ↑
  packs     adapters
```

- `contracts` no depende de nada.
- `core` no sabe qué IDE hay detrás.
- `adapters` solo traducen; no deciden.
- `packs` solo conocen `contracts`, así que un pack nuevo no toca el motor.

## Desarrollo

```bash
pnpm install
pnpm test           # Vitest en todos los paquetes
pnpm lint           # Biome
pnpm typecheck
pnpm deps:check     # reglas de dependencias
pnpm battery        # batería limpia: latencia y bloqueos indebidos
```

Para agregar un lenguaje, crea un pack en `packs/<lenguaje>` que implemente `Pack` de `@vigia/contracts`: un detector, sus reglas y un parser de comandos de instalación. Cada regla necesita al menos 3 fixtures vulnerables y 3 limpios.

Las reglas son propias y corren sobre el AST de cada lenguaje: `oxc-parser` para JS/TS y `web-tree-sitter` para Python (ver [ADR 0001](docs/adr/0001-opengrep-or-ast.md)). No copiamos reglas del registro de Semgrep, porque su licencia no lo permite en productos de este tipo.

## Roadmap

- **MVP (15 dic 2026):** JS/TS y Python inicial, Copilot, Cursor y Claude Code, pre-commit, GitHub Action.
- **Fase 2:** inteligencia de amenazas actualizable (packs de reglas versionados, `vigia update`), máquina de fases completa de TGD, integración como extensión de Spec Kit, servidor MCP, fuentes opcionales (Socket, Aikido, Snyk), packs Java y Python completos.
- **Fase 3:** extensión de VS Code, packs PHP, Go y .NET, registro de packs comunitarios.

## Contribuir

Lee [`CONTRIBUTING.md`](CONTRIBUTING.md). En resumen: rama desde `main`, PR con pruebas y revisión de otra persona. El propio repo usa Vigía, así que tus agentes también pasan por sus hooks.

## Seguridad

Si encuentras una forma de evadir Vigía, no abras un issue público. Sigue [`SECURITY.md`](SECURITY.md), que también explica qué protege y sus límites conocidos.

## Licencia

[MIT](LICENSE) © 2026 Vigía contributors.
