import type { WorkspaceUpdate } from '../workspace-updates.ts';

const COORDINATOR = '.claude/agents/coordinador.md';
/** Lo que dejó escrito la actualización 231. */
const ASKED = '- Archivo: si una red no lo recibe como está, explica por qué. Una imagen se puede convertir a JPG: hazlo solo si la persona acepta. Quitar un destino también lo decide ella.';
const CONVERTED = '- Archivo: si una red no recibe la imagen como está, la app le prepara sola una copia en JPG y la tarjeta lo dice. No lo preguntes. Las demás redes reciben el original. Si el problema es otro, como la medida o un video que la red no admite, explícalo. Quitar un destino lo decide la persona.';

/** El coordinador deja de pedir permiso para pasar una imagen a JPG. Si una persona cambió esa frase, se conserva la suya. */
export const jpgSinPreguntar: WorkspaceUpdate = {
  number: 271,
  title: 'Una imagen que una red no recibe se prepara en JPG sin preguntar',
  apply({ read, write }) {
    const before = read(COORDINATOR);
    if (before?.includes(ASKED)) write(COORDINATOR, before.replace(ASKED, CONVERTED));
  },
};
