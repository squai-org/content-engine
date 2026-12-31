/** Guardar en la Biblioteca del perfil un recurso visual que la persona adjuntó en el chat. */
import { attachmentFile, attachmentForm } from './attachments.ts';
import { InputError, RESOURCE_KINDS, type ResourceKind } from './domain.ts';
import type { ActionKind } from './proposals.ts';
import { queueReading } from './resource-reading.ts';
import { validateResources } from './resources.ts';

/** Cómo se nombra cada tipo al confirmarlo. */
const KIND_NAME: Record<ResourceKind, string> = { fuente: 'fuente', logo: 'logo', imagen: 'imagen', svg: 'forma', icono: 'ícono', ilustracion: 'ilustración' };
const IMAGES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];

/** Lo que se sabe sin abrir el archivo. Su contenido se valida al guardarlo, como en cualquier subida. */
function problem(kind: ResourceKind, mime: string): string | null {
  if (kind === 'fuente') return mime === 'font/woff2' ? null : 'Una fuente se guarda en formato WOFF2.';
  if (kind === 'svg') return mime === 'image/svg+xml' ? null : 'Una forma se guarda en formato SVG.';
  return IMAGES.includes(mime) ? null : 'Ese tipo de recurso tiene que ser una imagen JPG, PNG, WebP o SVG.';
}

type Payload = { profile: string; attachment: string; kind: ResourceKind; description: string };

export const saveResource: ActionKind<Payload> = {
  prepare(ctx, profile, { adjunto, tipo, descripcion }) {
    const { attachment } = attachmentFile(ctx, profile, String(adjunto ?? ''));
    const kind = RESOURCE_KINDS.find((each) => each === tipo);
    if (!kind) throw new InputError(`Usa uno de estos tipos: ${RESOURCE_KINDS.join(', ')}.`);
    if (kind === 'logo') throw new InputError('El logo es parte de la marca: usa `proponer_logo`.');
    const invalid = problem(kind, attachment.mime);
    if (invalid) throw new InputError(invalid);
    const name = ctx.store.getProfile(profile)?.name ?? profile;
    const description = typeof descripcion === 'string' ? descripcion.trim() : '';
    return {
      payload: { profile, attachment: attachment.id, kind, description },
      target: attachment.id,
      summary: {
        title: `Guardar «${attachment.name}» en la Biblioteca`,
        detail: [
          `Perfil: ${name}`,
          `Tipo: ${KIND_NAME[kind]}`,
          ...(description ? [`Descripción: ${description}`] : []),
          'Queda disponible para sus piezas. No publica nada ni cambia la marca.',
        ].join('\n'),
        confirm: 'Guardar en la Biblioteca',
      },
    };
  },
  adds: true,
  attachments: ({ attachment }) => [attachment],
  standing(ctx, profile, _payload, { outcome, resource_id }) {
    const { resources } = ctx.workspace.profile(profile);
    if (resource_id) return resources.list().some(({ id }) => id === resource_id) ? 'vigente' : 'retirada';
    // Una confirmada antes de anotar su recurso solo dice cómo se llamaba.
    const saved = ({ name }: { name: string }) => !!outcome?.startsWith(`«${name}»`);
    if (resources.list().some(saved)) return 'vigente';
    return resources.retired().some(saved) ? 'retirada' : 'corregida';
  },
  async run(ctx, { profile, attachment, kind, description }) {
    const uploads = await validateResources(attachmentForm(ctx, profile, attachment, { kind, description }), ctx.config.chromiumPath);
    const [saved] = ctx.workspace.profile(profile).resources.save(uploads.map((upload) => ({ ...upload, origin: { type: 'subida' } })));
    queueReading(ctx);
    return { outcome: `«${saved.name}» ya está en la Biblioteca de ${ctx.store.getProfile(profile)?.name ?? profile}, como ${KIND_NAME[kind]}.`, resource_id: saved.id };
  },
};
