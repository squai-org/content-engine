import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlace, placeHref, settled } from '../src/web/place.ts';

test('la URL dice la vista, el perfil y el hilo, bajo la ruta pública', () => {
  const place = { view: 'perfiles', profile: 'squai', thread: 'h-12' } as const;
  assert.equal(placeHref(place, '/v2/'), '/v2/?vista=perfiles&perfil=squai&hilo=h-12');
  assert.deepEqual(parsePlace('?vista=perfiles&perfil=squai&hilo=h-12'), place);
  assert.equal(placeHref({ view: 'servidor' }, '/'), '/?vista=servidor');
  // Un enlace a la vista Cola, que ya no existe, lleva a donde están sus ejecuciones.
  assert.deepEqual(parsePlace('?vista=cola'), { view: 'servidor', profile: undefined, thread: undefined });
  // Revisión tampoco existe: lo que listaba se ve en Producción.
  assert.deepEqual(parsePlace('?vista=revision&perfil=squai'), { view: 'principal', profile: 'squai', thread: undefined, work: 'lista' });
  assert.deepEqual(parsePlace('?vista=revision&perfil=squai&pieza=p-1'), { view: 'principal', profile: 'squai', thread: undefined, piece: 'p-1', work: 'lista' });
});

test('sin vista o con una que no existe se abre Estudio', () => {
  assert.equal(parsePlace('').view, 'principal');
  assert.equal(parsePlace('?vista=nada').view, 'principal');
  assert.equal(parsePlace('?vista=toString').view, 'principal');
});

test('un perfil o un hilo que no son un id se descartan: acaban en rutas de la API', () => {
  const place = parsePlace('?vista=biblioteca&perfil=../items&hilo=a/b');
  assert.equal(place.profile, undefined);
  assert.equal(place.thread, undefined);
});

test('la vuelta de conectar una cuenta abre el perfil que la conectó', () => {
  assert.deepEqual(parsePlace('?conexion=ok&profile=ana-ruiz'), { view: 'perfiles', profile: 'ana-ruiz', thread: undefined });
  assert.equal(parsePlace('?conexion=error&motivo=x').profile, 'squai');
});

test('la conversación fija del perfil siempre se ve en Principal', () => {
  const place = { view: 'principal', profile: 'squai', thread: undefined, message: 12 } as const;
  assert.deepEqual(parsePlace('?vista=chat&perfil=squai&hilo=principal-squai&mensaje=12'), place);
  assert.equal(placeHref(settled({ view: 'chat', profile: 'squai', thread: 'principal-squai', work: 'lista' }), '/'), '/?vista=principal&perfil=squai&trabajo=lista');
  // La de otro perfil no lo es: se pide como un hilo y no se encuentra.
  assert.equal(parsePlace('?vista=chat&perfil=lago&hilo=principal-squai').view, 'chat');
});

test('el trabajo que se mira junto al chat queda en la URL', () => {
  const place = { view: 'chat', profile: 'squai', thread: 'h-12', work: 'pieza-7f3a' } as const;
  assert.equal(placeHref(place, '/'), '/?vista=chat&perfil=squai&hilo=h-12&trabajo=pieza-7f3a');
  assert.deepEqual(parsePlace('?vista=chat&perfil=squai&hilo=h-12&trabajo=pieza-7f3a'), place);
  assert.equal(parsePlace('?vista=chat&trabajo=../jobs').work, undefined);
});
