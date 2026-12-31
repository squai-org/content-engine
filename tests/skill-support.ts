/** El recorrido de una skill instalada: se envía un paquete, se confirma en su tarjeta y se mira qué recibe el encargo siguiente. */
import assert from 'node:assert/strict';
import type { ExecutorInput } from '../src/server/agents.ts';
import { type Call, scene } from './chat-support.ts';
import { skillFile, zip } from './skill-zip.ts';
import { offeredSkill } from './support.ts';

export const NAME = 'guion-corto';
export const LINK = 'https://github.com/acme/skills/tree/main/skills/guion';
/** Un paquete de la skill: su texto y sus archivos de apoyo. */
export const packed = (body?: string, references: Record<string, string> = { 'referencias/ejemplos.md': 'EJEMPLO-UNO' }) =>
  zip({ [`${NAME}/SKILL.md`]: skillFile(NAME, '', body), ...Object.fromEntries(Object.entries(references).map(([path, text]) => [`${NAME}/${path}`, text])) });
export const install = (adjunto = '', enlace = '', actualizar = ''): Call => ['proponer_instalar_skill', { adjunto, enlace, actualizar }];
export const state = (accion: string, version = 0, skill = NAME): Call => ['proponer_estado_de_skill', { skill, accion, version }];

export async function skills() {
  const base = await scene();
  const downloads: string[] = [];
  base.ctx.downloadFile = async (url) => {
    downloads.push(url);
    return zip({ 'skills-main/README.md': 'Repo.', 'skills-main/skills/guion/SKILL.md': skillFile() });
  };
  const attach = async (name: string, bytes: Buffer | string) => {
    const id = crypto.randomUUID();
    const sent = await base.call('PUT', `/profiles/squai/attachments/${id}?name=${encodeURIComponent(name)}`, undefined, Buffer.from(bytes));
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    return { id, use: 'referencia' };
  };
  const propose = async (name = 'guion.zip', bytes: Buffer | string = packed()) => {
    const file = await attach(name, bytes);
    return base.say('Instala esta skill', install(file.id), [file]);
  };
  /** Instala o actualiza la skill con ese paquete y lo confirma, para todos los perfiles si `everyone`. */
  const agreeSkill = async (bytes: Buffer, everyone = false) => {
    const path = await propose('guion.zip', bytes);
    const [card] = await base.cards(path);
    assert.ok(card, base.results.at(-1));
    await base.call('POST', `/profiles/squai/proposals/${card.id}/confirm`, everyone && card.summary.choices ? { choice: '*' } : undefined);
    const [decided] = await base.cards(path);
    assert.equal(decided.status, 'confirmada', JSON.stringify(decided));
    return decided;
  };
  /** Lo que recibe lo que se encargue desde ahora para una pieza nueva de ese perfil. */
  const nextInputs = async (profile: string): Promise<ExecutorInput[]> => {
    const from = base.inputs.length;
    await base.piece(`Pieza de ${profile} ${from}`, profile);
    return base.inputs.slice(from);
  };
  const nextJob = async (profile: string) => (await nextInputs(profile)).map(({ prompt }) => prompt).join('\n');
  /** El texto de la skill que abre el encargo siguiente de ese perfil; null si no la recibe. */
  const received = async (profile: string) => {
    const [input] = await nextInputs(profile);
    const name = /<skill nombre="(guion-corto[\w-]*)">/.exec(input.prompt)?.[1];
    return name ? offeredSkill(input, name) : null;
  };
  const installed = (profile: string | null) => base.ctx.workspace.files(profile).read('skills', NAME);
  return { ...base, downloads, attach, propose, agreeSkill, nextInputs, nextJob, received, installed };
}
