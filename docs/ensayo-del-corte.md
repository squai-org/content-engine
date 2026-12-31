# Ensayo del paso de V2 a la raíz

Evidencia de [#230](https://github.com/squai-org/content-engine/issues/230): qué se probó antes del corte, cómo repetirlo y qué falta comprobar en el servidor. No es el plan del corte ni toca el despliegue de `main`. Todo corre con carpetas temporales y redes simuladas, sin tocar las dos instalaciones.

## Repetirlo

```sh
node --test tests/ensayo-del-corte.test.ts
node --test tests/conciliacion.test.ts
node --test tests/pantallas-navegador.test.ts # sin Chromium de Playwright se salta
```

## Qué quedó demostrado

| Qué | Prueba |
| --- | --- |
| La misma carpeta de datos de V2 arranca en la raíz con sus dos perfiles, piezas, hilos y archivos, y vuelve a `/v2` sin perder ni repetir un envío | `ensayo-del-corte` |
| Lo que solo tenía V1 no se importa y sus archivos quedan idénticos | `ensayo-del-corte` |
| Ni la base, salvo los registros, ni los archivos del workspace guardan la dirección `/v2` | `ensayo-del-corte` |
| La sesión de `/v2` no entra en la raíz: hay que entrar otra vez. La de `/v2` sigue sirviendo si se vuelve | `ensayo-del-corte` |
| Un envío cortado a la mitad queda por comprobar y el siguiente arranque no lo repite | `ensayo-del-corte`, `recuperar-publicacion` |
| Un respaldo anterior a un envío lo repetiría. Se ve antes de arrancarlo y se pone al día, también con éxito parcial, con lo que se canceló y con una base de una versión anterior | `ensayo-del-corte`, `conciliacion` |
| Migrar una instalación anterior, arrancar dos veces, cortar a la mitad y revertir | `retiro-de-listas`, `migracion-editorial`, `retiro-workspace`, `perfiles` |
| Tras publicar un video se cita el MP4 que salió y se borran sus temporales | `limpieza-de-video` |
| Cada pantalla cabe en tres anchos y dos temas, sin controles del sistema ni la ventana anterior de la pieza | `pantallas-navegador` |

Además se ensayó una vez con datos creados por el código de `main` (`f8b2921`), con dos perfiles y piezas publicadas, aprobadas y en revisión: pasaron a V2, a la raíz y de vuelta, y lo programado salió una vez por perfil.

`main` no tiene cambios que falten en `v2` y la fusión no da conflictos (31 de diciembre de 2026). Comprobarlo otra vez el día del corte.

## Comparar los envíos de dos bases

`npm run conciliar -- <content.db de ahora> <content.db de la otra>` dice qué salió en una y la otra no sabe, qué enviaría solo la otra porque en la de ahora se borró o se retiró, qué nadie sabe si salió, qué tienen pendiente las dos y cuántas ejecuciones quedan. No escribe en ninguna base, aunque SQLite deja al lado sus archivos `-wal` y `-shm`. Termina en 1 si hay algo por resolver. Lo pendiente en las dos no cuenta como fallo: solo dice que no pueden correr a la vez.

Antes de arrancar un respaldo de la misma instalación:

1. Detener el servicio.
2. Guardar la base actual con `sqlite3 content.db ".backup copia.db"`. Copiar solo `content.db` pierde lo que siga en el `-wal`.
3. Correr `conciliar` con `--anotar`. Le pasa al respaldo, enteras, las piezas cuyos envíos cambiaron. La que se borró vuelve a revisión, sin salir.

Lo demás que cambió después del respaldo no se recupera, y los archivos de `media` tampoco los copia.

Para pausar el programador de V1 se detiene el servicio. En V2 se puede [arrancar en pausa durante el corte](../deploy/v2/promocion.md) con `DEPLOY_PAUSED=1`. Lo que vence durante la pausa sale al reanudar si pasaron menos de 24 horas. Si pasaron más, queda en error sin publicarse (`programador`). Al enviar, la app comprueba que la cuenta conectada sea la que se aprobó (`conexion-instagram`, `conexion-linkedin`).

## Lo que encontró el ensayo

| Qué | Estado |
| --- | --- |
| El respaldo diario de V2 no guardaba los montajes de YouTube terminados (`montajes`) | Corregido en `deploy/v2/backup.sh`. Hay que instalarlo a mano en la VM, y una prueba avisa si aparece otra carpeta sin respaldo |
| Los accesos que abrían Mantenimiento | Retirados. Qué reemplaza a cada uno: [ADR 0042](adr/0042-todo-se-cambia-en-el-chat.md) |

## Lo que solo se comprueba en el servidor

- La vuelta real de Meta y de LinkedIn a la dirección de la raíz. Cada una se registra en la app de la red.
- La sesión de Claude Code del usuario que quede sirviendo la raíz.
- Un envío real después del corte, pedido por una persona.
- El destino y la redirección de Caddy, y los scripts de despliegue. No tienen prueba aquí.
- Que el respaldo diario instalado en la VM sea el de este repositorio.
