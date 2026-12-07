# Plan: login con correo

Ejemplo lleno de la plantilla [`plan.md`](../../../packages/templates/tgd/plan.md).

Spec: [spec.md](spec.md) · Nivel de exposición: alto

## Superficie declarada

### Dependencias aprobadas

| Paquete | Versión o rango | Motivo |
| --- | --- | --- |
| `express` | `^5` | Servidor HTTP |
| `argon2` | `^0.44` | Hash de contraseñas resistente a fuerza bruta |
| `express-rate-limit` | `^8` | Límite de intentos (abuso 1) |

`argon2` compila código al instalarse: Vigía lo avisa con `pkg/install-scripts`.

### Endpoints nuevos

| Método y ruta | Quién puede llamarlo | Entrada que recibe |
| --- | --- | --- |
| `POST /login` | Cualquiera | `email`, `password` |
| `POST /logout` | Con sesión | Cookie de sesión |

### Permisos y secretos

- `SESSION_SECRET` y `DATABASE_URL` por variable de entorno, declaradas sin valor en `.env.example`.
- El usuario de base de datos solo lee `users` y escribe `sessions`.

## Amenazas (STRIDE, solo nivel alto)

| Amenaza | Cómo podría pasar aquí | Qué lo impide |
| --- | --- | --- |
| Suplantación | Adivinar contraseñas | Límite de intentos y argon2 |
| Manipulación | Inyección SQL en el correo | Consultas parametrizadas |
| Repudio | Negar un acceso | Registro de intentos con fecha e IP |
| Divulgación de información | Enumerar correos | Respuesta idéntica en ambos errores |
| Denegación de servicio | Saturar el hash con peticiones | Límite por IP antes de calcular el hash |
| Elevación de privilegios | Reusar la sesión de otra persona | Token aleatorio, con expiración y rotado al entrar |

## Diseño

`routes/login` valida la entrada, aplica el límite y llama a `auth/verify`, que busca el usuario con
una consulta parametrizada y compara el hash. Si coincide, `auth/session` crea el token.

## Evidencia para cerrar

- [ ] Las 4 pruebas de abuso fallaban antes del cambio y ahora pasan
- [ ] `vigia check` sin hallazgos
- [ ] Revisión humana
