# Ensayo del paso de V2 a la raíz

Evidencia de [#230](https://github.com/squai-org/content-engine/issues/230): qué se probó antes del corte, cómo repetirlo y qué falta comprobar en el servidor. No es el plan del corte ni toca el despliegue de `main`. Todo corre con carpetas temporales y redes simuladas, sin tocar las dos instalaciones.

## Repetirlo

```sh
node --test tests/ensayo-del-corte.test.ts
node --test tests/pantallas-navegador.test.ts
```

## Qué quedó demostrado

| Qué | Prueba |
| --- | --- |
| La misma carpeta de datos de V2 arranca en la raíz con sus dos perfiles, piezas, hilos y archivos, y vuelve a `/v2` sin perder ni repetir un envío | `ensayo-del-corte` |
| Lo que solo tenía V1 no se importa y sus archivos quedan idénticos | `ensayo-del-corte` |
| Nada guardado en la base contiene la dirección `/v2` | `ensayo-del-corte` |
| La sesión de `/v2` no entra en la raíz: hay que entrar otra vez. La de `/v2` sigue sirviendo si se vuelve | `ensayo-del-corte` |
| Un envío cortado a la mitad queda por comprobar y el siguiente arranque no lo repite | `ensayo-del-corte`, `recuperar-publicacion` |
| Un respaldo anterior a un envío lo repetiría. Se ve antes de arrancarlo y se le anota | `ensayo-del-corte` |
| Migrar una instalación anterior, arrancar dos veces, cortar a la mitad y revertir | `retiro-de-listas`, `migracion-editorial`, `retiro-workspace`, `perfiles` |
| Tras publicar un video se cita el MP4 que salió y se borran sus temporales | `limpieza-de-video` |
| Cada pantalla cabe en tres anchos y dos temas, sin controles del sistema ni la ventana anterior de la pieza | `pantallas-navegador` |

Además se ensayó una vez con datos creados por el código de `main` (`f8b2921`), con dos perfiles y piezas publicadas, aprobadas y en revisión: pasaron a V2, a la raíz y de vuelta, y lo programado salió una vez por perfil.

`main` no tiene cambios que falten en `v2` y la fusión no da conflictos (31 de diciembre de 2026). Comprobarlo otra vez el día del corte.

## Comparar los envíos de dos bases

Con un solo programador corriendo, `npm run conciliar -- <content.db de ahora> <content.db de la otra>` dice qué salió y la otra repetiría, qué enviarían las dos, qué no se sabe si salió y cuántas ejecuciones quedan. No cambia nada, y termina en 1 si hay algo por resolver.

Antes de arrancar un respaldo de la misma instalación, con el servicio detenido, `--anotar` le escribe los envíos que ya salieron. Lo demás que cambió después del respaldo no se recupera: copiar antes la base actual.

Parar el servicio es la pausa del programador: no hay otro interruptor. Lo que vence mientras está detenido sale al arrancar si pasaron menos de 24 horas. Si pasaron más, queda en error sin publicarse.

## Lo que encontró el ensayo

| Qué | Estado |
| --- | --- |
| El respaldo diario de V2 no guardaba los montajes de YouTube terminados (`montajes`) | Corregido en `deploy/v2/backup.sh`. Hay que instalarlo a mano en la VM, y una prueba avisa si aparece otra carpeta sin respaldo |
| Los accesos que abrían Mantenimiento | Retirados. Qué reemplaza a cada uno: [ADR 0042](adr/0042-todo-se-cambia-en-el-chat.md) |

## Lo que solo se comprueba en el servidor

- La vuelta real de Meta y de LinkedIn a la dirección de la raíz. Cada una se registra en la app de la red.
- La sesión de Claude Code del usuario que quede sirviendo la raíz.
- Un envío real después del corte, pedido por una persona.
- Que el respaldo diario instalado en la VM sea el de este repositorio.
