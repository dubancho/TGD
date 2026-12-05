# TGD: Threat-Gated Development

TGD es una capa de seguridad para trabajar con agentes de código. No reemplaza tu metodología (SDD, FTD, ODD): agrega compuertas en puntos fijos y exige que cada regla importante sea ejecutable.

**Tesis:** el agente no decide qué es seguro. La spec declara lo permitido y el entorno impide lo demás.

## Principios

1. **Restricción antes que instrucción.** Una regla que solo vive en el prompt es una recomendación.
2. **Abuso primero.** Cada historia empieza con un caso de abuso y una prueba que falla.
3. **Superficie declarada.** Dependencias, endpoints, datos sensibles y permisos van en el plan. Lo no declarado se bloquea.
4. **Menor privilegio del agente.** No lee secretos, no publica, no toca los controles.
5. **Evidencia para cerrar.** "Listo" son checks en verde.
6. **Excepción explícita.** Solo una persona salta una compuerta, con motivo registrado.

## Niveles de exposición

| Nivel | Señales | Qué exige |
| --- | --- | --- |
| Bajo | Estilos, textos, refactor interno | Compuertas automáticas |
| Medio | Endpoint, dependencia o entrada de usuario nueva | + superficie declarada + 1 prueba de abuso |
| Alto | Auth, pagos, datos personales, cifrado, archivos, comandos | + STRIDE + todas las pruebas de abuso + revisión humana |

## Ciclo por cambio

1. Clasificar la exposición.
2. Modelar el abuso.
3. Declarar la superficie en el plan.
4. Escribir la prueba de abuso y verla fallar.
5. Implementar con los hooks activos.
6. Verificar: abuso en verde, dependencias, secretos, patrones.
7. Cerrar con evidencia en el PR.

## Sobre otras metodologías

| Base | Dónde entra TGD |
| --- | --- |
| SDD | Secciones de abuso y superficie en spec y plan; compuertas entre fases |
| FTD | Superficie y prueba de abuso como ítems obligatorios del checklist |
| ODD | Solo compuertas automáticas; si las señales suben, escala de nivel |
