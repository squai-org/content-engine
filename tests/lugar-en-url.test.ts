import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePlace, placeHref, sameUnder, settled } from '../src/web/place.ts';

test('la URL dice la vista, el perfil y el hilo, bajo la ruta pública', () => {
  const place = { view: 'chat', profile: 'squai', thread: 'h-12' } as const;
  assert.equal(placeHref(place, '/v2/'), '/v2/?vista=chat&perfil=squai&hilo=h-12');
  assert.deepEqual(parsePlace('?vista=chat&perfil=squai&hilo=h-12'), place);
  assert.equal(placeHref({ view: 'calendario' }, '/'), '/?vista=calendario');
  assert.equal(placeHref({ view: 'biblioteca', profile: 'squai', section: 'marca' }, '/'), '/?vista=biblioteca&perfil=squai&seccion=marca');
  assert.deepEqual(parsePlace('?vista=biblioteca&perfil=squai&seccion=marca'), { view: 'biblioteca', profile: 'squai', thread: undefined, section: 'marca' });
  assert.equal(parsePlace('?vista=biblioteca&seccion=nada').section, undefined);
  // Un enlace a una vista que ya no existe lleva a donde quedó lo suyo: los aprendizajes, a la memoria del perfil.
  assert.deepEqual(parsePlace('?vista=aprendizajes&perfil=squai'), { view: 'biblioteca', profile: 'squai', thread: undefined, section: 'memoria' });
});

test('el subagente que se mira queda en la URL, solo dentro de su trabajo', () => {
  const place = { view: 'chat', profile: 'squai', thread: 'h-12', work: 'pieza-a1', helper: 'toolu_01A-b' } as const;
  assert.equal(placeHref(place, '/'), '/?vista=chat&perfil=squai&hilo=h-12&trabajo=pieza-a1&subagente=toolu_01A-b');
  assert.deepEqual(parsePlace('?vista=chat&perfil=squai&hilo=h-12&trabajo=pieza-a1&subagente=toolu_01A-b'), place);
  assert.equal(parsePlace('?vista=chat&subagente=toolu_01A').helper, undefined);
  assert.equal(parsePlace('?vista=chat&trabajo=pieza-a1&subagente=../x').helper, undefined);
  assert.equal(settled({ ...place, work: undefined }).helper, undefined);
});

test('la ventana de Ajustes queda en la URL, encima de la vista en la que se abrió', () => {
  const place = { view: 'calendario', profile: undefined, thread: undefined, settings: 'perfiles', settingsProfile: 'ana-ruiz' } as const;
  assert.equal(placeHref(place, '/'), '/?vista=calendario&ajustes=perfiles&ajustes-perfil=ana-ruiz');
  assert.deepEqual(parsePlace('?vista=calendario&ajustes=perfiles&ajustes-perfil=ana-ruiz'), place);
  assert.equal(parsePlace('?vista=calendario&ajustes=inicio').settings, 'inicio');
  assert.equal(parsePlace('?vista=calendario&ajustes=nada').settings, undefined);
  assert.equal(parsePlace('?vista=calendario&ajustes=perfiles&ajustes-perfil=../items').settingsProfile, undefined);
  // Un perfil solo cuenta en su sección.
  assert.equal(parsePlace('?vista=calendario&ajustes=servidor&ajustes-perfil=squai').settingsProfile, undefined);
});

test('abrir o cerrar Ajustes no cambia lo que hay debajo', () => {
  const piece = parsePlace('?vista=principal&perfil=squai&pieza=abc');
  assert.equal(sameUnder(piece, { ...piece, settings: 'perfiles', settingsProfile: 'squai' }), true);
  assert.equal(sameUnder(piece, { ...piece, piece: undefined }), false);
});

test('un enlace a una vista que pasó a Ajustes abre su sección', () => {
  const opened = (search: string) => {
    const { view, settings, settingsProfile } = parsePlace(search);
    return [view, settings, settingsProfile];
  };
  assert.deepEqual(opened('?vista=perfiles'), ['principal', 'perfiles', undefined]);
  assert.deepEqual(opened('?vista=perfiles&perfil=ana-ruiz'), ['principal', 'perfiles', 'ana-ruiz']);
  assert.deepEqual(opened('?vista=automatizacion'), ['principal', 'automatizacion', undefined]);
  assert.deepEqual(opened('?vista=ajustes'), ['principal', 'credenciales', undefined]);
  assert.deepEqual(opened('?vista=servidor&perfil=squai'), ['principal', 'servidor', undefined]);
  assert.deepEqual(opened('?vista=cola'), ['principal', 'servidor', undefined]);
  // El perfil del enlace es el que se ajusta, no el que queda activo detrás.
  assert.equal(parsePlace('?vista=perfiles&perfil=ana-ruiz').profile, undefined);
});

test('un enlace a Revisión, que ya no existe, abre Producción', () => {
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
  assert.deepEqual(parsePlace('?conexion=ok&profile=ana-ruiz'), { view: 'principal', profile: undefined, thread: undefined, settings: 'perfiles', settingsProfile: 'ana-ruiz' });
  assert.equal(parsePlace('?conexion=error&motivo=x').settingsProfile, 'squai');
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
