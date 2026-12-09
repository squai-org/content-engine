import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACCESSORIES, BEARDS, BRAND_CHARACTERS, characterCatalog, FACES, findHead, HEADS, POSES, TOOL_LOGOS } from '../src/server/characters.ts';

const root = join(import.meta.dirname, '..');
const assets = join(root, 'assets');

test('cada parte del catálogo de personajes y cada logo tiene su SVG en los recursos', () => {
  for (const part of [...FACES, ...POSES, ...ACCESSORIES, ...HEADS, ...BEARDS]) {
    assert.ok(existsSync(join(assets, 'open-peeps', part.file)), part.file);
  }
  for (const logo of TOOL_LOGOS) assert.ok(existsSync(join(assets, 'logos', logo.file)), logo.file);
  const ids = [...FACES, ...POSES, ...ACCESSORIES].map((part) => part.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('la licencia CC0 y el commit de origen quedan registrados junto a los recursos', () => {
  const license = readFileSync(join(assets, 'open-peeps', 'LICENSE.md'), 'utf8');
  assert.match(license, /CC0 1\.0/);
  assert.match(license, /JensHor\/open_peeps/);
  assert.match(license, /816c04b7d09ac23a76c9260c7a8c818057696b9a/);
  const logos = readFileSync(join(assets, 'logos', 'SOURCE.md'), 'utf8');
  assert.match(logos, /squai-org\/landing/);
  assert.match(logos, /[0-9a-f]{40}/);
  assert.match(logos, /referencia nominal/);
});

test('el catálogo trae dos o tres personajes de marca y el glosario define Personaje', () => {
  assert.ok(BRAND_CHARACTERS.length >= 2 && BRAND_CHARACTERS.length <= 3);
  for (const brand of BRAND_CHARACTERS) assert.ok(findHead(brand.head), brand.head);
  const catalog = characterCatalog();
  for (const brand of BRAND_CHARACTERS) assert.ok(catalog.includes(`\`${brand.id}\` (${brand.name})`), brand.id);
  for (const part of [...FACES, ...POSES, ...ACCESSORIES, ...TOOL_LOGOS]) assert.ok(catalog.includes(`\`${part.id}\`: ${part.description}`), part.id);
  const glossary = readFileSync(join(root, 'GLOSSARY.md'), 'utf8');
  assert.match(glossary, /\*\*Personaje\*\*:\r?\n.*Open Peeps.*personajes de marca/);
});
