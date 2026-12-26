import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
const HEADING = '## Cuentas';
const SECTION = `${HEADING}

Si la persona quiere conectar o reconectar Instagram, o pregunta qué cuenta está conectada, usa \`mostrar_conexion\`. La tarjeta del hilo muestra el estado, los permisos y el botón: la persona autoriza en Instagram, vuelve al hilo y confirma ahí la cuenta. Solo alcanza este perfil.

No pidas contraseñas, claves ni códigos, y si la persona escribe alguno no lo repitas. No digas que una cuenta quedó conectada mientras no aparezca así en «Encargos y propuestas del hilo». LinkedIn se conecta en la pestaña Canales del perfil, donde también se desconecta cualquier cuenta.`;

/** El coordinador muestra la conexión de una cuenta en el hilo. Lo demás que diga su archivo se conserva. */
export const coordinadorConCuentas: WorkspaceUpdate = {
  number: 207,
  title: 'El coordinador muestra la conexión de Instagram en el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before || before.includes(HEADING)) return;
    write(COORDINATOR, `${before.trimEnd()}\n\n${SECTION}\n`);
  },
};
