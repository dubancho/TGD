# Plan: <feature>

<!-- Guárdalo como specs/<feature>/plan.md. Sin ningún plan, Vigía no deja editar src/. -->

Spec: [spec.md](spec.md) · Nivel de exposición: bajo | medio | alto

## Superficie declarada

### Dependencias aprobadas

<!-- Solo se instala lo que esté aquí. Si no hay ninguna, escribe "Ninguna". -->

| Paquete | Versión o rango | Motivo |
| --- | --- | --- |
|  |  |  |

### Endpoints nuevos

| Método y ruta | Quién puede llamarlo | Entrada que recibe |
| --- | --- | --- |
|  |  |  |

### Permisos y secretos

<!-- Variables de entorno (solo el nombre, nunca el valor), permisos de base de datos o de la nube. -->

## Amenazas (STRIDE, solo nivel alto)

<!-- Si el nivel no es alto, borra esta sección. -->

| Amenaza | Cómo podría pasar aquí | Qué lo impide |
| --- | --- | --- |
| Suplantación |  |  |
| Manipulación |  |  |
| Repudio |  |  |
| Divulgación de información |  |  |
| Denegación de servicio |  |  |
| Elevación de privilegios |  |  |

## Diseño

<!-- Piezas que cambian y cómo se conectan. Corto. -->

## Evidencia para cerrar

- [ ] Las pruebas de abuso fallaban antes del cambio y ahora pasan
- [ ] `vigia check` sin hallazgos
- [ ] Revisión humana (solo nivel alto)
