# Despliegue

Para la promoción de V2 a `main`, seguir [el procedimiento de corte](v2/promocion.md). La instalación descrita a continuación corresponde a V1. No ejecutar su instalador ni su restauración sobre el workspace promovido.

## Cómo funciona
Cuando el CI pasa en `main`, el workflow **Deploy** se conecta por SSH como `deploy` y pide desplegar ese SHA. La llave solo puede ejecutar `/usr/local/sbin/content-engine-deploy`, que acepta únicamente un SHA de 40 hex y lanza `deploy.sh` (build, reinicio, health check y rollback automático). Antes de reiniciar, `deploy.sh` espera hasta `DEPLOY_WAIT_SECONDS` (600) a que no haya ejecuciones corriendo (`/api/health` → `busy`). Si sigue ocupado, reinicia y la ejecución se reintenta desde cero.

## Desplegar
Actions → Deploy → Run workflow → `ref` (rama, tag o SHA; por defecto `main`).

El comando SSH usa el script que ya está instalado. Para proteger también la primera actualización desde una versión sin este mecanismo, ejecuta una vez `sudo bash /ruta/a/la/nueva/version/deploy/deploy.sh SHA` desde una copia aparte de la nueva versión. Deja el checkout instalado en su commit anterior hasta que el script tome el respaldo.

Tras esperar a la cola, el deploy detiene el servicio antes del checkout. La pausa incluye respaldo, build y arranque. Solo una instalación sin base, workspace ni medios omite el respaldo. Con datos, `backup.sh --predeploy` guarda el SHA instalado, una copia SQLite, `workspace/` y `media/` en `/var/backups/content-engine/predeploy.tar.gz` e imprime la ruta. Cada copia completa reemplaza la anterior. El respaldo diario y su limpieza de 14 días son independientes. Ambos usan `flock` para evitar solapamientos.

Si falla el respaldo, se vuelve a iniciar el servicio original sin cambiar el código. Si falla el checkout, el build, el arranque o la salud, el deploy detiene la versión fallida, verifica la copia, recupera el SHA y reemplaza los datos completos, incluidos medios. Aparta los diarios SQLite y archivos creados durante la migración. Recompila y comprueba la salud anterior. El deploy termina con error aunque la recuperación funcione.

## Volver al último respaldo previo

**Se pierden los cambios posteriores al respaldo**, incluidas piezas y subidas nuevas. Conserva una copia aparte si necesitas recuperarlos. Desplegar otro SHA por Actions crea un respaldo nuevo y no recupera los datos anteriores.

```bash
sudo bash /opt/content-engine/deploy/rollback.sh
```

El script usa el mismo archivo y comprueba su integridad antes de detener el servicio. Antes de arrancar, devuelve a `idea` solo las piezas de la base restaurada cuyo estado no figure en `STATUSES` del commit recuperado. Informa cuántas cambió. La recuperación automática conserva los estados originales.

Con rutas personalizadas usa los mismos `APP_DIR`, `DATA_DIR` y `DEST` en ambos comandos. Reserva espacio para extraer todos los datos junto a los actuales. La vuelta requiere el commit local y poder reconstruir dependencias. Si falla, revisa la salida, la carpeta temporal indicada y el servicio antes de intentar otro deploy.

## Corrida en seco de los scripts

Prueba manual fuera de `npm test`, sin sudo ni conexión al servidor. Se ejecutó con Git Bash, Git y tar reales, SQLite mediante Node y una adaptación de `.backup` con `VACUUM INTO`. Se simularon systemd, salud HTTP, espera, instalación, permisos y bloqueo. Para repetirla en un directorio temporal:

1. Apunta `APP_DIR`, `APP_HOME`, `DATA_DIR` y `DEST` a subdirectorios temporales. Usa `SERVICE=dummy` sin unidad y `PLAYWRIGHT_CLI=true`. Antepon al PATH dobles de los comandos anteriores, incluidos npm, runuser, ffmpeg, ffprobe, cmake, c++ y make. Haz que runuser ejecute el comando sin cambiar usuario.
2. Crea un repo local con origen local, un commit A con `src/server/domain.ts` y un B que agregue los scripts y un marcador. Vuelve a A. En datos crea `workspace/a`, `media/a` y `content.db` con `items(status TEXT)` y filas `revision`, `esperando material`, `preproduccion`.
3. Ejecuta desde una copia aparte `bash deploy/deploy.sh "$B"`. Simula que al arrancar B cambia los estados a `error`, modifica `workspace/a`, agrega archivos en workspace y medios y no responde. A sí responde. Resultado esperado y observado: ruta impresa, salida 1, A saludable, datos originales sin archivos nuevos.
4. Repite con B saludable, ejecuta el respaldo diario y luego `bash "$APP_DIR/deploy/rollback.sh"`. Se recuperó A y quedaron `revision`, `idea`, `idea`. Sin la carpeta de medios el respaldo falló y A siguió activo.

## Ver el resultado
Actions → Deploy → la ejecución → paso "Desplegar" (salida de `deploy.sh`). En el servidor: `journalctl -u content-engine`.

## Replicar en un servidor nuevo
```bash
# 1. Llave (en tu máquina)
ssh-keygen -t ed25519 -N '' -C content-engine-deploy -f deploy_key

# 2. Instalar (en el servidor); crea usuario, wrapper y sudoers
sudo DEPLOY_PUBLIC_KEY="$(cat deploy_key.pub)" bash deploy/install.sh dominio.ejemplo.com

# 3. Secretos
gh secret set DEPLOY_SSH_KEY < deploy_key
gh secret set DEPLOY_HOST --body IP_O_HOST
ssh-keyscan -t ed25519 IP_O_HOST | gh secret set DEPLOY_KNOWN_HOSTS
rm deploy_key deploy_key.pub
```
Abre el puerto 22 del servidor a los runners de GitHub (security list / firewall).
