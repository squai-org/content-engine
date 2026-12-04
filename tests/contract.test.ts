import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const root = join(import.meta.dirname, '..');

test('el contrato que comparte la web no importa nada', () => {
  const source = readFileSync(join(root, 'src/server/domain.ts'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\s/m);
});

test('la web solo importa del servidor el contrato', () => {
  const web = join(root, 'src/web');
  const files = readdirSync(web, { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file));
  assert.ok(files.length > 5);
  for (const file of files) {
    const source = readFileSync(join(web, file), 'utf8');
    for (const [, path] of source.matchAll(/from '((?:\.\.\/)+server\/[^']+)'/g)) {
      assert.match(path, /^(\.\.\/)+server\/domain\.ts$/, `${file} importa ${path}`);
    }
  }
});
