import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/server/app.ts';
import type { MediaInsight, Network } from '../src/server/domain.ts';
import { shareOnLinkedIn } from '../src/server/linkedin.ts';
import { insights, login, proposal, setup } from './support.ts';

const OLD = 'https://instagram.com/p/anterior';
const ZERO = 'https://instagram.com/p/cero';
const MISSING = 'https://instagram.com/p/pendiente';
const PAGE = 'https://www.linkedin.com/feed/update/urn:li:share:42/';
const RETIRED = 'https://www.linkedin.com/feed/update/urn:li:share:43/';
const OTHER = 'https://instagram.com/p/otro-perfil';
const PUBLISHED = '2026-11-26T04:00:00.000Z'; // 25 de noviembre en Bogotá.
const FETCHED = '2026-11-30T12:00:00.000Z';

function metric(permalink: string, counts: Partial<MediaInsight> = {}): MediaInsight {
  return {
    permalink, id: permalink, caption: '', thumbnail: '', timestamp: PUBLISHED, type: 'IMAGE',
    likes: 0, comments: 0, reach: 0, saved: null, shares: 0, views: null, ...counts,
  };
}

test('resultados por cuenta conservan el historial y distinguen cero, sin datos e inaccesible', async () => {
  const { ctx, clock } = setup(async () => proposal, { TIMEZONE: 'America/Bogota' });
  const app = createApp(ctx);
  const headers = { cookie: await login(app) };
  const results = (query = '', profile = 'squai') => app.request(`/api/profiles/${profile}/results?${query}`, { headers });
  const connect = (profile: string, network: Network, accountId: string) =>
    ctx.store.saveChannel(profile, network, { accountId, username: accountId, token: 'falso', expiresAt: null, avatar: '' });
  const publish = (profile: string, network: Network, title: string, permalink: string) => {
    const item = ctx.store.createItem({ profile_id: profile, title, format: 'post' }, [{ profile_id: profile, network }]);
    ctx.store.updatePublication(item.id, profile, network, { permalink, status: 'publicada' });
    return item;
  };

  clock.set(PUBLISHED);
  ctx.store.createProfile({ id: 'otra', name: 'Otra', type: 'empresa' });
  connect('squai', 'instagram', 'primera');
  const old = publish('squai', 'instagram', 'Clasificada', OLD);
  ctx.store.updateItem(old.id, { pillar: 'Pilar anterior', hook: 'Gancho anterior', situation: 'Situación anterior', cta: 'CTA anterior', conversions: 0 });
  let enter: () => void = () => {};
  const loading = new Promise<void>(resolve => { enter = resolve; });
  let release: () => void = () => {};
  const released = new Promise<void>(resolve => { release = resolve; });
  ctx.networks.instagram.insights = async ({ accountId }) => {
    if (accountId === 'primera') {
      enter();
      await released;
    }
    return {
      ...insights, fetchedAt: clock.current.getTime(),
      media: accountId === 'primera' ? [metric(OLD, { reach: 80 })]
        : [metric(ZERO), metric(OLD, { reach: 900 }), metric(OTHER, { reach: 500 })],
    };
  };
  connect('otra', 'instagram', 'segunda');
  const other = publish('otra', 'instagram', 'Ajena', OTHER);
  connect('squai', 'linkedin', 'urn:li:organization:42');
  const page = publish('squai', 'linkedin', 'Página', PAGE);
  publish('squai', 'linkedin', 'Publicación retirada', RETIRED);
  ctx.networks.linkedin = shareOnLinkedIn({
    ...ctx,
    fetch: async (input) => {
      const params = new URL(String(input)).searchParams;
      assert.equal(params.get('organizationalEntity'), 'urn:li:organization:42');
      if (params.get('shares') === 'List(urn:li:share:43)') return new Response(null, { status: 404 });
      assert.equal(params.get('shares'), 'List(urn:li:share:42)');
      return Response.json({ elements: [{ totalShareStatistics: {
        uniqueImpressionsCount: 70, impressionCount: 120, likeCount: 0, shareCount: 3,
      } }] });
    },
  });
  clock.set(FETCHED);

  const initial = results('network=instagram&account=primera');
  // La reconexión puede terminar mientras la red aún responde por la cuenta anterior.
  const first = await Promise.race([initial, loading]);
  if (first) assert.equal(first.status, 200, 'Abrir resultados de la primera cuenta');
  clock.set(PUBLISHED);
  connect('squai', 'instagram', 'segunda');
  const zero = publish('squai', 'instagram', 'Cero', ZERO);
  const missing = publish('squai', 'instagram', 'Sin datos', MISSING);
  ctx.store.updateItem(missing.id, { cta_word: 'SIN-CONVERSIONES' });
  clock.set(FETCHED);
  release();
  const firstResult = await initial;
  assert.equal(firstResult.status, 200);
  assert.equal((await firstResult.json()).sources[0].summary.metrics.reach.total, 80);

  const response = await results('from=2026-11-25&to=2026-11-25');
  assert.equal(response.status, 200, 'Consultar el día local de publicación');
  const { sources } = await response.json();
  const current = sources.find((source: { account: string }) => source.account === 'segunda');
  assert.deepEqual(current.summary.publications, { available: 1, missing: 1, inaccessible: 0 });
  assert.deepEqual(current.summary.metrics.reach, { total: 0, measured: 1 });
  assert.deepEqual(current.summary.metrics.saved, { total: null, measured: 0 });
  assert.deepEqual(current.summary.metrics.conversions, { total: null, measured: 0 });
  const zeroResult = current.publications.find((publication: { item: string }) => publication.item === zero.id);
  assert.equal(zeroResult.status, 'available');
  assert.equal(zeroResult.publishedAt, PUBLISHED);
  assert.equal(zeroResult.measuredAt, FETCHED);
  assert.equal(zeroResult.permalink, ZERO);
  assert.equal(zeroResult.classification.hook, null);
  assert.equal(current.publications.find((publication: { item: string }) => publication.item === missing.id).status, 'missing');

  const prior = sources.find((source: { account: string }) => source.account === 'primera');
  assert.equal(prior.publications[0].status, 'inaccessible');
  assert.equal(prior.publications[0].permalink, OLD);
  assert.equal(prior.publications[0].item, old.id);
  assert.equal(prior.summary.metrics.reach.total, null);
  assert.equal(prior.publications[0].conversions, 0);
  assert.equal(prior.publications[0].conversionSource, 'manual');
  assert.deepEqual(prior.publications[0].classification, {
    pillar: 'Pilar anterior', hook: 'Gancho anterior', situation: 'Situación anterior', cta: 'CTA anterior', format: 'post',
  });
  assert.equal(prior.groups.pillar[0].value, 'Pilar anterior');

  const linkedin = sources.find((source: { network: string }) => source.network === 'linkedin');
  assert.equal(linkedin.account, 'urn:li:organization:42');
  assert.deepEqual(linkedin.summary.metrics.views, { total: 120, measured: 1 });
  assert.deepEqual(linkedin.summary.metrics.shares, { total: 3, measured: 1 });
  assert.deepEqual(linkedin.summary.metrics.likes, { total: 0, measured: 1 });
  assert.deepEqual(linkedin.summary.metrics.comments, { total: null, measured: 0 });
  assert.equal(linkedin.publications.find((publication: { permalink: string }) => publication.permalink === RETIRED).status, 'inaccessible');
  assert.deepEqual((await (await results(`network=linkedin&account=urn:li:organization:42&item=${page.id}`)).json())
    .sources[0].publications.map((publication: { item: string }) => publication.item), [page.id]);
  assert.deepEqual((await (await results('from=2026-11-26&to=2026-11-26')).json()).sources, []);
  const otherProfile = await (await results('network=instagram&account=segunda', 'otra')).json();
  assert.deepEqual(otherProfile.sources[0].publications.map((publication: { item: string }) => publication.item), [other.id]);
  assert.equal(otherProfile.sources[0].summary.metrics.reach.total, 500);
  assert.equal((await results(`item=${other.id}`)).status, 404);
  assert.equal((await results('from=2026-02-30')).status, 400);
});
