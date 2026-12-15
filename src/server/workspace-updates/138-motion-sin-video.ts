import { profileDir } from '../domain.ts';
import type { WorkspaceUpdate } from '../workspace-updates.ts';

const BROKEN = 'if (!document.getElementById("footage").getAttribute("src")) document.getElementById("footage").remove();';
const FIXED = ['const footage = document.getElementById("footage");', 'if (footage && !footage.getAttribute("src")) footage.remove();'];

/**
 * El motion llega a la biblioteca sin el nodo de video y esa línea lo leía sin comprobarlo: la página fallaba antes
 * de registrar el timeline. Solo se cambia esa línea, así que el código propio y el logo de cada perfil se conservan.
 */
export const motionSinVideo: WorkspaceUpdate = {
  number: 138,
  title: 'El motion anima aunque la biblioteca no tenga el video',
  apply({ profiles, read, write }) {
    for (const { id } of profiles) {
      const path = `${profileDir(id)}/templates/componentes.html`;
      const text = read(path);
      if (!text?.includes(BROKEN)) continue;
      write(path, text.replace(BROKEN, FIXED.join(text.includes('\r\n') ? '\r\n' : '\n')));
    }
  },
};
