import { adaptarOtrosFormatosV25 } from './otros-formatos-v25.mjs';
/**
 * Entrada nativa al motor V2 dentro del documento de la aplicación escolar.
 * Una carga por documento: no crea marcos ni reutiliza un motor de otro PCI.
 */
import { ORIENTATIONS } from '../integracion-curricular/bridge.js';
import { findSpecialty } from '../tecnica/pautas-pci-20261005.mjs';
import { loadV2ModalProfile } from '../v2-familia/catalogos-modalidad.mjs';
import { montarAvisoAceptacionV2 } from '../migracion/aviso-aceptacion-v2.mjs';
import { migrarLegadoFgAV2, materiasMotorMedia } from '../migracion/legado-fg-a-v2.mjs';
import { cargarContratoEquivalenciasFg, filtrarContratoPorMotor } from '../migracion/contrato-equivalencias-v2.mjs';
import { conjuntosAcreditables } from '../migracion/partes-historicas-v2.mjs';
import { localizarRecursos } from './recursos.mjs';
import { instalarPlanesHistoricos, REEMPLAZOS_EDITOR_PLANES, seleccionesHistoricas } from './planes-historicos.mjs';
import { loadMatrixContents } from '../integracion-curricular/catalogos.js';
import { cargarBancoAtomicoTecnica } from '../tecnica/contenidos-atomicos-2026.mjs';
import * as pvfMedia from './pvf-media.mjs';
import * as mediaCierre from './media-cierre.mjs';
import * as mediaIntegracion from './media-integracion.mjs';
import * as tecnicaAnuales from '../tecnica/prescripciones-anuales-v2.mjs';
import * as tecnicaEspacios from '../v2-familia/espacios-tecnica.mjs';

const RAIZ = new URL('../../', import.meta.url);
const BASE_V2 = new URL('vendor/pci-sec-aprende-v2/', RAIZ);
const objeto = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const copiar = value => structuredClone(value);
let cargaIniciada = false;

async function texto(ruta) {
  const respuesta = await fetch(new URL(ruta, RAIZ), { cache: 'no-store' });
  if (!respuesta.ok) throw Error('No se pudo cargar un recurso de la aplicación: ' + ruta);
  return respuesta.text();
}

function contextoPublico(contexto) {
  if (!objeto(contexto?.school) || !objeto(contexto?.pci) || !objeto(contexto?.session))
    throw Error('Falta la sesión escolar verificada para abrir el PCI.');
  const schoolId = Number(contexto.school.id);
  const pci = contexto.pci;
  if (!Number.isSafeInteger(schoolId) || schoolId < 1001 ||
      Number(pci.school_id) !== schoolId ||
      !/^[a-zA-Z0-9_-]{3,90}$/.test(String(pci.pci_id || '')) ||
      !['comun', 'tecnica', 'ba15'].includes(pci.model))
    throw Error('La identidad del PCI no corresponde a la escuela seleccionada.');
  // Lista explícita: el contexto público nunca contiene token, claves ni histórico.
  const publicPci = {};
  for (const key of ['pci_id', 'school_id', 'model', 'orientation_id', 'specialty_name',
    'specialty_id', 'shift_id', 'title', 'status', 'process_id']) {
    if (pci[key] !== undefined) publicPci[key] = copiar(pci[key]);
  }
  return {
    school: { id: schoolId, name: String(contexto.school.name || 'Escuela ' + schoolId) },
    pci: publicPci,
    session: { role: String(contexto.session.role || '') },
    permissions: {
      puedeEditar: contexto.permissions?.puedeEditar === true,
      puedeDeclarar: contexto.permissions?.puedeDeclarar === true
    },
    remotoDisponible: contexto.remotoDisponible === true,
    avisoPersistencia: String(contexto.avisoPersistencia || ''),
    avisoHistorico: String(contexto.avisoHistorico || '')
  };
}

function reemplazarUnaVez(source, original, replacement, label) {
  if (source.split(original).length !== 2)
    throw Error('La base V2 cambió: no se pudo preparar ' + label + '.');
  return source.replace(original, () => replacement);
}

