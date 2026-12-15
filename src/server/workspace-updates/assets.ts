import { readFileSync } from 'node:fs';

/** Un archivo de texto de `assets/`, la carpeta de lo que traen las actualizaciones del workspace. */
export const assetText = (name: string): string => readFileSync(new URL(`./assets/${name}`, import.meta.url), 'utf8');

/** Un JSON de `assets/`. */
export const assetJson = <T>(name: string): T => JSON.parse(assetText(name)) as T;
