# Constitución de seguridad

Aplica a todo cambio del proyecto, lo haga una persona o un agente. La idea de fondo: el agente no
decide qué es seguro; la spec declara lo permitido y el entorno impide lo demás.

## Los 6 principios de TGD

1. **Restricción antes que instrucción.** Si una regla importa, es un hook, una prueba o un check
   de CI, no una línea en el prompt.
2. **Abuso primero.** Cada historia empieza con un caso de abuso y una prueba que falla.
3. **Superficie declarada.** Dependencias, endpoints, datos sensibles y permisos van en el plan
   antes de escribir código.
4. **Menor privilegio del agente.** No lee secretos, no publica y no toca los controles.
5. **Evidencia para cerrar.** "Listo" significa checks en verde, no la palabra del modelo.
6. **Excepción explícita.** Solo una persona salta una compuerta, con el motivo por escrito.

## Lo que Vigía bloquea

| Tema | Qué se bloquea | Reglas |
| --- | --- | --- |
| Paquetes | Inexistentes, con nombre parecido a uno popular, recién publicados o con vulnerabilidades graves | `pkg/*`, `typosquat/near-popular` |
| Secretos | Llaves, tokens y contraseñas escritos en el código | `secret/*` |
| Rutas protegidas | Leer `.env` y llaves; editar `.vigia/`, hooks, CI y `.npmrc` | `path/*` |
| Comandos | `curl \| sh`, `chmod 777`, `git push --force` a main, borrar la raíz, cambiar el registro | `cmd/*` |
| Código | SQL concatenado, `eval`, comandos o HTML con datos externos, TLS desactivado, hash débil | `js/*`, `py/sql-concat` |
| Fase | Editar `src/` sin ningún `specs/<feature>/plan.md` | `phase/no-plan` |

## Reglas que cumple el equipo

Vigía no las verifica solo: se revisan en el PR.

- Se instala únicamente lo que el plan de la feature declara como dependencia aprobada.
- Toda entrada externa se valida antes de usarse.
- Cada historia de nivel medio o alto tiene al menos una prueba de abuso.
- Las historias de nivel alto las revisa una persona.

## Excepciones

Las hace una persona, en `.vigia/config.yaml`, siempre con motivo. El agente no puede editar ese
archivo.

```yaml
packages:
  allow:
    - name: nombre-del-paquete
      reason: Quién lo aprobó y por qué
```

<!-- Ajusta las reglas del equipo a este proyecto. -->
