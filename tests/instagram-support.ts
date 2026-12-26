import assert from 'node:assert/strict';

/** La app de Meta de una instancia de prueba. */
export const META = { IG_APP_ID: 'app1', IG_APP_SECRET: 'sec1', IG_CONFIG_ID: 'cfg1', IG_GRAPH_URL: 'https://graph.test' };
export const PERMISSIONS = ['instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'instagram_manage_comments'];
/** Lo que acepta la persona en Instagram. */
export type Grant = { accounts: [id: string, username: string][]; scopes?: string[]; expires?: number };

/** Meta falsa con la forma de su Graph API: cada código entrega las cuentas y los permisos que aceptó la persona, y sirve una vez. */
export function fakeMeta(grants: Record<string, Grant>) {
  const spent = new Set<string>();
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const token = url.searchParams.get('input_token') ?? url.searchParams.get('access_token') ?? '';
    if (url.pathname.endsWith('/oauth/access_token')) {
      const code = url.searchParams.get('code') ?? '';
      if (!grants[code] || spent.has(code)) {
        return Response.json({ error: { message: 'This authorization code has been used.', type: 'OAuthException', code: 100 } }, { status: 400 });
      }
      spent.add(code);
      return Response.json({ access_token: `token-secreto-${code}` });
    }
    const grant = grants[token.replace('token-secreto-', '')];
    if (url.pathname.endsWith('/debug_token')) {
      return Response.json({ data: { is_valid: true, expires_at: grant?.expires ?? 0, scopes: grant?.scopes ?? PERMISSIONS } });
    }
    if (url.pathname.endsWith('/me/assigned_instagram_accounts')) {
      return Response.json({ data: grant.accounts.map(([id, username]) => ({ id, username, profile_picture_url: `https://cdn.test/${username}.jpg` })) });
    }
    assert.fail(`Llamada no esperada a Meta: ${url.pathname}`);
  }) as typeof fetch;
}
