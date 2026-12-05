# Arquitectura

Vigía sigue una arquitectura de puertos y adaptadores. El motor es el dominio; cada IDE, pack y fuente externa es un adaptador.

```text
contracts  ←  core  ←  cli
    ↑          ↑
  packs     adapters
```

| Módulo | Responsabilidad | No hace |
| --- | --- | --- |
| `contracts` | Tipos compartidos | Lógica |
| `core` | Ejecuta checks, decide, arma el mensaje, cachea, registra | Conocer IDE o lenguajes |
| `adapters` | Traducir el payload de cada IDE a `HookEvent` y la `Decision` a su formato | Decidir |
| `packs` | Reglas, detector y parser de instalación por lenguaje | Importar `core` |
| `cli` | Componer todo: `init`, `hook`, `check`, `report`, `override` | Reglas |

## Flujo de un evento

1. El IDE ejecuta `vigia hook <ide> <evento>` y le pasa el JSON por stdin.
2. El adaptador lo convierte en `HookEvent`.
3. `core` filtra los checks por `appliesTo`, los corre en paralelo con presupuesto de tiempo y junta los `Finding`.
4. Cualquier hallazgo `high` o `critical` produce `deny`. El resto, `allow` con advertencia en el log.
5. El adaptador devuelve la decisión en el formato del IDE (stdout JSON o código de salida 2).

## Decisiones

Las decisiones de arquitectura viven en [`adr/`](adr/).
