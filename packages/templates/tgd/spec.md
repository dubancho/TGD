# Spec: <feature>

<!-- Se llena en unos 15 minutos. Borra los comentarios al terminar. -->

## Qué y para quién

<!-- Dos o tres frases: quién lo usa, qué logra y cómo se sabe que funciona. -->

## Datos sensibles

<!-- Datos personales, credenciales o dinero que esta feature toca. Si no toca nada, escribe "Ninguno". -->

| Dato | Dónde se guarda | Quién puede verlo |
| --- | --- | --- |
|  |  |  |

## Nivel de exposición

<!-- Marca las señales que apliquen. El nivel es el más alto que tenga una marcada. -->

**Alto** (STRIDE, todas las pruebas de abuso y revisión humana)
- [ ] Autenticación o permisos
- [ ] Pagos
- [ ] Datos personales
- [ ] Cifrado
- [ ] Subir o leer archivos
- [ ] Ejecutar comandos

**Medio** (superficie declarada y al menos 1 prueba de abuso)
- [ ] Endpoint nuevo
- [ ] Dependencia nueva
- [ ] Entrada de usuario nueva

**Bajo** (solo las compuertas automáticas)
- [ ] Estilos, textos o refactor interno

**Nivel:** bajo | medio | alto

## Casos de abuso

<!--
Qué intentaría un atacante, no qué hace el usuario normal.
Nivel alto: mínimo 3. Nivel medio: mínimo 1. Cada uno con la prueba que lo demuestra.
Ejemplo: "Prueba miles de contraseñas contra un correo" → se bloquea al sexto intento.
-->

| # | El atacante intenta… | Debe pasar… | Prueba |
| --- | --- | --- | --- |
| 1 |  |  |  |
| 2 |  |  |  |
| 3 |  |  |  |
