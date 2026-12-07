# Spec: login con correo

Ejemplo lleno de la plantilla [`spec.md`](../../../packages/templates/tgd/spec.md).

## Qué y para quién

Una persona registrada entra con su correo y contraseña y obtiene una sesión de 8 horas. Funciona
si con datos correctos ve su perfil y con datos incorrectos recibe un mensaje que no revela nada.

## Datos sensibles

| Dato | Dónde se guarda | Quién puede verlo |
| --- | --- | --- |
| Correo | Tabla `users` | La propia persona y soporte |
| Hash de la contraseña | Tabla `users` | Nadie; solo lo compara el servidor |
| Token de sesión | Cookie `HttpOnly` | El navegador de la persona |

## Nivel de exposición

**Alto** (STRIDE, todas las pruebas de abuso y revisión humana)
- [x] Autenticación o permisos
- [x] Datos personales
- [x] Cifrado

**Medio**
- [x] Endpoint nuevo
- [x] Dependencia nueva
- [x] Entrada de usuario nueva

**Nivel:** alto

## Casos de abuso

| # | El atacante intenta… | Debe pasar… | Prueba |
| --- | --- | --- | --- |
| 1 | Probar muchas contraseñas contra un correo | Al sexto intento en 15 minutos responde 429 | `bloquea tras cinco intentos fallidos` |
| 2 | Averiguar qué correos están registrados | Mismo mensaje y código si el correo no existe o la clave es mala | `no revela si el correo existe` |
| 3 | Inyectar SQL en el campo de correo (`' OR 1=1 --`) | Responde 401 sin error de base de datos | `trata el correo como dato` |
| 4 | Robar la sesión desde un script en la página | La cookie no es accesible desde JavaScript | `la cookie es HttpOnly, Secure y SameSite` |
