# Despliegue de main sobre el workspace de V2

El PR a `v2` prepara el código. La promoción requiere el ensayo de [#230](https://github.com/squai-org/content-engine/issues/230) y la aprobación explícita del corte de [#194](https://github.com/squai-org/content-engine/issues/194). El merge a `main` solo se realiza después de preparar la VM. Hasta entonces, producción y su llave conservan su destino actual.

## Preparación

Usar la versión revisada que se va a promover, con finales de línea LF. Confirmar que el servicio de V2 lee primero `/etc/content-engine-v2.env` y después `current/release.env`. Mantener el valor de `PUBLIC_URL` del primer archivo en `https://contenido.squai.io/v2` para recuperar versiones anteriores. La nueva versión fija la raíz en su propio `release.env`.

En el ensayo aislado comprobar la configuración de Caddy, los destinos de OAuth, cookies, rutas, medios, recuperación y pausa de los programadores. El ensayo de CI simula servicios y no sustituye el ensayo operativo con datos saneados. El Caddyfile del sitio actual debe coincidir con `deploy/v2/Caddyfile`. Si ha cambiado, integrar primero esos cambios en las dos configuraciones.

## Solo durante el corte autorizado

1. Congelar integraciones, ediciones y automatizaciones. Registrar el SHA de V1 en producción y la punta de `main` anterior a la promoción para poder recuperar también su workflow. Elegir una ventana sin publicaciones próximas ni trabajos en curso. V1 sigue atendiendo la raíz y es la única que puede publicar mientras se prepara el corte. Revisar su agenda hasta el fin de la ventana. Verificar que V2 ya ejecuta el código con soporte para `DEPLOY_PAUSED`. Comprobar que ambos despliegues están inactivos y detener el temporizador de V2. Conservar ambos workspaces. No ejecutar `clone-once.sh`.

```bash
set -euo pipefail
sudo systemctl disable --now content-engine-v2-deploy.timer
test "$(systemctl show -p ActiveState --value content-engine-v2-deploy.service)" = inactive
sudo systemctl is-active content-engine.service
sudo install -d /etc/systemd/system/content-engine-v2.service.d
printf '[Service]\nEnvironment=DEPLOY_PAUSED=1\n' | sudo tee /etc/systemd/system/content-engine-v2.service.d/corte.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl restart content-engine-v2
curl -fsS --retry 10 --retry-connrefused http://127.0.0.1:8788/api/health |
  jq -e '.ok and .base=="/v2" and .busy==false and .deploymentPaused==true'
```

2. Con V2 en pausa, [conciliar los envíos](../../docs/ensayo-del-corte.md), respaldar ambas instalaciones y verificar las copias. Instalar los archivos desde la copia revisada con la llave y el usuario SSH actuales. El marcador es el último paso. Mantener una copia de los archivos anteriores fuera de los checkouts.

```bash
set -euo pipefail
bin=/usr/local/libexec/content-engine-v2
forced=/usr/local/sbin/content-engine-deploy
rules=/etc/sudoers.d/content-engine-deploy
sudo test ! -e /etc/content-engine-main.enabled
sudo cmp deploy/v2/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --adapter caddyfile --config "$PWD/deploy/v2/Caddyfile.main"
save=$(sudo mktemp -d /var/backups/content-engine-v2/corte-XXXXXXXX)
echo "$save"
sudo cp -p "$forced" "$save/forced"
sudo cp -p "$rules" "$save/sudoers"
sudo cp -p "$bin/build.sh" "$bin/deploy.sh" /etc/caddy/Caddyfile "$save/"
sudo install -o root -g root -m 755 deploy/v2/{deploy,build}.sh "$bin/"
sudo install -o root -g root -m 644 deploy/v2/Caddyfile{,.main} "$bin/"
sudo install -o root -g root -m 755 deploy/ssh-deploy.sh "$forced"
printf 'deploy ALL=(root) NOPASSWD: %s/deploy.sh main [0-9a-f]*, %s/deploy.sh manual [0-9a-f]*\n' "$bin" "$bin" | sudo tee "$save/new-sudoers" >/dev/null
sudo visudo -cf "$save/new-sudoers"
sudo install -o root -g root -m 440 "$save/new-sudoers" "$rules"
sudo install -o root -g root -m 644 /dev/null /etc/content-engine-main.enabled
```

3. Fusionar en `main`. **Deploy** espera el CI verde del push y envía `main:<SHA>`. La VM comprueba la punta de `main`, compila en otra carpeta, reutiliza Chromium y respalda antes de cambiar la versión. V1 sigue activa durante CI, compilación y verificación local. El primer corte exige V2 en pausa, el temporizador inactivo y V1 libre de trabajos y envíos cercanos. Un trabajo o envío en curso en V2 cancela el corte. Las piezas que vencen en pausa siguen pendientes para la conciliación. Solo después de verificar la raíz por Caddy con el SHA correcto y la pausa activa, detiene V1 y deshabilita su arranque.
4. Confirmar en `https://contenido.squai.io/api/health` la raíz, el SHA completo y `deploymentPaused: true`. Durante la pausa, la API solo permite salud, sesión y lectura de estado y perfiles. Analítica y los retornos OAuth responden 503. Conciliar con el estado final de V1, incluidas las piezas vencidas durante la pausa. Si hay dudas sobre un envío, mantener la pausa. Una vez resueltas, retirar la pausa de V2, verificar la salud con el mismo SHA y comprobar las rutas y los retornos de proveedores. Establecer `V2_PROMOTED=true` en las variables del repositorio para retirar la confirmación temporal. La eliminación de V1 requiere aprobación aparte.

```bash
set -euo pipefail
test "$(systemctl show -p ActiveState --value content-engine.service)" = inactive
test "$(systemctl is-enabled content-engine.service)" = disabled
sudo rm /etc/systemd/system/content-engine-v2.service.d/corte.conf
sudo systemctl daemon-reload
sudo systemctl restart content-engine-v2
curl -fsS --retry 10 --retry-connrefused https://contenido.squai.io/api/health |
  jq -e --arg sha "$(basename "$(readlink /opt/content-engine-v2/current)" | sed 's/^main-//')" \
    '.ok and .base=="/" and .commit==$sha and .deploymentPaused!=true'
```

## Siguientes despliegues y reversión

Cada push aprobado a `main` usa la misma ruta SSH. La opción manual acepta referencias de la línea principal que ya contienen la configuración de promoción. No permite realizar el primer corte. Un fallo local de activación intenta recuperar el código previo y, durante la primera promoción, la configuración anterior de Caddy. Un fallo de la verificación pública marca el workflow en rojo y requiere comprobar el destino antes de reintentar.

Los siguientes despliegues esperan hasta diez minutos si hay trabajo, un envío en curso o una publicación próxima con canal conectado. Si el respaldo falla antes del cambio, vuelve a arrancar la versión actual. Si falla la recarga de Caddy al deshacer el primer corte, se conservan V1 activa y V2 en pausa con la configuración de raíz. El archivo de Caddy en disco puede diferir de la configuración activa. Verificar V1 en el puerto 8787, restaurar y recargar el Caddyfile anterior y confirmar que la raíz responde por V1 antes de devolver V2 a `/v2`.

### Volver a V1 y recuperar su CD

1. Con autorización de producción, congelar integraciones, deshabilitar **Deploy** y comprobar que no quedan ejecuciones en curso. Mantener o volver a poner V2 en pausa. Si V1 sigue activa, comprobar que Caddy le entrega la raíz. Si se detuvo, conciliar primero los envíos, habilitarla con `sudo systemctl enable --now content-engine.service` y confirmar su salud local antes de recargar Caddy con la configuración anterior.
2. Recuperar el enlace de V2 a su versión previa, reiniciarla en pausa y verificar su base y salud. Restaurar los archivos guardados, incluidos el comando forzado y sudoers. Quitar el marcador, revertir la variable de repositorio y verificar los destinos antes de reactivar el temporizador. No restaurar datos automáticamente ni mezclar los dos workspaces.
3. Si se fusionó la promoción, mantener **Deploy** deshabilitado hasta revertirla mediante un PR aprobado a `main`. Recuperar juntos el código de V1 y su workflow anterior. Comparar con la punta registrada, revisar cambios posteriores y exigir CI verde. Comprobar que el workflow vuelve a enviar el SHA sin prefijo y verifica la salud de V1. Las órdenes `main:SHA` y `manual:SHA` son incompatibles con el comando restaurado.
4. Comparar el comando restaurado con la copia guardada mediante `sudo cmp "$save/forced" "$forced"` y comprobar sus permisos y sudoers. No invocarlo para probarlo. Hay versiones de V1 que ignoran `--check` y despliegan. Verificar la raíz de V1 y habilitar **Deploy** solo con los dos extremos compatibles y sin ejecuciones pendientes. No reintentar ejecuciones de la promoción.
