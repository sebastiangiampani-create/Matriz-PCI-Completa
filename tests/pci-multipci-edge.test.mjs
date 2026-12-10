// Regresiones de la auditoría cruzada de 9c7a36a sobre el código REAL de la
// Edge Function pci-multipci (hallazgos 1, 2, 4, 5 y 8), ejecutado en Node con
// una base en memoria. No usa red ni Supabase de producción.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { crearArnes, token } from './edge-multipci-arnes.mjs';
import { clavePci, nombrePci, recortarTituloPci, recortarEspecialidadPci } from '../src/aplicacion-v2/clave-pci.mjs';

const ESCUELA = 1234;
const pciBase = (extra = {}) => ({ pci_id: randomUUID(), school_id: ESCUELA, model: 'comun', orientation_id: 'economia_administracion',
  shift_id: 'manana', title: '1A Economía', process_id: randomUUID(), legacy_sha256: 'a'.repeat(64), status: 'borrador', ...extra });
const editor = token({ role: 'editor', school_id: ESCUELA });
const conduccion = token({ role: 'school_admin', school_id: ESCUELA });
const documento = (p, marca = 'x') => ({ schema: 'v2-original-embedded-v1', model: p.model, schoolId: p.school_id, pciId: p.pci_id,
  orientationId: p.orientation_id, shiftId: p.shift_id, processId: p.process_id, legacySha256: p.legacy_sha256,
  v2: { active: 'mapa', selected: ['mapa'], maps: { mapa: { placements: {}, marca } } } });
const resguardar = (a, p, extra) => a.llamar({ action: 'save-school-pci-conflict-backup', token: editor, school_id: ESCUELA, pci_id: p.pci_id,
  expected_revision: 0, base_revision: 7, document: documento(p), ...extra });
const listar = (a, p, extra = {}) => a.llamar({ action: 'list-school-pci-conflict-backups', token: editor, school_id: ESCUELA, pci_id: p.pci_id, ...extra });
const esIndice = x => x.p_unit_id?.startsWith('resguardo-conflicto-v1/indice/');

test('1. respuesta perdida: el reintento con el mismo resguardo y revisión 0 es idempotente y queda indexado', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] }), id = randomUUID();
  const primero = await resguardar(a, p, { backup_id: id });
  assert.equal(primero.status, 200); assert.equal(primero.cuerpo.revision, 1); assert.equal(primero.cuerpo.indexado, true);
  // El cliente nunca recibió la respuesta anterior y repite exactamente el mismo pedido.
  const repetido = await resguardar(a, p, { backup_id: id });
  assert.equal(repetido.status, 200, JSON.stringify(repetido.cuerpo));
  assert.equal(repetido.cuerpo.repetido, true); assert.equal(repetido.cuerpo.revision, 1); assert.equal(repetido.cuerpo.indexado, true);
  const l = await listar(a, p);
  assert.equal(l.cuerpo.total, 1); assert.deepEqual(l.cuerpo.resguardos.map(x => x.backup_id), [id]);
});

test('1. índice caído: el resguardo queda guardado, se informa indexado=false y se repara después sin duplicar', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] }), id = randomUUID();
  a.fallas.guardar.push({ si: esIndice, veces: 6 });
  const r = await resguardar(a, p, { backup_id: id });
  assert.equal(r.status, 200); assert.equal(r.cuerpo.ok, true); assert.equal(r.cuerpo.indexado, false);
  assert.ok(a.leer(p, 'resguardo-conflicto-v1/' + id), 'el documento resguardado existe');
  assert.equal(r.cuerpo.localizable,true);
  assert.equal((await listar(a, p)).cuerpo.total, 1, 'visible aunque falle el índice auxiliar');
  // Reparación explícita idempotente (dos veces) → una sola referencia.
  for (let i = 0; i < 2; i++) {
    const rep = await a.llamar({ action: 'index-school-pci-conflict-backup', token: editor, school_id: ESCUELA, pci_id: p.pci_id, backup_id: id, base_revision: 7 });
    assert.equal(rep.status, 200); assert.equal(rep.cuerpo.indexado, true);
  }
  const l = await listar(a, p);
  assert.equal(l.cuerpo.total, 1); assert.equal(l.cuerpo.resguardos[0].backup_id, id);
});

test('1. índice caído y reintento del cliente: el reintento repara el índice', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] }), id = randomUUID();
  a.fallas.guardar.push({ si: esIndice, veces: 6 });
  assert.equal((await resguardar(a, p, { backup_id: id })).cuerpo.indexado, false);
  const reintento = await resguardar(a, p, { backup_id: id });
  assert.equal(reintento.status, 200); assert.equal(reintento.cuerpo.repetido, true); assert.equal(reintento.cuerpo.indexado, true);
  assert.equal((await listar(a, p)).cuerpo.total, 1);
});

