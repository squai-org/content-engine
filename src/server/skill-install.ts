/**
 * Instalar una skill desde el chat: la persona envía un archivo o un enlace, ve qué trae y de dónde viene, elige para quién
 * queda y confirma. Nada del paquete se ejecuta (ADR-0035). Lo que se hace después con ella está en `skill-changes.ts`.
 */
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { attachmentFile } from './attachments.ts';
import type { Context } from './context.ts';
import { InputError, type Message, type SkillPackage } from './domain.ts';
import * as lifecycle from './lifecycle.ts';
import { sentLink } from './links.ts';
import type { ActionKind } from './proposals.ts';
import { readSkillPackage, skillLink } from './skill-packages.ts';
import { frontmatterText } from './workspace.ts';

type Payload = SkillPackage & { profile: string; origin: string };
/** La opción de «Disponible para» que no es un perfil: ningún id de perfil lleva este signo. */
const GENERAL = '*';

type Source = { profile: string; conversation_id: string; attachment: unknown; link: unknown; signal?: AbortSignal };
/** Un paquete ya comprobado y de dónde salió. */
export type Received = { paquete: SkillPackage; origen: string };

/** Baja la skill de un enlace que envió la persona, en este hilo o cuando la instaló. */
export async function downloadSkill(ctx: Context, address: string, signal?: AbortSignal): Promise<Received> {
  const { url, repository } = skillLink(address);
  return { paquete: readSkillPackage(await ctx.downloadFile(url, signal), repository), origen: address };
}

/** Baja o abre lo que la persona envió y lo comprueba. Solo un adjunto de este hilo o un enlace que ella envió en él. */
export async function readSentSkill(ctx: Context, { profile, conversation_id, attachment, link, signal }: Source): Promise<Received> {
  const id = typeof attachment === 'string' ? attachment.trim() : '';
  let asked = typeof link === 'string' ? link.trim() : '';
  if (!id === !asked) throw new InputError('Indica el adjunto o el enlace de la skill, uno de los dos.');
  const messages: Message[] = ctx.store.conversations.messages(conversation_id);
  if (id) {
    if (!ctx.store.conversations.hasAttachment(conversation_id, id)) throw new InputError('Ese archivo no se envió en este hilo.');
    const sent = ctx.store.attachments.get(id);
    if (sent?.profile_id === profile && sent.kind === 'enlace') asked = sent.name;
    else {
      const { folder, file, attachment: found } = attachmentFile(ctx, profile, id);
      if (!['.md', '.zip'].includes(extname(found.name).toLowerCase())) throw new InputError('Una skill llega como SKILL.md o como .zip.');
      return { paquete: readSkillPackage(readFileSync(join(folder, file))), origen: `archivo «${found.name}»` };
    }
  }
  return downloadSkill(ctx, sentLink(messages, asked), signal);
}

export const profileName = (ctx: Context, profile: string) => ctx.store.getProfile(profile)?.name ?? profile;

/**
 * Si el nombre ya lo usa una skill que se vería junto a la nueva: en un perfil, las suyas y las Generales; en lo General,
 * además, las de cualquier perfil, que la taparían.
 */
function taken(ctx: Context, profile: string | null, name: string): boolean {
  const views = profile ? [profile] : [null, ...ctx.store.listProfiles().map(({ id }) => id)];
  return views.some((view) => {
    const files = ctx.workspace.files(view);
    const skills = files.list('skills').filter((each) => !each.endsWith('.svg'));
    return skills.includes(name) || skills.some((each) => frontmatterText(files.read('skills', each) ?? '', 'name') === name);
  });
}

export function requireFree(ctx: Context, profile: string | null, name: string): void {
  if (!taken(ctx, profile, name)) return;
  const where = profile ? `en ${profileName(ctx, profile)}` : 'en algún perfil o en lo General';
  throw new InputError(`Ya hay una skill «${name}» ${where}. No puede haber dos con el mismo nombre.`, 409);
}

export const installSkill: ActionKind<Payload> = {
  prepare(ctx, profile, { paquete, origen }) {
    // El paquete lo arma `readSentSkill`: el agente solo dice cuál adjunto o enlace es.
    const found = paquete as SkillPackage;
    requireFree(ctx, profile, found.name);
    const count = found.files.length === 1 ? '1 archivo' : `${found.files.length} archivos`;
    return {
      payload: { ...found, profile, origin: String(origen) },
      target: `skill:${found.name}`,
      summary: {
        title: `Instalar la skill «${found.name}»`,
        detail: [
          `Qué hace: ${found.description}`,
          `Origen: ${String(origen)}`,
          `Trae ${count}: ${found.files.map(({ path }) => path).join(', ')}`,
          'Los agentes de contenido verán su nombre y su descripción desde el siguiente encargo y la abrirán cuando les sirva. Las piezas en curso y las aprobadas no cambian.',
          ...(found.files.length > 1 ? ['Quien escribe texto o planea lee el SKILL.md, pero no sus otros archivos.'] : []),
          'No trae código ni pide permisos.',
        ].join('\n'),
        short: found.description,
        confirm: 'Instalar',
        skill: { name: found.name },
        choices: {
          label: 'Disponible para',
          value: profile,
          options: [{ value: profile, label: profileName(ctx, profile) }, { value: GENERAL, label: 'Todos los perfiles' }],
        },
      },
    };
  },
  run(ctx, { profile, name, files, origin }, _id, choice) {
    const scope = choice === GENERAL ? null : profile;
    requireFree(ctx, scope, name);
    lifecycle.keepInputs(ctx, scope);
    const { number, revision } = attempt(ctx, `No se pudo escribir la skill «${name}», y no quedó instalada`, () => ctx.workspace.files(scope).changeSkill(name, 'instalada', files, origin));
    return `La skill «${name}» quedó instalada para ${scope ? profileName(ctx, scope) : 'todos los perfiles'}. Se usa desde el siguiente encargo.\nVersión en uso: ${number} (revisión ${revision})\nOrigen: ${origin}`;
  },
};

/** Hace un cambio que se deshace solo si falla. Como no llegó a hacerse nada, se puede confirmar otra vez. */
export function attempt<T>(ctx: Context, failure: string, change: () => T): T {
  try {
    return change();
  } catch (error) {
    if (error instanceof InputError) throw error;
    ctx.log.error('skill.fallo', `${failure}: ${(error as Error).message}`);
    throw new InputError(`${failure}. Confirma otra vez.`, 409);
  }
}
