import type { FileVersion, VersionOrigin } from './api.ts';

const ORIGIN_LABEL: Record<VersionOrigin, string> = {
  actualizacion: 'Actualización',
  archivos: 'Editado en Archivos',
  inicial: 'Archivo inicial',
  semilla: 'Actualización de la semilla',
  aprendizaje: 'Aprendizaje del revisor',
  planner: 'Research del planner',
  informe: 'Informe semanal',
  restauracion: 'Restauración',
  previa: 'Contenido previo al historial',
  migracion: 'Migrado a su perfil',
  copia: 'Copiado de otro perfil',
  plantilla: 'Versión publicada de la plantilla visual',
  skills: 'Activada en la sección Skills',
  marca: 'Cambio de marca',
  memoria: 'Orden de la memoria',
  chat: 'Cambiado en el chat',
};

/** De dónde salió una versión de un archivo. */
export function originLabel({ origin, source, update }: FileVersion): string {
  if (update) return origin === 'restauracion' ? `Reversión de actualización ${update}` : `Actualización ${update}`;
  if (!source) return ORIGIN_LABEL[origin] ?? origin;
  return `Copiado de ${source.profile}${source.version ? ` (versión ${source.version})` : ''}`;
}

export const when = (iso: string) => new Date(iso).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
