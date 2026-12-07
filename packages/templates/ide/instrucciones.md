# Cómo trabajar en este proyecto (Vigía · TGD)

Este proyecto usa TGD (Threat-Gated Development): la spec declara lo permitido y Vigía impide lo
demás con hooks.

## Ciclo de cada cambio

1. Clasifica la exposición: bajo, medio o alto.
2. Modela el abuso en `specs/<feature>/spec.md`.
3. Declara la superficie en `specs/<feature>/plan.md`: dependencias, endpoints, permisos y secretos.
4. Escribe la prueba de abuso y comprueba que falla.
5. Implementa.
6. Verifica: pruebas de abuso en verde, dependencias, secretos y patrones inseguros.
7. Cierra con evidencia en el PR.

Las plantillas están en `specs/_templates/` y las reglas del proyecto en `.vigia/constitution.md`.

## Reglas para el agente

- No instales paquetes que no estén en las dependencias aprobadas de `plan.md`. Si necesitas uno,
  propón agregarlo al plan y espera la aprobación.
- No edites código en `src/` sin el `plan.md` de la feature.
- Si Vigía bloquea una acción, aplica la alternativa que propone. No busques otra vía: ni otro
  comando, ni otra herramienta, ni escribir el archivo desde la terminal.
- No leas `.env` ni llaves. Usa `.env.example` para conocer los nombres de las variables.
- No edites `.vigia/`, los hooks, el CI ni `.npmrc`. Pide a la persona que haga el cambio.
- Los secretos van en variables de entorno, nunca en el código.
