# Constitución de seguridad

Estos principios aplican a todo cambio en el proyecto, lo haga una persona o un agente.

1. Ninguna dependencia entra sin estar declarada en el plan de su feature.
2. Ningún secreto vive en el código ni en el repositorio.
3. Toda entrada externa se valida antes de usarse.
4. Las consultas a base de datos siempre son parametrizadas.
5. Cada historia de nivel medio o alto tiene al menos una prueba de abuso.
6. El agente no modifica `.vigia/`, los hooks ni el CI.
7. Saltar una compuerta requiere una persona y un motivo escrito.

<!-- Ajusta esta lista al proyecto. Vigía la lee al iniciar cada sesión. -->
