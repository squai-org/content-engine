# Operación de V2

El entorno de [#237](https://github.com/squai-org/content-engine/issues/237) ya está provisionado. La rama de integración de [#194](https://github.com/squai-org/content-engine/issues/194) es `v2`. Crear las ramas de trabajo desde `origin/v2` y abrir los PR con base `v2`. Mantener `main` y la raíz para la aplicación vigente hasta que se apruebe la promoción.

## Entregar un cambio

1. En los PR a `v2` y al integrar, CI reparte las pruebas entre cuatro runners. Cada runner compila la web una vez mientras instala dependencias. Las pruebas de navegador usan copias independientes. CI también comprueba tipos y prueba el bundle de V2 en Chromium por separado. El control obligatorio `check` reúne los resultados y lista los fallos. Si la fusión deja en `v2` el mismo árbol que ya pasó CI en su PR, no se prueba otra vez. Si un PR toca `src/web`, las capturas quedan como artefactos `capturas-N` durante 3 días.
2. Un minuto después de cada intento, la VM consulta la punta de `v2`. Requiere CI verde para un push del mismo SHA en el repositorio original. A partir de los dos minutos de ejecución de CI, puede consultar hasta cinco veces más por ciclo, con 12 segundos de espera. Solo acelera si quedan más de 20 solicitudes y puede reservar una por minuto hasta que GitHub renueve la cuota. Si cambia la punta, abandona el intento. Una rama distinta, un PR, un resultado fallido o una tarea activa mantienen la versión instalada.
3. El usuario de compilación prepara la versión en una carpeta nueva. Si coincide el manifiesto de Playwright, copia los navegadores instalados antes de comprobar la instalación. El despliegue espera las publicaciones cercanas, respalda los datos y cambia solo el servicio de V2.
4. **Despliegue V2** confirma el entorno GitHub `v2` cuando CI pasa y la [salud pública](https://contenido.squai.io/v2/api/health) devuelve `ok: true`, `base: "/v2"` y el `commit` del push. Corre por separado para que la VM pueda ver CI terminado. Solo lee GitHub y la salud pública, sin llaves de producción. Recargar las pestañas abiertas para cargar el bundle nuevo.

El entorno GitHub `v2` solo admite esa rama. Si se reintenta CI tras un fallo, volver a ejecutar también **Despliegue V2** para ese mismo push si sigue en la punta. El verificador deja de esperar a los 30 minutos. El temporizador de la VM sigue activo. Comparar el SHA público con `git ls-remote origin refs/heads/v2` y consultar el diario si no coinciden.

## Actualizar la instalación de la VM

Para cambiar el destino de `main`, seguir [la preparación y el corte de producción](promocion.md). La actualización ordinaria de V2 no activa ese cambio.

Los cambios del producto se despliegan automáticamente. Los scripts y las unidades de la VM se instalan por separado tras revisarlos. Si ya están instalados el temporizador de un minuto y la reutilización de Chromium, basta con actualizar `deploy.sh`. Ejecutar desde una copia revisada, sin un despliegue en curso.

```sh
sudo install -o root -g root -m 755 deploy/v2/deploy.sh /usr/local/libexec/content-engine-v2/deploy.sh
sudo install -o root -g root -m 755 deploy/v2/build.sh /usr/local/libexec/content-engine-v2/build.sh
sudo install -o root -g root -m 755 deploy/v2/backup.sh /usr/local/libexec/content-engine-v2/backup.sh
sudo install -o root -g root -m 644 deploy/v2/content-engine-v2-deploy.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl restart content-engine-v2-deploy.timer
systemctl list-timers content-engine-v2-deploy.timer
```

## Verificar sin publicar

Abrir [V2](https://contenido.squai.io/v2/) y la [app actual](https://contenido.squai.io/) en dos pestañas. Entrar en V2, consultar los perfiles y la Biblioteca y recargar. Al salir de V2 se conserva la sesión de la raíz. Las cuentas sociales son reales y compartidas. Una publicación, cuota o revocación puede afectar a ambas. No usar publicaciones reales para verificar el despliegue.

El acceso a la VM permite consultar el estado sin leer credenciales.

```sh
systemctl status content-engine-v2
systemctl list-timers 'content-engine-v2-*'
sudo journalctl -u content-engine-v2-deploy -n 30 --no-pager
```

## Claude en V2

V2 usa su propia sesión de Claude Code, en `HOME=/var/lib/contenido-v2/home`. No se copia de producción ni de una cuenta personal (`clone-once.sh` la deja fuera) y el respaldo no la incluye. Es una credencial del servicio: quien entra en la app no la ve ni aporta la suya. Comprobarla en la VM, sin gastar, con el usuario del servicio y ese `HOME`:

```sh
claude auth status
```

Si falta o venció, el chat conserva el mensaje y avisa «Claude no tiene la sesión iniciada en el servidor». Iniciarla allí y pulsar «Reintentar». Los hilos viven en `content.db`: perder la sesión, o sus archivos bajo ese `HOME`, no pierde conversaciones.

La versión es fija: `deploy/claude-code.version`. Los despliegues no la instalan, porque `claude` es de toda la VM. Al arrancar, V2 registra un aviso (`claude.version`) si la instalada es otra, y trabaja sin subagentes, y sin poder escribirle a quien trabaja, hasta tener esa. Es la misma que usa producción: cambiarla cuando ninguna de las dos esté produciendo.

```sh
sudo npm install -g "@anthropic-ai/claude-code@$(cat /opt/content-engine-v2/current/deploy/claude-code.version)"
```

Para pasar a otra versión, antes de cambiar el archivo: instalarla en un equipo de desarrollo, correr `npm run comprobar-claude` (sesiones, skills, subagentes, memoria y permisos contra una API falsa, sin gastar) y repasar [los límites de los agentes](../../docs/limites-de-los-agentes.md).

Claude trabaja en una [sala aislada](../../docs/adr/0367-claude-en-una-sala.md), que necesita bubblewrap, y su [consola](../../docs/adr/0368-consola-en-el-chat.md), también socat. Si al arrancar V2 registra `claude.sala`, falta una de las dos: Claude trabaja sin consola y, sin la sala, solo lo protegen sus permisos. Instalarlo basta, sin reiniciar: la ejecución siguiente ya la usa. Comprobarla con el usuario del servicio:

```sh
sudo dnf install -y bubblewrap socat unzip poppler-utils python3-pip
sudo -u contenido-v2 bwrap --unshare-user --unshare-pid --ro-bind / / echo sala-lista
```

Una respuesta del chat cuenta en `busy` de `/api/health`, igual que una producción, y dura como mucho 20 minutos, o los que diga `maxMinutes` en el archivo del coordinador. El despliegue la espera y lo intenta en el siguiente ciclo. Una respuesta en cola no lo retiene: se conserva y corre tras el reinicio.

## Comparar V2 con la app actual

`evaluacion.sh` produce los mismos encargos con las dos versiones, en su propia carpeta y sin publicar. Comparte con V2 la sesión de Claude y el procesador. Instalarlo y usarlo como indica [docs/evaluacion-creativa.md](../../docs/evaluacion-creativa.md).

## Datos y recuperación

La copia inicial única está en el workspace independiente de V2. El script de clonación nunca se invoca desde CI y rechaza una instalación existente. Las automatizaciones heredadas se desactivaron en la copia. Las autorizaciones de redes se validaron con lecturas. Antes de reconectar, comprobar que cada proveedor admite el retorno de V2 indicado en la configuración.

Hay un respaldo inicial, uno previo al último despliegue y copias diarias de V2. Ante un fallo de salud se intenta volver al código anterior y se bloquea el SHA fallido. Revisar migraciones, escrituras y envíos aceptados antes de restaurar datos. La recuperación requiere comprobar el estado de la cola para evitar duplicados. Un respaldo no sabe lo que salió después: compararlo antes de arrancarlo, como dice [el ensayo](../../docs/ensayo-del-corte.md).

Al finalizar #194, ensayar #230 y obtener aprobación antes de cambiar el destino de producción. Promover el mismo workspace V2. Los cambios exclusivos de V1 posteriores a la copia quedan fuera. Eliminar el workspace anterior únicamente después de verificar la promoción y el respaldo.