test('1. mismo identificador con otro contenido: 409 con la revisión vigente, sin pisar y con índice reparado', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] }), id = randomUUID();
  a.fallas.guardar.push({ si: esIndice, veces: 6 });
  await resguardar(a, p, { backup_id: id });
  const otro = await resguardar(a, p, { backup_id: id, document: documento(p, 'distinto') });
  assert.equal(otro.status, 409); assert.equal(otro.cuerpo.code, 'stale_revision'); assert.equal(otro.cuerpo.current_revision, 1);
  assert.equal(a.leer(p, 'resguardo-conflicto-v1/' + id).document.v2.maps.mapa.marca, 'x', 'el original no se pisó');
  assert.equal((await listar(a, p)).cuerpo.total, 1);
});

test('2. índice segmentado: más de 1000 resguardos, ninguno se pierde y se recorren todos por páginas', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] });
  const viejos = Array.from({ length: 1000 }, (_, i) => ({ backup_id: randomUUID(), fecha: new Date(2026, 0, 1, 0, 0, i).toISOString() }));
  for(const v of viejos)a.sembrar(p,'resguardo-conflicto-v1/'+v.backup_id,documento(p));
  a.sembrar(p, 'resguardo-conflicto-v1/indice/1', { schema: 'pci-resguardo-conflicto-indice/2', pci_id: p.pci_id, segmento: 1, resguardos: viejos });
  const nuevo = randomUUID();
  const r = await resguardar(a, p, { backup_id: nuevo });
  assert.equal(r.cuerpo.indexado, true);
  assert.equal(a.leer(p, 'resguardo-conflicto-v1/indice/1').document.resguardos.length, 1000, 'el segmento lleno no se modifica');
  assert.deepEqual(a.leer(p, 'resguardo-conflicto-v1/indice/2').document.resguardos.map(x => x.backup_id), [nuevo]);
  const vistos = []; let cursor = 0, paginas = 0;
  while (cursor !== null) {
    const l = await listar(a, p, { cursor, limit: 100 });
    assert.equal(l.cuerpo.total, 1001);
    vistos.push(...l.cuerpo.resguardos.map(x => x.backup_id)); cursor = l.cuerpo.siguiente; paginas++;
  }
  assert.equal(paginas, 11); assert.equal(vistos.length, 1001); assert.equal(new Set(vistos).size, 1001);
  assert.equal(vistos[0], nuevo, 'el más reciente primero'); assert.equal(vistos.at(-1), viejos[0].backup_id, 'el más antiguo sigue accesible');
  // Límites del pedido: por defecto 20, máximo 100.
  assert.equal((await listar(a, p)).cuerpo.resguardos.length, 20);
  assert.equal((await listar(a, p, { limit: 5000 })).cuerpo.resguardos.length, 100);
});

test('4. el espacio de nombres de resguardos no se lee ni se escribe por la ruta genérica (contratos anteriores incluidos)', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] }), id = randomUUID();
  await resguardar(a, p, { backup_id: id });
  const docAnterior = { school_id: ESCUELA, pci_id: p.pci_id, orientation_id: p.orientation_id, original_sha256: p.legacy_sha256 };
  for (const unit_id of ['resguardo-conflicto-v1/' + id, 'resguardo-conflicto-v1/indice/1', 'RESGUARDO-CONFLICTO-v1/' + id, 'resguardo-conflicto-v2/x']) {
    const lectura = await a.llamar({ action: 'get-school-pci-unit', token: editor, school_id: ESCUELA, pci_id: p.pci_id,
      component: 'oferta', unit_kind: 'map', base_version: 'oferta-pci-orientacion-v1', unit_id });
    assert.equal(lectura.status, 400, unit_id);
    const escritura = await a.llamar({ action: 'save-school-pci-unit', token: editor, school_id: ESCUELA, pci_id: p.pci_id,
      component: 'oferta', unit_kind: 'map', base_version: 'oferta-pci-orientacion-v1', unit_id, expected_revision: 1, document: docAnterior });
    assert.equal(escritura.status, 400, unit_id);
  }
  assert.equal(a.leer(p, 'resguardo-conflicto-v1/' + id).revision, 1, 'el resguardo quedó intacto');
  // La ruta genérica sigue funcionando para unidades comunes del contrato anterior.
  const comun = await a.llamar({ action: 'save-school-pci-unit', token: editor, school_id: ESCUELA, pci_id: p.pci_id,
    component: 'oferta', unit_kind: 'map', base_version: 'oferta-pci-orientacion-v1', unit_id: 'mapa-1', expected_revision: 0, document: docAnterior });
  assert.equal(comun.status, 200, JSON.stringify(comun.cuerpo));
});

