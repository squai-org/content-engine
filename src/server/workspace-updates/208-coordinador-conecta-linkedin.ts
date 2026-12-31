import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
/** Lo que la actualización 207 dejó dicho cuando desde el chat solo se conectaba Instagram, y cómo queda. */
const CHANGES = [
  ['conectar o reconectar Instagram,', 'conectar o reconectar Instagram o LinkedIn,'],
  ['la persona autoriza en Instagram, vuelve', 'la persona autoriza en la red, vuelve'],
  [
    'LinkedIn se conecta en la pestaña Canales del perfil, donde también se desconecta cualquier cuenta.',
    'En LinkedIn, una persona conecta su perfil y una empresa elige una de sus páginas. Las cuentas se desconectan en la pestaña Canales del perfil.',
  ],
] as const;

/** El coordinador muestra también la conexión de LinkedIn en el hilo. Lo demás que diga su archivo se conserva. */
export const coordinadorConectaLinkedin: WorkspaceUpdate = {
  number: 208,
  title: 'El coordinador muestra la conexión de LinkedIn en el chat',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (!before) return;
    const after = CHANGES.reduce((text, [old, now]) => text.replace(old, now), before);
    if (after !== before) write(COORDINATOR, after);
  },
};
