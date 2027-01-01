# Claude trabaja en una sala aislada

Estado: aceptado (2027-01-01)

Amplía el [0007](0007-aislamiento-por-perfil.md): lo que separa a un perfil de otro deja de depender solo de que Claude Code respete sus reglas.

## Contexto

La app es un puente y Claude debe traer lo que Claude Code ya sabe hacer: abrir archivos, usar la consola y navegar. No podía, porque corría con el usuario del servicio. Ese usuario lee la base con los tokens de las redes, las claves de la app y los perfiles de todos, y además cada Claude recibía esas claves en su entorno. Con consola, una página con instrucciones ocultas bastaba para llevárselas.

La consola aislada que trae Claude Code no cubre esto: solo encierra los comandos, y su documentación pide aislar el proceso entero cuando nadie mira.

## Decisión

- **Todo Claude corre en una sala** armada con bubblewrap (`src/server/sala.ts`). Ahí existen los programas del servidor, el perfil, lo General y las carpetas de ese trabajo. La base, las claves, el código instalado y los demás perfiles no están.
- **Las claves de la app no salen de la app.** Claude recibe una lista corta de variables, con sala o sin ella. Una variable nueva no le llega si no se agrega a esa lista.
- **Cada perfil guarda aparte sus sesiones de Claude.** La sesión de un perfil no existe en la sala de otro. El inicio de sesión de Claude es el mismo para todos.
- **La app lanza sus servidores de herramientas** y Claude los alcanza por HTTP. Leer la base o dibujar ocurre fuera de la sala.
- **Los permisos siguen.** La sala dice qué existe y los permisos dicen qué se puede hacer con eso.
- **Quien lee la web no pide direcciones de esta máquina.**
- **Este cambio no le da herramientas nuevas a nadie.** La consola y lo demás llegan después, sobre la sala.

## Alternativas descartadas

- **Solo la consola aislada de Claude Code.** Deja a Claude y sus otras herramientas con los permisos del servicio.
- **Un contenedor por ejecución.** Exige instalar y dar permisos a Docker en la VM, y una imagen que mantener al día.
- **Un usuario del sistema por perfil.** El servicio tendría que poder cambiar de usuario, y hoy no gana permisos.

## Consecuencias

- La VM necesita bubblewrap. Sin él Claude trabaja como antes, protegido solo por los permisos, y V2 lo avisa al arrancar (`claude.sala`).
- Al instalar este cambio, las sesiones abiertas de Claude se rehacen una vez desde lo guardado en la app: el primer mensaje de cada hilo gasta más. Instalar bubblewrap después las rehace otra vez.
- La red es la del servidor, y en la web se niegan por su nombre esta máquina y los datos de la nube. El [ADR 0368](0368-consola-en-el-chat.md) le da una salida propia, que solo llega a direcciones públicas.
- Quien escribe en la carpeta de Claude Code podría cambiar su inicio de sesión. Hoy nadie puede escribir ahí.
