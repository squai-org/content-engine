import { readFileSync } from 'node:fs';
import type { Planning, Slot, Taxonomy } from '../domain.ts';

const asset = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./assets/${name}`, import.meta.url), 'utf8')) as T;

/**
 * La planificación con que nace un perfil: los números del planner y del análisis, sin horarios. Cada número que
 * llega después trae su valor inicial en su propio archivo (137: los horarios libres del planner por pieza).
 */
export const INITIAL_PLANNING: Planning = { ...asset<Planning>('117-planificacion.json'), ...asset<Pick<Planning, 'piece_slots'>>('137-planificacion.json') };

/**
 * Lo que el código daba por defecto antes de #117: la cantidad y los horarios de squai (que usaba todo perfil
 * sin planificación guardada) y su taxonomía. Se guardan una sola vez para que nadie pierda lo que tenía.
 */
export const LEGACY_PLANNING = asset<{ pieces: number; slots: Slot[] }>('117-planificacion-squai.json');
export const SQUAI_TAXONOMY = asset<Taxonomy>('117-taxonomia-squai.json');