// La página nueva siempre declara protocolo_alta: 2 (datos-escuela.mjs); la anterior no lo envía.
const crearViejo = (a, extra) => a.llamar({ action: 'create-school-pci', token: conduccion, school_id: ESCUELA, model: 'comun',
  orientation_id: 'economia_administracion', shift_id: 'manana', title: '1B Economía', ...extra });
const crear = (a, extra) => crearViejo(a, { protocolo_alta: 2, ...extra });

test('8. otra división del mismo turno exige confirmación en el servidor aunque el cliente tenga la lista desactualizada', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] });
  // Cliente con lista vieja (vacía): no manda confirmar_division.
  const sin = await crear(a, {});
  assert.equal(sin.status, 409); assert.equal(sin.cuerpo.code, 'PCI_DIVISION_REQUIERE_CONFIRMACION');
  assert.deepEqual(sin.cuerpo.existentes, [{ pci_id: p.pci_id, title: '1A Economía' }]);
  assert.equal(a.filas.length, 1, 'no se creó nada');
  const falso = await crear(a, { confirmar_division: 'true' });
  assert.equal(falso.status, 409, 'solo true booleano confirma');
  const con = await crear(a, { confirmar_division: true });
  assert.equal(con.status, 201); assert.equal(a.filas.length, 2);
});

test('8 y 5. mismo nombre escrito distinto es duplicado aun confirmando; otro turno u orientación no piden confirmación', async () => {
  const p = pciBase(), archivado = pciBase({ title: '2A Economía', status: 'archivado' }), a = await crearArnes({ pcis: [p, archivado] });
  for (const title of ['  1a   ECONOMÍA ', '1A Economía', '1A\u0085economía', '1A\u001cEconomía']) {
    const r = await crear(a, { title, confirmar_division: true });
    assert.equal(r.status, 409, JSON.stringify(title)); assert.equal(r.cuerpo.code, 'PCI_DUPLICADO'); assert.equal(r.cuerpo.pci_id, p.pci_id);
  }
  assert.equal((await crear(a, { shift_id: 'tarde', title: '1A Economía' })).status, 201);
  assert.equal((await crear(a, { orientation_id: 'ciencias_naturales', title: '1A Economía' })).status, 201);
  // Recrear un PCI archivado con el mismo nombre requiere confirmar la división (existe 1A vigente) y luego se admite.
  assert.equal((await crear(a, { title: '2A Economía', confirmar_division: true })).status, 201);
});

test('5. alta simultánea: el índice único (23505) se informa como PCI_DUPLICADO', async () => {
  const p = pciBase();
  let primero = true;
  const a = await crearArnes({ pcis: [p], antesDeCrear: filas => { if (primero) { primero = false; filas.push(pciBase({ title: '1B economía' })); } } });
  const r = await crear(a, { confirmar_division: true });
  assert.equal(r.status, 409, JSON.stringify(r.cuerpo)); assert.equal(r.cuerpo.code, 'PCI_DUPLICADO');
});

test('5. la clave canónica de la Edge es copia literal de clave-pci.mjs', () => {
  const bloque = t => t.slice(t.indexOf('// CLAVE-PCI-INICIO'), t.indexOf('// CLAVE-PCI-FIN'));
  const edge = bloque(readFileSync(new URL('../supabase/functions/pci-multipci/index.ts', import.meta.url), 'utf8'));
  const cliente = bloque(readFileSync(new URL('../src/aplicacion-v2/clave-pci.mjs', import.meta.url), 'utf8'));
  assert.ok(cliente.length > 100); assert.equal(edge, cliente);
  assert.doesNotMatch(cliente, /﻿/, 'sin caracteres invisibles literales');
});

test('5. la clave JS coincide con PostgreSQL de producción (lower(btrim(regexp_replace(...[[:space:]]+...))))', () => {
  const f = JSON.parse(readFileSync(new URL('./fixtures/clave-pci-postgres-produccion.json', import.meta.url), 'utf8'));
  assert.ok(f.casos.length >= 16);
  for (const [entrada, esperado] of f.casos)
    assert.equal(Buffer.from(nombrePci(Buffer.from(entrada, 'hex').toString('utf8'))).toString('hex'), esperado, entrada);
  // La migración usa exactamente esa expresión.
  const sql = readFileSync(new URL('../supabase/migrations/20261209233000_pci_unico_vigente_v1.sql', import.meta.url), 'utf8');
  assert.match(sql, /lower\(btrim\(regexp_replace\(title, '\[\[:space:\]\]\+', ' ', 'g'\)\)\)/);
  assert.equal(clavePci({ model: 'tecnica', specialty_name: '  Electrónica ', orientation_id: 'x', shift_id: 'noche', title: 'T' }), 'tecnica|electrónica|noche|t');
});

