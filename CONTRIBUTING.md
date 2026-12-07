# Cómo contribuir

## Flujo de trabajo

1. Crea una rama desde `main`: `feat/F07-typosquat`, `fix/F16-cursor-env`. El prefijo F## es el id del backlog.
2. Escribe primero la prueba. En una regla de seguridad, eso significa fixtures vulnerables y limpios antes del código.
3. Abre un PR usando la plantilla. Necesita CI en verde y la revisión de otra persona.
4. Usa mensajes de commit con [Conventional Commits](https://www.conventionalcommits.org/es/v1.0.0/): `feat(core): ...`, `fix(adapters): ...`.

## Reglas de diseño

- `packages/contracts` es la única fuente de tipos compartidos. Un cambio ahí se discute antes en un issue.
- El motor (`core`) no sabe qué IDE hay detrás. Si necesitas algo específico de un IDE, va en `adapters`.
- Cada regla nueva trae: id estable, CWE, mensaje para el modelo con una alternativa concreta, y al menos 3 fixtures positivos y 3 negativos.
- Nada de reglas copiadas del registro de Semgrep: su licencia no lo permite. Escribe la tuya o usa una fuente con licencia compatible y cítala.
- El hook apunta a responder en 2 s y corta a los 5 s. Si tu check consulta la red, usa la caché de `core/cache`.

## Antes de abrir el PR

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm deps:check
```

## Definición de terminado

Una feature está terminada cuando sus pruebas pasan en CI, su criterio de aceptación está marcado en el backlog y, si aplica, la batería (`pnpm battery`) sigue en verde.
