import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { valoresDelGuion } from './115-valores-del-guion.ts';
import { duracionPorFormato } from './120-duracion-por-formato.ts';
import { bibliotecaDeSonidos } from './122-biblioteca-de-sonidos.ts';

/** Un módulo por actualización. No modificar números ya desplegados. */
export const WORKSPACE_UPDATES: readonly WorkspaceUpdate[] = [valoresDelGuion, duracionPorFormato, bibliotecaDeSonidos];