function ejecutar(source, ruta) {
  let failure;
  const capturar = event => { failure = event.error || Error(event.message || ruta); };
  window.addEventListener('error', capturar);
  const script = document.createElement('script');
  const marker = String(ruta);
  window.__PCI_SCRIPT_COMPLETO = null;
  script.textContent = source + '\n;window.__PCI_SCRIPT_COMPLETO=' + JSON.stringify(marker) +
    ';\n//# sourceURL=' + new URL(ruta, RAIZ).href;
  try {
    document.body.appendChild(script);
    if (failure || window.__PCI_SCRIPT_COMPLETO !== marker)
      throw failure || Error('No se pudo iniciar el módulo V2: ' + ruta);
  } finally {
    script.remove();
    window.removeEventListener('error', capturar);
  }
}

function instalarDocumento(html) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const scripts = [...parsed.querySelectorAll('script')];
  if (scripts.length !== 1 || scripts[0].src || parsed.querySelector('iframe'))
    throw Error('La plantilla V2 no tiene la estructura nativa esperada.');
  const core = scripts[0].textContent;
  scripts[0].remove();
  parsed.querySelectorAll('base').forEach(node => node.remove());
  const base = parsed.createElement('base');
  base.href = BASE_V2.href;
  parsed.head.prepend(base);
  for (const attribute of [...document.documentElement.attributes])
    document.documentElement.removeAttribute(attribute.name);
  for (const attribute of [...parsed.documentElement.attributes])
    document.documentElement.setAttribute(attribute.name, attribute.value);
  for (const attribute of [...document.body.attributes]) document.body.removeAttribute(attribute.name);
  for (const attribute of [...parsed.body.attributes]) document.body.setAttribute(attribute.name, attribute.value);
  // Reemplazar el DOM mantiene vivos los módulos y el callback del controlador.
  document.head.replaceChildren(...[...parsed.head.childNodes].map(node => document.importNode(node, true)));
  document.body.replaceChildren(...[...parsed.body.childNodes].map(node => document.importNode(node, true)));
  return core;
}

function instalarCatalogoLocal(modal, materiasMedia) {
  const originalFetch = window.fetch.bind(window);
  const resource = value => value.origin + value.pathname;
  const mediaUrl = resource(new URL('data/materias-v2.json', BASE_V2));
  const horasUrl = resource(new URL('data/horas-v2.json', BASE_V2));
  const horas = () => {
    const fg = {}, fo = { '3': {}, A: {} };
    for (const subject of modal.subjects || []) {
      const hours = Number(subject.weeklyHours);
      if (!(hours > 0)) continue;
      const year = String(subject.year);
      if (subject.origin === 'FG') (fg[year] ||= {})[subject.name] = hours;
      else {
        if (year === '3') fo['3'][subject.name] = hours;
        (fo.A[year] ||= {})[subject.name] = hours;
      }
    }
    return { version: 2, source: 'Catálogo de la modalidad ' + modal.model,
      semantics: 'Horas declaradas en el catálogo de la modalidad. Sin dato: Carga horaria pendiente.',
      formacion_general: fg, formacion_orientada: { [modal.track]: fo } };
  };
  window.fetch = function (input, init) {
    const raw = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
    // V48/V31 incluyen ?v= en horas-v2.json; sigue siendo el mismo catálogo.
    const url = raw ? resource(new URL(raw, document.baseURI)) : '';
    const data = materiasMedia && url === mediaUrl ? materiasMedia : modal && url === horasUrl ? horas() : null;
    if (data) return Promise.resolve(new Response(JSON.stringify(data), {
      status: 200, headers: { 'Content-Type': 'application/json' }
    }));
    return originalFetch(input, init);
  };
}

