import type { WorkspaceUpdate } from '../workspace-updates.ts';
import { valoresDelGuion } from './115-valores-del-guion.ts';
import { valoresDelDiseno } from './116-valores-del-diseno.ts';
import { bibliotecaDeSonidos } from './122-biblioteca-de-sonidos.ts';

/** Un módulo por actualización. No modificar números ya desplegados. */
export const WORKSPACE_UPDATES: readonly WorkspaceUpdate[] = [valoresDelGuion, valoresDelDiseno, bibliotecaDeSonidos];
