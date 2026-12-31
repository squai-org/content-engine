import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

/** Cada prueba conserva su propia carpeta, incluso al compartir la compilación del runner. */
export async function buildWeb(webDir: string) {
  if (process.env.CE_TEST_WEB_DIR) {
    cpSync(process.env.CE_TEST_WEB_DIR, webDir, { recursive: true });
    return;
  }
  const { build } = await import('vite');
  await build({ configFile: resolve('vite.config.ts'), logLevel: 'error', build: { outDir: webDir, emptyOutDir: true } });
}
