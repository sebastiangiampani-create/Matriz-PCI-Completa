/**
 * Arnés para ejecutar el código REAL de supabase/functions/pci-multipci/index.ts
 * en Node, sin red ni Supabase: base en memoria con guardado por revisión
 * (compare-and-set), inyección de fallas y restricción de unicidad equivalente
 * al índice pcis_unico_vigente_v1. Los tokens se firman con una clave ficticia.
 */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHmac, randomUUID } from 'node:crypto';
import { clavePci } from '../src/aplicacion-v2/clave-pci.mjs';

const SECRETO = 'clave-ficticia-solo-pruebas';
const b64 = s => Buffer.from(s).toString('base64url');
export const token = sesion => { const body = b64(JSON.stringify({ exp: Date.now() + 3600e3, ...sesion })); return body + '.' + createHmac('sha256', SECRETO).update(body).digest('base64url'); };

export async function crearArnes({ pcis = [], liberacion = '0', antesDeCrear = null } = {}) {
  const unidades = new Map(), fallas = { guardar: [] }, llamadas = [];
  let ordinal=0;
  const filas = pcis.map(p => ({ status: 'borrador', specialty_name: null, ...p }));
  const clave = (...a) => JSON.stringify(a);
  const rpc = async (nombre, a) => {
    llamadas.push(nombre);
    switch (nombre) {
      case 'pci_workspace_get_pci_v1': return filas.find(p => p.pci_id === a.p_pci_id && p.school_id === a.p_school_id) || null;
      case 'pci_workspace_list_pcis_v1': return filas.filter(p => p.school_id === a.p_school_id).map(p => ({ ...p }));
      case 'pci_release_status_v1': return { school_id: a.p_school_id, mode: 'pilot', source_changed: false };
      case 'pci_collab_get_unit_v1': {
        const u = unidades.get(clave(a.p_school_id, a.p_orientation_id, a.p_process_id, a.p_component, a.p_unit_kind, a.p_unit_id));
        return u ? { exists: true, revision: u.revision, base_version: u.base, document: structuredClone(u.document), updated_at: u.fecha } : { exists: false, revision: 0 };
      }
      case 'pci_collab_save_unit_v1': {
        const k = clave(a.p_school_id, a.p_orientation_id, a.p_process_id, a.p_component, a.p_unit_kind, a.p_unit_id);
        const falla = fallas.guardar.find(f => f.si(a));
        if (falla) { if (falla.veces-- <= 1) fallas.guardar.splice(fallas.guardar.indexOf(falla), 1); return { ok: false, status: 503, code: 'falla_inyectada' }; }
        const u = unidades.get(k), vigente = u?.revision || 0;
        if (a.p_expected_revision !== vigente) return { ok: false, status: 409, code: 'stale_revision', current_revision: vigente };
        unidades.set(k, { revision: vigente + 1, document: structuredClone(a.p_document), base: a.p_base_version, fecha: u?.fecha??new Date().toISOString(), ordinal:u?.ordinal??++ordinal, actor:u?.actor??a.p_actor });
        return { ok: true, revision: vigente + 1 };
      }
      case 'pci_collab_list_conflict_backups_v1': {
        const todas=[...unidades.entries()].filter(([k,u])=>{
          const [school,ori,proc,component,kind,id]=JSON.parse(k);
          return school===a.p_school_id&&ori===a.p_orientation_id&&proc===a.p_process_id&&component==='oferta'&&kind==='map'&&u.base===a.p_base_version&&/^resguardo-conflicto-v1\/[0-9a-f-]{36}$/.test(id);
        }).map(([k,u])=>({backup_id:JSON.parse(k)[5].split('/').at(-1),fecha:u.fecha,actor:u.actor??null,revision_base:null,ordinal:u.ordinal})).sort((x,y)=>y.ordinal-x.ordinal);
        const candidatos=todas.filter(x=>!a.p_cursor||x.ordinal<a.p_cursor), pagina=candidatos.slice(0,a.p_limit);
        return {total:todas.length,resguardos:pagina.map(({ordinal,...x})=>x),siguiente:candidatos.length>pagina.length?pagina.at(-1).ordinal:null};
      }
      case 'pci_workspace_create_pci_confirmed_v1': {
        if (antesDeCrear) antesDeCrear(filas);
        const nuevo = { pci_id: randomUUID(), school_id: a.p_school_id, model: a.p_model, shift_id: a.p_shift_id, title: a.p_title.replace(/^ +| +$/g,''),
          specialty_name: a.p_specialty_name, orientation_id: a.p_model === 'tecnica' ? 'tecnica_' + a.p_specialty_name.replace(/^ +| +$/g,'').toLowerCase() : a.p_orientation_id,
          process_id: randomUUID(), status: 'borrador' };
        // Equivalente al índice único parcial (no archivados, nombre canónico).
        if (filas.some(p => p.status !== 'archivado' && p.school_id === nuevo.school_id && clavePci(p) === clavePci(nuevo)))
          throw Object.assign(new Error('duplicate key value violates unique constraint "pcis_unico_vigente_v1"'), { code: '23505' });
        const hermanos=filas.filter(p=>p.status!=='archivado'&&p.school_id===nuevo.school_id&&p.model===nuevo.model&&p.orientation_id===nuevo.orientation_id&&p.shift_id===nuevo.shift_id);
        if(hermanos.length&&a.p_confirmar_division!==true)return {ok:false,code:'PCI_DIVISION_REQUIERE_CONFIRMACION',existentes:hermanos.map(p=>({pci_id:p.pci_id,title:p.title}))};
        filas.push(nuevo); return { ok: true, ...nuevo };
      }
    }
    throw new Error('RPC no simulada: ' + nombre);
  };
  let fuente = readFileSync(new URL('../supabase/functions/pci-multipci/index.ts', import.meta.url), 'utf8');
  fuente = fuente.replace(/^import \{createClient\} from .*$/m, 'const createClient = globalThis.__crearClientePrueba;');
  const dir = mkdtempSync(join(tmpdir(), 'edge-multipci-'));
  const archivo = join(dir, 'edge.mjs');
  writeFileSync(archivo, fuente);
  let manejador;
  globalThis.Deno = { env: { get: k => ({ SUPABASE_URL: 'http://simulado.local', SUPABASE_SERVICE_ROLE_KEY: SECRETO, PCI_RELEASE_ENFORCED: liberacion })[k] }, serve: h => { manejador = h; } };
  globalThis.__crearClientePrueba = () => ({ rpc: async (n, a) => {
    try { return { data: await rpc(n, a), error: null }; } catch (e) { return { data: null, error: { code: e.code || 'RPC', message: e.message } }; } },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) });
  try { await import(pathToFileURL(archivo).href + '?v=' + randomUUID()); } finally { rmSync(dir, { recursive: true, force: true }); }
  const llamar = async (cuerpo) => {
    const r = await manejador(new Request('http://simulado.local/functions/v1/pci-multipci', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }));
    return { status: r.status, cuerpo: await r.json() };
  };
  const sembrar = (p, unitId, document, revision = 1) => unidades.set(clave(p.school_id, p.orientation_id, p.process_id, 'oferta', 'map', unitId), { revision, document, base: 'v2-original-embedded-v1', fecha: new Date().toISOString(), ordinal:++ordinal });
  const leer = (p, unitId) => unidades.get(clave(p.school_id, p.orientation_id, p.process_id, 'oferta', 'map', unitId));
  return { llamar, unidades, filas, fallas, llamadas, sembrar, leer };
}
