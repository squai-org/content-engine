# Los ajustes van en una sola ventana

Estado: aceptado (2026-12-31)

Reemplaza del ADR [0031](0031-composicion-en-tres-paneles.md) que lo que no se usa a diario se abra como vista desde Ajustes, y que Ajustes sea una entrada con su palabra en el menú. Lo demás sigue igual.

## Contexto

Ajustes era una ventana pequeña que casi solo tenía botones hacia otras pantallas: Perfiles, Automatización, Credenciales y Servidor. Cada una conservaba la composición de antes del kit, y lo mismo se repetía en varias: la planificación de un perfil estaba en dos, y la URL de redirección en cada perfil. Servidor mostraba sobre todo gráficas de la máquina, que no ayudan a publicar.

## Decisión

- **Una ventana amplia con todo adentro.** A la izquierda, cinco secciones y una búsqueda: General, Perfiles, Automatización, Credenciales y Servidor. A la derecha, un ajuste por fila: qué es, qué hace en una frase y su control. Ninguna fila lleva a otra pantalla.
- **Un perfil se abre en la misma ventana**, con sus canales y su planificación. Ahí se elige también si se planea cada semana. Conectar una cuenta devuelve a ese sitio, y si falló dice por qué.
- **Cada cambio se guarda solo**: al tocarlo o al salir del campo. Lo guardado se dice junto al título y lo que falla, en su fila. Un secreto no vuelve del servidor: se reemplaza o se borra.
- **De Servidor queda lo que se atiende**: los avisos, si se está produciendo, el espacio en disco, copiar los registros y revertir una actualización de los documentos.
- **La ventana está en la URL** (`ajustes` y `ajustes-perfil`), encima de la vista en la que se abrió. El botón de volver del teléfono la cierra.
- **Al pie del menú van dos íconos sin palabra**: la tuerca y Analítica. Su nombre está en el Tooltip y para quien no los ve.

## Dónde quedó cada cosa

| Antes | Ahora |
| --- | --- |
| Perfiles, con Canales y Planificación | Ajustes, Perfiles |
| Perfiles del planner, en Automatización | «Planear cada semana», en cada perfil |
| Automatización | Ajustes, Automatización |
| Credenciales, y en cada perfil la URL de redirección y los permisos | Ajustes, Credenciales, una sola vez |
| Botón Biblioteca del perfil | Biblioteca, con el perfil elegido arriba |
| Servidor: Máquina | Ajustes, Servidor, con el disco y los avisos. Las gráficas no siguen |
| Servidor: Ejecuciones | Producción, y las de una pieza en ella |
| Servidor: Agentes y el costo de la semana | No siguen. El costo de cada ejecución está en su pieza |
| Servidor: Registros | Se copian por nivel y por fecha. Leerlos y buscarlos en pantalla no sigue |
| Servidor: Actualizaciones | Ajustes, Servidor |

## Consecuencias

- Un enlace guardado a una de esas pantallas abre su sección. Uno a Perfiles con un perfil, ese perfil.
- Un ajuste nuevo es una fila en su sección (`Ajuste.tsx`) y su nombre en la búsqueda (`Ajustes.tsx`).
- `CampoNumero` ahora es una fila de ajuste. El kit lo dibuja como campo de formulario: se aprobó así con el mockup, igual que la fila, las horas de publicación con su × y el pie del menú.
- `/api/queue`, `/api/costs` y `/api/server/agents` ya no los usa la app. Siguen para consultar el servidor.