/** El controlador escolar verifica identidad y revisiones antes de invocar. */
export async function cargarAplicacionV2({ contexto, estadoInicial = null, vista = 'oferta',
  fuenteLegado = null, matrixRows = [], alGuardarBorrador = () => {} }) {
  if (cargaIniciada || window.PCIAplicacionV2)
    throw Error('Ya hay un PCI abierto en este documento. Regresá a la escuela para cambiarlo.');
  const publico = contextoPublico(contexto);
  if (typeof alGuardarBorrador !== 'function') throw TypeError('El guardado de borrador no es válido.');
  if (estadoInicial !== null && (!objeto(estadoInicial) || !objeto(estadoInicial.maps)))
    throw TypeError('El borrador V2 no contiene un estado completo válido.');
  if (fuenteLegado !== null && (!objeto(fuenteLegado.areas) || !Array.isArray(matrixRows)))
    throw TypeError('La fuente histórica filtrada del PCI no es válida.');
  cargaIniciada = true;
  let instalado = false;
  try {
    const { pci } = publico;
    const media = pci.model === 'comun';
    const especialidad = pci.model === 'tecnica' ? findSpecialty(pci.specialty_name || pci.specialty_id) : null;
    if (pci.model === 'tecnica' && !especialidad) throw Error('La especialidad del PCI no tiene catálogo.');
    const modal = media ? null : await loadV2ModalProfile({
      model: pci.model, orientation: pci.orientation_id, specialty: especialidad?.id
    });
    if (modal && especialidad) modal.specialtyId = especialidad.id;
    const track = media ? ORIENTATIONS.find(item => item.id === pci.orientation_id)?.name : modal.track;
    if (!track) throw Error('La orientación registrada no existe en el catálogo del motor.');
    if (estadoInicial && (!Object.hasOwn(estadoInicial.maps, track) || !objeto(estadoInicial.maps[track])))
      throw Error('El borrador no contiene el mapa del PCI seleccionado.');
    const manifest = JSON.parse(await texto('src/v2-familia/manifiesto-paridad-v2.json'));
    if (modal && (manifest.perfiles?.[pci.model]?.niveles !== modal.levels ||
      manifest.perfiles?.[pci.model]?.cuatrimestres !== modal.terms))
      throw Error('El perfil curricular no coincide con el manifiesto V2.');
    const modules = manifest.modulos.flatMap(entry => {
      const path = media ? entry.media?.archivo || entry.original : entry.archivos?.[pci.model];
      return path ? [{ modulo: entry.modulo, estado: entry.estado, archivo: path }] : [];
    });
    const phase2 = modules.find(entry => entry.modulo === manifest.fase2);
    if (!phase2) throw Error('Falta el Desarrollo Curricular del motor V2.');
    // V28 y V38 comparten DOM en las tres modalidades. Sus mínimos de grilla,
    // encabezados flexibles y scroll del editor requieren el mismo ajuste que
    // Media ya verificó; no se modifica ninguna regla curricular de la modalidad.
    modules.push({ modulo: 'ajustes-vista-media', archivo: 'src/v2-familia/ajustes-vista-media.js' });
    // Arrastre táctil en pantallas angostas: desplazar la página al acercarse a los bordes.
    modules.push({ modulo: 'autodesplazamiento-tactil', archivo: 'src/aplicacion-v2/autodesplazamiento-tactil.js' });
    // Cerrar la composición prescripta después de las reglas generales del motor.
    if (media) {
      modules.push({ modulo: 'integracion-curricular-media', archivo: 'src/aplicacion-v2/media-integracion-runtime.js' });
      modules.push({ modulo: 'pvf-media-prescripto', archivo: 'src/aplicacion-v2/pvf-media-runtime.js' });
      modules.push({ modulo: 'cierre-normativo-media', archivo: 'src/aplicacion-v2/media-cierre-runtime.js' });
    }
    const corePath = media ? 'vendor/pci-sec-aprende-v2/app-core.html' : 'src/v2-familia/app-core-modalidad.html';
    const [html, runtime, materiasText, ...sources] = await Promise.all([
      texto(corePath), texto('src/aplicacion-v2/runtime-v2.js'),
      media ? texto('vendor/pci-sec-aprende-v2/data/materias-v2.json') : Promise.resolve(null),
      ...modules.map(entry => texto(entry.archivo))
    ]);
    const phase2Source = sources[modules.indexOf(phase2)];
    if (!phase2Source.includes('function areaPool') || !phase2Source.includes('window.PCIPhase2V28='))
      throw Error('La Fase 2 cargada no corresponde a la versión curricular aprobada.');
    const storageKey = ['pci-aplicacion-v2', publico.school.id, pci.pci_id, pci.model, 'estado-v1'].join('::');
    // Cada PCI regresa a la organización de su misma escuela, nunca salta
    // directamente al panel de origen ni pierde el contexto institucional.
    // El panel de origen se conserva para el siguiente botón «Volver».
    const from = new URLSearchParams(location.search).get('from');
    const volver = new URL('pci-orientaciones.html', RAIZ);
    volver.searchParams.set('school', String(publico.school.id));
    if (from === 'panel-escuela' || from === 'panel-general')
      volver.searchParams.set('from', from);
    if (modal) window.__V2_MODAL = modal;
    if (pci.model === 'tecnica') window.__PCI_NORMA = await import('../normativa/composicion-pci-20261117.mjs');
    window.__V2_PARIDAD = { model: media ? 'media' : pci.model, cargados: copiar(modules),
      pendientes: manifest.modulos.filter(entry => entry.estado === 'pendiente-normativa').map(entry => entry.modulo) };
    window.__PCI_ESCUELA_VERIFICADA__ = true;
    window.__PCI_APLICACION_CONFIG = {
      contexto: publico, track, modelo: media ? 'media' : pci.model, storageKey,
      estadoInicial: estadoInicial === null ? null : copiar(estadoInicial),
      fuenteLegado: fuenteLegado === null ? null : copiar(fuenteLegado),
      matrixRows: copiar(matrixRows), vista, volver: volver.href, alGuardarBorrador,
      incorporarFgAsignada: media && contexto.incorporarFgAsignada === true,
      migracion: { montarAvisoAceptacionV2, migrarLegadoFgAV2, materiasMotorMedia, cargarContratoEquivalenciasFg, filtrarContratoPorMotor, conjuntosAcreditables },
      pvfMedia: media ? pvfMedia : null,
      mediaCierre: media ? mediaCierre : null,
      mediaIntegracion: media ? mediaIntegracion : null,
      tecnicaAnuales: pci.model === 'tecnica' ? tecnicaAnuales : null,
      tecnicaEspacios: pci.model === 'tecnica' ? tecnicaEspacios : null
    };
    // Textos originales de selecciones históricas de planes: solo se cargan
    // los catálogos que el estado realmente necesita. Un fallo de lectura no
    // impide abrir el PCI: la selección se conserva igual y se muestra su ID.
    window.PCIPlanesHistoricos = null;
    const historicas = new Set();
    for (const mapa of Object.values(estadoInicial?.maps || {}))
      for (const grupo of Object.values(mapa?.phase2V28?.groups || {}))
        for (const plan of Array.isArray(grupo?.plansBimestrales) ? grupo.plansBimestrales : [])
          for (const id of seleccionesHistoricas(grupo, plan)) historicas.add(id);
    const catalogosHistoricos = [];
    const intentar = async (etiqueta, cargar) => { try { catalogosHistoricos.push({ etiqueta, filas: await cargar() }); } catch { /* se muestra el ID */ } };
    // La Matriz se ofrece siempre que esté cargada: una incorporación hecha en
    // esta misma sesión también puede dejar selecciones históricas en planes.
    if (matrixRows.length || [...historicas].some(id => /^c\d+$/.test(id)))
      await intentar('Matriz PCI anterior', async () => matrixRows.length ? copiar(matrixRows)
        : loadMatrixContents({ fetchFn: (u, o) => fetch(new URL(u, RAIZ), o), base: 'data' }));
    if ([...historicas].some(id => id.startsWith('tutoria-')))
      await intentar('Tutoría del PCI anterior', async () => JSON.parse(await texto('data/tutoria.json')));
    if ([...historicas].some(id => id.startsWith('tec-')))
      await intentar('Banco técnico del PCI anterior', () => cargarBancoAtomicoTecnica({ fetcher: (u, o) => fetch(new URL(u, RAIZ), o), base: 'tecnica/data/' }));
    instalarPlanesHistoricos(window, { catalogos: catalogosHistoricos });
    let core = instalarDocumento(localizarRecursos(html, RAIZ.href));
    instalado = true;
    core = reemplazarUnaVez(core, "const STORAGE='pci-sa-v2-app-20260910-21';",
      'const STORAGE=' + JSON.stringify(storageKey) + ';', 'el almacenamiento escolar');
    core = reemplazarUnaVez(core, '\ninit();\n', '\nwindow.__pciBaseInit=init;\n', 'el inicio del motor');
    instalarCatalogoLocal(modal, materiasText ? JSON.parse(materiasText) : null);
    ejecutar(core, corePath);
    // Antes de los módulos: fija identidad, restauración completa, prearmado y save.
    ejecutar(runtime, 'src/aplicacion-v2/runtime-v2.js');
    for (let index = 0; index < modules.length; index++) {
      let scriptSource = localizarRecursos(sources[index], RAIZ.href);
      // V31 busca #printBtn dentro del encabezado, pero ese botón está en
      // la matriz del mapa. Al volver al panel insertBefore fallaba porque
      // la referencia no pertenece al mismo padre. Vendor V2 sigue intacto.
      if (modules[index].modulo === 'v31-integration-hours-print') {
        scriptSource = reemplazarUnaVez(scriptSource,
          'row.insertBefore(b,print||null);',
          'row.insertBefore(b,print?.parentElement===row?print:null);',
          'la navegación de carga docente V31');
      }
      if (modules[index].modulo === 'v38-phase2-workspace') {
        // Media (vendor) y Técnica/BA +15 (derivados) comparten el editor de
        // planes: se conservan las selecciones históricas sin tocar vendor.
        for (const [original, reemplazo, etiqueta] of REEMPLAZOS_EDITOR_PLANES)
          scriptSource = reemplazarUnaVez(scriptSource, original, reemplazo, etiqueta);
      }
      if(media && modules[index].modulo==='v91-coverage-core'){
        // No cambiar vendor: extender únicamente la vista de Media. Los
        // conjuntos cuentan en agregaciones de grupos, nunca en un plan por
        // contenidos ubicados fuera del plan ni en un año diferente.
        scriptSource=reemplazarUnaVez(scriptSource,'if(direct&&(!year||direct.year===Number(year)))return[direct];','if(direct)return(!year||direct.year===Number(year))?[direct]:[];','la procedencia anual del ID oficial');
        scriptSource=reemplazarUnaVez(scriptSource,'function fgCoverageAgainstUniverse(group,ids=[],universe=[]){','function fgCoverageAgainstUniverse(group,ids=[],universe=[],scopeGroups=null){','la cobertura conjunta por ámbito');
        scriptSource=reemplazarUnaVez(scriptSource,'      if(other.length)offLevel.add(id);else unmatched.add(id);\n    }\n\n    const bySubject={};','      if(other.length)offLevel.add(id);else unmatched.add(id);\n    }\n    if(scopeGroups)for(const id of window.PCIHomologacionCobertura?.ids(scopeGroups,universe)||[]){const row=universe.find(x=>x.id===id);if(row)used.set(id,row);}\n\n    const bySubject={};','la cobertura conjunta de agrupamientos');
        scriptSource=reemplazarUnaVez(scriptSource,'return fgCoverageAgainstUniverse(group,unionIds(groups),universeForGroups(groups));','return fgCoverageAgainstUniverse(group,unionIds(groups),universeForGroups(groups),groups);','la unión de partes del mismo ámbito');
        scriptSource=reemplazarUnaVez(scriptSource,'    const universe=(rows||[]).filter(x=>x._area===areaKey(area));\n    const used=new Map();','    const universe=(rows||[]).filter(x=>x._area===areaKey(area));\n    const used=new Map();\n    for(const id of window.PCIHomologacionCobertura?.ids(relevant,universe)||[]){const row=universe.find(x=>x.id===id);if(row)used.set(id,row);}','la cobertura conjunta de trayectoria');
      }
      if (media && modules[index].modulo === manifest.fase2) {
        // V80 reaplica el alcance al iniciar sesión; no debe cerrar el área abierta.
        scriptSource=reemplazarUnaVez(scriptSource,"if($('proposal')?.classList.contains('active'))home()}","if($('proposal')?.classList.contains('active')){if(activeArea&&$('v28board')&&!$('v28board').hidden)applyReadOnlyState();else if($('v28matrix')&&!$('v28matrix').hidden)matrix();else home()}}",'el alcance de acceso sin cerrar el área abierta');
        scriptSource=reemplazarUnaVez(scriptSource,'    const metric=core.trajectoryCoverage(a,gs);','    for(const id of window.PCIHomologacionCobertura?.ids(gs,official)||[])if(officialIds.has(id))used.add(id);\n    const metric=core.trajectoryCoverage(a,gs);','la cobertura conjunta en el encabezado FG');
        scriptSource = reemplazarUnaVez(scriptSource,
          "function toggleElective(id){const g=gb(id);if(!g||!['laboratorio','taller'].includes(g.type))return;if(!canEditGroup(g))return toast('Este espacio está en modo consulta.',true);if(g.data.elective){if(g.data.twin&&Object.values(g.data.twin).some(v=>String(v||'').trim())&&!confirm('Quitar la electividad eliminará el desarrollo propio de la opción B. ¿Continuar?'))return;g.data.elective=false;delete g.data.twin;toast('El espacio volvió a ser una propuesta única.')}else{g.data.elective=true;g.data.twin={name:`${g.data.name||g.name} · Opción B`,context:'',practice:'',synopsis:'',door:'',plans:''};toast('Se creó el mellizo electivo. Comparte objetivos y contenidos con la opción A.')}save();renderGroups()}",
          "function toggleElective(id){const g=gb(id);if(!g||!['laboratorio','taller'].includes(g.type))return;if(!canEditGroup(g))return toast('Este espacio está en modo consulta.',true);if(!window.PCIMediaIntegracion?.setElectivity(id,!g.data.elective))return;toast(g.data.elective?'Opción B disponible; se conserva su desarrollo anterior.':'Espacio obligatorio; la opción B queda resguardada.');save();renderGroups()}",
          'la electividad sin pérdida del desarrollo de la opción B');
      }
      if (media && modules[index].modulo === 'v19-map') {
        scriptSource = reemplazarUnaVez(scriptSource,
          '  function movePair(source,target,id) {',
          '  function movePair(source,target,id) {\n    if(window.PCIMediaIntegracion?.interceptarMovimiento(source,target,id))return;',
          'los traslados curriculares Media');
        scriptSource = reemplazarUnaVez(scriptSource,
          '  function validatePairTarget(slot,s) {',
          '  function validatePairTarget(slot,s) {\n    const annual=window.PCIMediaIntegracion?.comprobarUbicacion(slot,s.id);\n    if(annual&&!annual.ok)return[false,annual.message];',
          'la pertenencia anual del agrupamiento Media');
      }
      if (media && modules[index].modulo === 'v38-phase2-workspace') {
        // V38 agenda enhanceGroups al iniciar; con espacios de Otros formatos
        // guardados, leía el catálogo antes de que init() cargara DATA.
        scriptSource = reemplazarUnaVez(scriptSource,
          '  function enhanceGroups(){\n    migrateCustoms();',
          "  function enhanceGroups(){\n    if(typeof DATA==='undefined'||!DATA)return;\n    migrateCustoms();",
          'el inicio de Fase 2 con Otros formatos guardados');
      }
      if (modules[index].modulo === 'v25-institutional-spaces')
        scriptSource = adaptarOtrosFormatosV25(scriptSource,{modal:!media});
      if (media && modules[index].modulo === 'v25-institutional-spaces') {
        scriptSource = reemplazarUnaVez(scriptSource,
          '  function moveFlexible(source,target,id){',
          '  function moveFlexible(source,target,id){\n    if(window.PCIMediaIntegracion?.mismoAgrupamiento(source,target))return true;',
          'la réplica anual de otros formatos pedagógicos');
      }
      if (media && modules[index].modulo === 'v33-articulation-rules') {
        // V33 histórico movía FG a FO y guardaba una copia transitoria de Sociales.
        // Conservamos sus estilos y el motor vendor intacto; la regla nueva se
        // instala al final de los módulos y valida el mapa real.
        const marker = '  async function loadHours()';
        const sections = scriptSource.split(marker);
        if (sections.length !== 2 || !sections[0].includes('document.head.appendChild(style);'))
          throw Error('No se pudo aislar la regla histórica de integración V33.');
        scriptSource = sections[0] + '\n})();';
      }
      ejecutar(scriptSource, modules[index].archivo);
    }
    if (modal) {
      const style = document.createElement('style');
      style.textContent = '.v48-course-grid,.v57-label-grid,.v72-course-years{grid-template-columns:repeat(' +
        Number(modal.levels) + ',minmax(54px,1fr))!important}';
      document.head.appendChild(style);
    }
    await window.__PCI_INICIAR_APLICACION();
    delete window.__PCI_APLICACION_CONFIG;
    delete window.__PCI_INICIAR_APLICACION;
    delete window.__PCI_SCRIPT_COMPLETO;
    return window.PCIAplicacionV2;
  } catch (error) {
    if (!instalado) cargaIniciada = false;
    if (instalado) {
      const aviso = document.createElement('p');
      aviso.className = 'card panel';
      aviso.setAttribute('role', 'alert');
      aviso.textContent = 'No se pudo abrir el PCI. ' + String(error.message || error);
      document.querySelector('main')?.prepend(aviso);
    }
    throw error;
  }
}