test('Cierre H1/H2: índice auxiliar siempre indisponible; cursor estable con alta intercalada', async () => {
  const p=pciBase(), a=await crearArnes({pcis:[p]});
  a.fallas.guardar.push({si:esIndice,veces:100});
  const ids=Array.from({length:6},()=>randomUUID());
  for(const id of ids){
    const r=await resguardar(a,p,{backup_id:id});
    assert.equal(r.status,200);assert.equal(r.cuerpo.indexado,false);assert.equal(r.cuerpo.localizable,true);
  }
  const primera=await listar(a,p,{limit:2});
  assert.deepEqual(primera.cuerpo.resguardos.map(x=>x.backup_id),ids.slice(-2).reverse());
  await resguardar(a,p,{backup_id:randomUUID()});
  let cursor=primera.cuerpo.siguiente, vistos=primera.cuerpo.resguardos.map(x=>x.backup_id);
  while(cursor!==null){const r=await listar(a,p,{limit:2,cursor});vistos.push(...r.cuerpo.resguardos.map(x=>x.backup_id));cursor=r.cuerpo.siguiente;}
  assert.deepEqual(vistos,[...ids].reverse());
  assert.equal((await listar(a,p,{limit:100})).cuerpo.total,7);
});
test('Cierre H8: otra división aparece entre listado y alta; exige confirmación',async()=>{
  const p=pciBase();let insertar=true;
  const a=await crearArnes({pcis:[],antesDeCrear:filas=>{if(insertar){insertar=false;filas.push(p);}}});
  const r=await crear(a,{title:'1B Economía'});
  assert.equal(r.status,409,JSON.stringify(r.cuerpo));assert.equal(r.cuerpo.code,'PCI_DIVISION_REQUIERE_CONFIRMACION');assert.equal(a.filas.length,1);
  const c=await crear(a,{title:'1B Economía',confirmar_division:true});
  assert.equal(c.status,201);assert.equal(a.filas.length,2);
});


test('Cierre H5: el alta no elimina U+FEFF ni trunca nombres; la limpieza de entrada coincide con la clave',async()=>{
  const p=pciBase(),a=await crearArnes({pcis:[p]});
  assert.equal(recortarTituloPci('\u0085 1A Economía \u001c'),'1A Economía');
  assert.equal(recortarTituloPci('\ufeff1A Economía'),'\ufeff1A Economía');
  assert.equal(recortarEspecialidadPci('  Computación  industrial '),'Computación  industrial');
  const distintivo=await crear(a,{title:'\ufeff1A Economía',confirmar_division:true});
  assert.equal(distintivo.status,201,JSON.stringify(distintivo.cuerpo));
  const largo=await crear(a,{title:'X'.repeat(151),confirmar_division:true});
  assert.equal(largo.status,400);
});

test('Compatibilidad durante el cambio de versión: la página anterior crea otra división sin confirmar, pero nunca duplicados', async () => {
  const p = pciBase(), a = await crearArnes({ pcis: [p] });
  const otra = await crearViejo(a, {});
  assert.equal(otra.status, 201, JSON.stringify(otra.cuerpo));
  const dup = await crearViejo(a, { title: '  1a  ECONOMÍA ' });
  assert.equal(dup.status, 409); assert.equal(dup.cuerpo.code, 'PCI_DUPLICADO');
  const nueva = await crear(a, { title: '1C Economía' });
  assert.equal(nueva.status, 409, 'la página nueva sí exige confirmar'); assert.equal(nueva.cuerpo.code, 'PCI_DIVISION_REQUIERE_CONFIRMACION');
});

test('Control de altas: apagado por defecto (la conducción crea); solo se enciende con PCI_RELEASE_ENFORCED=1', async () => {
  const p = pciBase();
  const libre = await crearArnes({ pcis: [p], liberacion: null });
  assert.equal((await crear(libre, { title: '1B Economía', confirmar_division: true })).status, 201, 'sin secreto: crea');
  const cero = await crearArnes({ pcis: [p], liberacion: '0' });
  assert.equal((await crear(cero, { title: '1B Economía', confirmar_division: true })).status, 201);
  const activo = await crearArnes({ pcis: [p], liberacion: '1' });
  const r = await crear(activo, { title: '1B Economía', confirmar_division: true });
  assert.equal(r.status, 201, 'escuela piloto sin cambios: crea');
});
