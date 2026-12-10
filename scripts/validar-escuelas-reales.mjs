/**
 * Validación de conservación y navegador sobre TODAS las escuelas con trabajo previo.
 *
 * Solo lectura de producción (pci_proposals) y ejecución local de los dos
 * validadores en procesos hijos. Pensado para un trabajo de GitHub con la clave
 * como secreto: como los registros pueden ser públicos, este script NUNCA
 * imprime contenidos, nombres, títulos ni mensajes de error de los validadores.
 * Solo publica, por número de escuela, OK o una categoría genérica de falla, y
 * conteos. Los documentos se escriben únicamente en un directorio temporal
 * privado del equipo que lo ejecuta y se borran al terminar.
 *
 * Origen de datos:
 *   - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY_LECTURA (GET a /rest/v1/pci_proposals), o
 *   - PCI_ORIGEN_LOCAL=<módulo.mjs que exporta `escuelas` [{school_id, data}]> (pruebas).
 * Opcionales: PCI_ESCUELAS=1033,1040 (subconjunto) · PCI_PARALELO=2 · PCI_SIN_NAVEGADOR=1.
 * Técnica: se omite hasta que cada PCI declare su especialidad (no se inventa).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { agrupamientoVacio } from '../src/migracion/legado-fg-a-v2.mjs';

const RAIZ = resolve(new URL('..', import.meta.url).pathname);

async function leerEscuelas() {
  if (process.env.PCI_ORIGEN_LOCAL) return (await import(pathToFileURL(resolve(process.env.PCI_ORIGEN_LOCAL)).href)).escuelas;
  const url = process.env.SUPABASE_URL, clave = process.env.SUPABASE_SERVICE_ROLE_KEY_LECTURA;
  if (!url || !clave) { console.log('FALTA LA CLAVE: cargue el secreto SUPABASE_SERVICE_ROLE_KEY_LECTURA en el repositorio.'); process.exit(2); }
  const filas = [];
  for (let desde = 0; ; desde += 500) {
    const r = await fetch(`${url}/rest/v1/pci_proposals?select=school_id,data&school_id=gte.1001&order=school_id`, {
      method: 'GET', headers: { apikey: clave, ...(clave.startsWith('sb_') ? {} : { Authorization: 'Bearer ' + clave }), Range: `${desde}-${desde + 499}`, 'Range-Unit': 'items' } });
    if (!r.ok && r.status !== 206) { console.log('LECTURA FALLIDA: HTTP ' + r.status); process.exit(2); }
    const lote = await r.json();
    filas.push(...lote);
    if (lote.length < 500) break;
  }
  return filas;
}

const conTrabajo = data => Object.values(data?.areas || {}).some(a => (a?.groups || []).some(g => !agrupamientoVacio(g)));
const conteos = data => {
  let grupos = 0, contenidos = 0, planes = 0, propios = 0;
  for (const a of Object.values(data?.areas || {})) for (const g of a?.groups || []) {
    if (agrupamientoVacio(g)) continue;
    grupos++; contenidos += (g.items || []).length; planes += (g.plansBimestrales || []).length; propios += (g.customItems || []).length;
  }
  return { grupos, contenidos, planes, propios };
};

// Categorías genéricas: nunca se reenvía el texto del error (puede contener nombres o contenidos).
const CATEGORIAS = [
  [/pdf-mapa/, 'pdf-mapa'],
  [/espacio-no-visible/, 'espacio-no-visible'],
  [/sin destino|original conservado|destino único/i, 'agrupamiento-sin-destino'],
  [/único agrupamiento original|huérfan/i, 'destino-sin-original'],
  [/procedencia|selección/i, 'procedencia-de-planes'],
  [/campos del plan|plan \d+|no lo altera|altera otro plan|plantilla vacía/i, 'plan-alterado'],
  [/restaurado|reabrir no escribe/i, 'restauracion'],
  [/descargada|huella/i, 'descarga-fg'],
  [/original no se modificó|grupoOriginal/i, 'original-modificado'],
  [/rehomolog|revers/i, 'rehomologacion'],
  [/errores de página/i, 'error-de-pagina'],
  [/acciones fuera del contrato/i, 'accion-no-simulada'],
  [/TimeoutError|sin guardado/i, 'tiempo-agotado'],
];
// Diagnóstico seguro: solo la línea del código propio y la clase del error, nunca su mensaje.
const ubicacion = texto => {
  const clase = (texto.match(/\b(AssertionError|TimeoutError|TypeError|ReferenceError|RangeError|SyntaxError|Error)\b/) || [])[1] || 'sin-clase';
  const lineas = [...texto.matchAll(/(scripts\/[\w./-]+\.mjs|src\/[\w./-]+\.m?js):(\d+)/g)].map(m => m[1].split('/').pop() + ':' + m[2]);
  // Identificadores genéricos de espacios de la grilla (p. ej. naturales-c9) y orientación: no son datos de la escuela.
  const espacios = (texto.match(/\[espacios ([a-zA-Z]+-[cn]\d+(?:,[a-zA-Z]+-[cn]\d+)*)\]/) || [])[1];
  const orientacion = (texto.match(/\[orientacion ([a-z_]+)\]/) || [])[1];
  const rutas = (texto.match(/\[rutas ([\w.*()\-,]+)\]/) || [])[1];
  return ' · ' + clase + (lineas.length ? ' en ' + [...new Set(lineas)].slice(0, 3).join(' < ') : '') +
    (espacios ? ' · espacios ' + espacios : '') + (orientacion ? ' · ' + orientacion : '') + (rutas ? ' · rutas ' + rutas : '');
};
const categoria = texto => (CATEGORIAS.find(([re]) => re.test(texto)) || [, 'otra'])[1];

function correr(script, modulo, limiteMs) {
  return new Promise(fin => {
    const hijo = spawn(process.execPath, [script, modulo], { cwd: RAIZ, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let salida = '';
    hijo.stdout.on('data', d => { salida += d; }); hijo.stderr.on('data', d => { salida += d; });
    const reloj = setTimeout(() => hijo.kill('SIGKILL'), limiteMs);
    hijo.on('close', codigo => { clearTimeout(reloj); fin(codigo === 0 ? 'OK' : 'FALLA(' + categoria(salida) + ubicacion(salida) + ')'); salida = ''; });
  });
}

const dir = mkdtempSync(join(tmpdir(), 'pci-escuelas-'));
chmodSync(dir, 0o700);
const resumen = { escuelas: 0, conTrabajo: 0, tecnicasPendientes: 0, conservacionOk: 0, navegadorOk: 0, fallas: 0 };
try {
  const filtro = process.env.PCI_ESCUELAS ? new Set(process.env.PCI_ESCUELAS.split(',').map(Number)) : null;
  const filas = (await leerEscuelas()).filter(f => !filtro || filtro.has(Number(f.school_id)));
  resumen.escuelas = filas.length;
  const tareas = [];
  for (const f of filas) {
    const id = Number(f.school_id), { _meta, ...data } = f.data || {};
    if (!conTrabajo(data)) continue;
    resumen.conTrabajo++;
    if (data.profile === 'tecnica') { resumen.tecnicasPendientes++; console.log(`escuela ${id}: técnica · pendiente de especialidad declarada por la escuela · ${JSON.stringify(conteos(data))}`); continue; }
    const modulo = join(dir, `e${id}.mjs`);
    writeFileSync(modulo, `export const escuela = ${id};\nexport const legado = ${JSON.stringify(data)};\n`, { mode: 0o600 });
    tareas.push({ id, modulo, c: conteos(data) });
  }
  const paralelo = Math.max(1, Number(process.env.PCI_PARALELO) || 2);
  let siguiente = 0;
  await Promise.all(Array.from({ length: paralelo }, async () => {
    while (siguiente < tareas.length) {
      const t = tareas[siguiente++];
      const cons = await correr('scripts/validar-conservacion-real.mjs', t.modulo, 10 * 60e3);
      const nav = process.env.PCI_SIN_NAVEGADOR ? 'NO-EJECUTADO' : await correr('scripts/validar-navegador-real.mjs', t.modulo, 25 * 60e3);
      rmSync(t.modulo, { force: true });
      if (cons === 'OK') resumen.conservacionOk++;
      if (nav === 'OK') resumen.navegadorOk++;
      if (cons !== 'OK' || (nav !== 'OK' && nav !== 'NO-EJECUTADO')) resumen.fallas++;
      console.log(`escuela ${t.id}: conservación ${cons} · navegador ${nav} · ${JSON.stringify(t.c)}`);
    }
  }));
} finally { rmSync(dir, { recursive: true, force: true }); }
const validables = resumen.conTrabajo - resumen.tecnicasPendientes;
console.log('RESUMEN ' + JSON.stringify(resumen));
console.log(resumen.fallas === 0 && resumen.conservacionOk === validables && (process.env.PCI_SIN_NAVEGADOR || resumen.navegadorOk === validables)
  ? `VALIDACIÓN REAL OK: ${validables}/${validables} escuelas sin pérdidas (${resumen.tecnicasPendientes} técnicas pendientes de especialidad)`
  : `VALIDACIÓN REAL CON FALLAS: revisar las escuelas marcadas`);
process.exit(resumen.fallas ? 1 : 0);
