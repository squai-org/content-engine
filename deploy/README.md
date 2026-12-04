# Despliegue

## Cómo funciona
Cuando el CI pasa en `main`, el workflow **Deploy** se conecta por SSH como `deploy` y pide desplegar ese SHA. La llave solo puede ejecutar `/usr/local/sbin/content-engine-deploy`, que acepta únicamente un SHA de 40 hex y lanza `deploy.sh` (build, reinicio, health check y rollback automático). Antes de reiniciar, `deploy.sh` espera hasta `DEPLOY_WAIT_SECONDS` (600) a que no haya ejecuciones corriendo (`/api/health` → `busy`). Si sigue ocupado, reinicia y la ejecución se reintenta desde cero.

## Desplegar o volver a una versión anterior
Actions → Deploy → Run workflow → `ref` (rama, tag o SHA; por defecto `main`).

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
