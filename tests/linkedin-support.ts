import assert from 'node:assert/strict';
import * as credentials from '../src/server/credentials.ts';
import type { Context } from '../src/server/context.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';

/** Lo que autoriza la persona en LinkedIn: su perfil, o las páginas que administra. */
export type Consent = { person?: [sub: string, name: string]; pages?: [id: string, name: string][]; scope?: string };

export const PERSON_SCOPE = 'openid,profile,w_member_social,r_member_postAnalytics';
export const PAGE_SCOPE = 'r_basicprofile rw_organization_admin w_organization_social r_organization_social';

/**
 * LinkedIn falso con la forma de sus APIs: cada código entrega lo que autorizó la persona y sirve una vez. Deja en el
 * contexto el cliente real hablando con él y las dos apps ya cargadas en Ajustes.
 */
export function fakeLinkedIn(ctx: Context, consents: Record<string, Consent>) {
  const spent = new Set<string>();
  for (const app of ['linkedin', 'linkedin-empresa']) credentials.save(ctx.store, app, { clientId: `${app}-id`, clientSecret: `${app}-secreto` });
  ctx.networks.linkedin = shareOnLinkedIn({
    ...ctx,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/accessToken')) {
        const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
        const consent = consents[code];
        if (!consent || spent.has(code)) return Response.json({ error_description: 'El código ya se usó.' }, { status: 400 });
        spent.add(code);
        return Response.json({ access_token: `token-secreto-${code}`, expires_in: 5184000, scope: consent.scope ?? (consent.pages ? PAGE_SCOPE : PERSON_SCOPE) });
      }
      const consent = consents[new Headers(init?.headers).get('authorization')?.replace('Bearer token-secreto-', '') ?? ''];
      if (url.pathname === '/v2/userinfo') return Response.json({ sub: consent.person?.[0], name: consent.person?.[1] });
      if (url.pathname === '/v2/me') return Response.json({ id: 'admin42' });
      if (url.pathname === '/rest/organizationAcls') {
        return Response.json({ elements: (consent.pages ?? []).map(([id]) => ({ role: 'ADMINISTRATOR', state: 'APPROVED', organization: `urn:li:organization:${id}` })) });
      }
      const page = consent.pages?.find(([id]) => url.pathname === `/rest/organizations/${id}`);
      if (page) return Response.json({ localizedName: page[1] });
      return assert.fail(`Llamada no esperada a LinkedIn: ${url.pathname}`);
    }) as typeof fetch,
  });
}
