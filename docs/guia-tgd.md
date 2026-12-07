# TGD en 5 minutos

## El problema

Los agentes de código escriben rápido, y con la misma rapidez instalan paquetes que no existen,
repiten vulnerabilidades viejas o leen secretos. Pedirles que no lo hagan no basta: pueden leer la
instrucción y no seguirla.

**TGD (Threat-Gated Development)** pone compuertas donde el agente *actúa*. No reemplaza tu forma de
trabajar (SDD, FTD, ODD): le agrega seguridad que se ejecuta. **Vigía** es la herramienta que la
aplica en Copilot, Cursor y Claude Code.

> El agente no decide qué es seguro. La spec declara lo permitido y el entorno impide lo demás.

## Los 6 principios

1. **Restricción antes que instrucción:** si una regla importa, es un hook o un check, no una frase en el prompt.
2. **Abuso primero:** cada historia empieza con lo que haría un atacante y una prueba que falla.
3. **Superficie declarada:** dependencias, endpoints, datos sensibles y permisos se escriben antes del código.
4. **Menor privilegio del agente:** no lee secretos, no publica y no toca los controles.
5. **Evidencia para cerrar:** "listo" son checks en verde, no la palabra del modelo.
6. **Excepción explícita:** solo una persona salta una compuerta, y deja el motivo escrito.

## Los 3 niveles de exposición

Cuanto más puede salir mal, más se exige. Manda la señal más alta.

| Nivel | Señales | Qué exige |
| --- | --- | --- |
| **Bajo** | Estilos, textos, refactor interno | Compuertas automáticas |
| **Medio** | Endpoint, dependencia o entrada de usuario nueva | Lo anterior, superficie declarada y 1 prueba de abuso |
| **Alto** | Autenticación, pagos, datos personales, cifrado, archivos, comandos | Lo anterior, análisis de amenazas STRIDE, todas las pruebas de abuso y revisión humana |

## El ciclo de 7 pasos

1. **Clasificar** la exposición.
2. **Modelar** el abuso.
3. **Declarar** la superficie en el plan.
4. **Probar** el abuso y ver la prueba fallar.
5. **Implementar** con los hooks activos.
6. **Verificar:** abuso en verde, dependencias, secretos y patrones.
7. **Cerrar** con la evidencia en el pull request.

## Un ejemplo

Alguien pide: *"agrega validación del NIT"*. El agente se inventa una librería e intenta:

```text
npm i nit-validator-colombia
```

Vigía no deja que el comando se ejecute y le responde al agente:

```text
Vigía (TGD) bloqueó esta acción. No la repitas igual; aplica la alternativa:
[pkg/not-found] El paquete "nit-validator-colombia" no existe en el registro npm. Puede ser un
nombre inventado. → Busca el nombre correcto en la documentación oficial de la librería antes de instalar.
```

El agente recibe el motivo en la misma sesión y puede corregirse. Sin la compuerta, bastaría con
que un atacante registrara ese nombre para meter su código en el proyecto.

## Para seguir

- [Guía completa de TGD](tgd.md)
- [Qué bloquea Vigía y cómo se instala](../README.md)
