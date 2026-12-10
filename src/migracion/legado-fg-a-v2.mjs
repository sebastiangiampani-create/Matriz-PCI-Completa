/**
 * Propuesta de traspaso de FG histórica al estado V2. No persiste ni modifica datos.
 * Los IDs de materias son distintos de los IDs de contenidos curriculares.
 *
 * Reglas:
 *  - Las materias se toman SOLO del catálogo del motor V2 (model.subjects).
 *    Un ID que el motor no tiene nunca se propone: queda pendiente.
 *  - Los agrupamientos vacíos (sin contenidos, sin textos y sin planes con
 *    desarrollo) no se migran; se informan en `omitidosVacios`.
 *  - Ciencias Sociales de 3.º en Media: dos laboratorios simultáneos en un
 *    mismo cuatrimestre corresponden a la opción de 12 laboratorios de V2
 *    (socialA y socialB en C5/C6); el resultado informa socialOption 'B'.
 *  - Contenidos de otro año: se pueden ubicar en cualquier nivel (y repetir).
 *    Solo cuentan para la cobertura cuando están ubicados en su propio nivel;
 *    ubicados únicamente en otro nivel no cuentan en ninguno (v91-coverage-core
 *    cruza cada nivel con el universo de ese año). Si no coinciden en el año del
 *    agrupamiento, se buscan en los demás años; con una única coincidencia
 *    exacta se incorporan con su ID V2 (que conserva su año). Su materia no
 *    se agrega a la celda ni genera pendientes.
 */
import { analyzeAutomaticFgMatches } from '../integracion-curricular/auto-homologacion-fg.js';
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { matchMatrixToV2Fg } from '../integracion-curricular/catalogos.js';
import { resolverEquivalenciaAmbito } from './contrato-equivalencias-v2.mjs';
import { idParcialHistorico } from './partes-historicas-v2.mjs';

const copiar = valor => valor === undefined ? null : JSON.parse(JSON.stringify(valor));
const lista = valor => Array.isArray(valor) ? valor : [];
const objeto = valor => valor !== null && typeof valor === 'object' && !Array.isArray(valor);
const texto = valor => typeof valor === 'string' ? valor.trim() : '';
const normalizar = valor => String(valor ?? '').normalize('NFD')
  .replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const slug = valor => normalizar(valor).replace(/ /g, '-');
const materiaClave = valor => ({
  'lengua adicional': 'lenguas adicionales',
  'lenguas adicional': 'lenguas adicionales',
  'tecnologia de la informacion': 'tecnologias de la informacion',
  'educacion artistica artes visuales': 'artes visuales',
  'formacion etica ciudadana': 'formacion etica y ciudadana'
}[normalizar(valor)] || normalizar(valor));
// Nombre de la materia tal como la define el motor V2: en Media, los
// lenguajes artísticos se agrupan en la materia «Artes».
const claveMotor = valor => {
  const clave = materiaClave(valor);
  return ['artes visuales', 'musica', 'teatro', 'danza', 'artes'].includes(clave) ? 'artes' : clave;
};

const FILAS = Object.freeze({
  'lengua y literatura': 'lengua',
  'matematica': 'matematica',
  'lenguas adicionales': 'adicional',
  'lengua adicional': 'adicional',
  'ciencias naturales': 'naturales',
  'ciencias sociales': 'socialA',
  'artes': 'artes',
  'educacion artistica': 'artes',
  'tecnologias': 'tecnologias',
  'educacion fisica': 'ef',
  'otros formatos pedagogicos': 'otros'
});
const ANUALES = new Set(['lengua', 'matematica', 'adicional']);
const ESTADOS_DIRECTOS = new Set(['confirmed', 'exact']);
// Estados de un contenido histórico ya resuelto: se conserva, pero no es pendiente.
const ESTADOS_RESUELTOS = new Set(['parcial', 'recuperable']);
const NO_TRANSFERIBLES = new Set(['sin-correspondencia', 'incompatible-estructural', 'dato-corrupto']);

/** Materias FG del motor V2 de Media, con la misma regla que fgSubjects() de app-v2.js. */
export function materiasMotorMedia(materiasV2) {
  const fg = materiasV2?.formacion_general;
  if (!objeto(fg)) throw new TypeError('Catálogo de materias del motor V2 inválido.');
  const salida = [];
  for (let anio = 1; anio <= 5; anio++) {
    for (const nombre of lista(fg[String(anio)])) {
      salida.push({ id: `fg-${anio}-${slug(nombre)}`, name: String(nombre), year: anio, origin: 'FG' });
    }
  }
  return salida;
}

function permitido(tipo, fila, anio, cuatrimestre) {
  if (tipo === 'ba15') return false; // No equiparar automáticamente los cinco años históricos con cuatro niveles.
  if (tipo === 'media') {
    if (anio < 1 || anio > 5) return false;
    if (ANUALES.has(fila)) return true;
    if (fila === 'artes') return [1, 2, 3, 4, 7, 8].includes(cuatrimestre);
    if (fila === 'tecnologias') return cuatrimestre <= 8;
    if (fila === 'socialB') return cuatrimestre === 5 || cuatrimestre === 6;
    return ['naturales', 'socialA', 'ef', 'otros'].includes(fila);
  }
  if (tipo === 'tecnica') {
    if (anio < 1 || anio > 6) return false;
    if (fila === 'lengua' || fila === 'adicional') return anio <= 5;
    if (fila === 'matematica') return true;
    if (fila === 'naturales') return cuatrimestre <= 6;
    if (fila === 'artes') return cuatrimestre <= 2;
    return ['socialA', 'ef', 'otros'].includes(fila);
  }
  return false;
}

function planConDesarrollo(plan) {
  if (!objeto(plan)) return true; // Forma desconocida: se conserva, no se descarta.
  const etapas = objeto(plan.stages) ? Object.values(plan.stages) : [];
  const enEtapas = etapas.some(etapa => objeto(etapa) && Object.values(etapa).some(v => texto(v)));
  return enEtapas || !!texto(plan.synopsis) || !!texto(plan.objectives) || lista(plan.contentIds).length > 0;
}

/** Vacío: sin contenidos, sin textos propios y sin planes con desarrollo. */
export function agrupamientoVacio(grupo) {
  if (!objeto(grupo)) return false;
  if (lista(grupo.items).length || lista(grupo.customItems).length) return false;
  const campos = ['objective', 'objectives', 'synopsis', 'summary', 'context', 'problemContext', 'practice', 'practiceAxis'];
  if (campos.some(campo => texto(grupo[campo]))) return false;
  if (grupo.plansBimestrales !== undefined && !Array.isArray(grupo.plansBimestrales)) return false;
  return !lista(grupo.plansBimestrales).some(planConDesarrollo);
}

function materiasExactas({ grupo, anio, area, modelo, catalogoHistorico, catalogoV2 }) {
  const origenes = [...new Set(lista(grupo.items).map(String))]
    .map(id => catalogoHistorico.get(id)).filter(Boolean);
  const disponibles = lista(modelo.subjects);
  const ids = new Set();
  const faltantes = [], otrosAnios = [];
  for (const materia of new Set(origenes.map(x => String(x.subject ?? '')).filter(Boolean))) {
    const referencias = catalogoV2.filter(x => Number(x.year) === anio &&
      materiaClave(x.subject) === materiaClave(materia) &&
      normalizar(x.area) === normalizar(area));
    const nombres = [...new Set(referencias.map(x => x.subject))];
    if (!referencias.length && catalogoV2.some(x => materiaClave(x.subject) === materiaClave(materia) &&
      normalizar(x.area) === normalizar(area))) {
      otrosAnios.push(materia); // Contenido de otro año: no define la materia de la celda.
      continue;
    }
    if (nombres.length !== 1) {
      faltantes.push({ materia, motivo: 'Sin materia oficial única para esa área y año' });
      continue;
    }
    if (!disponibles.length) {
      faltantes.push({ materia, motivo: 'Falta el catálogo de materias del motor V2; no se deduce un ID' });
      continue;
    }
    const candidatas = disponibles.filter(x => Number(x.year) === anio &&
      claveMotor(x.name) === claveMotor(nombres[0]) &&
      (x.origin === undefined || x.origin === 'FG'));
    if (candidatas.length !== 1 || !candidatas[0].id) {
      faltantes.push({ materia, motivo: 'La materia no tiene un ID único en el catálogo del motor V2' });
      continue;
    }
    ids.add(String(candidatas[0].id));
  }
  return { ids: [...ids], faltantes, otrosAnios };
}

/** Busca una coincidencia exacta del contenido en los demás años (1–5). */
function coincidenciaOtroAnio({ area, matrixId, anio, matriz, v2, orientationId }) {
  const grupos = [1, 2, 3, 4, 5].filter(y => y !== anio)
    .map(y => ({ id: `otro-anio-${y}`, level: y, items: [matrixId] }));
  const { rows } = analyzeAutomaticFgMatches({
    areas: { [area]: { groups: grupos } }, matrixRows: matriz, v2FgRows: v2,
    orientationId, approvedMappings: {}
  });
  // Una aprobación de otro año no autoriza reutilizarla en este año.
  const exactas = rows.filter(r => r.status==='exact' && r.references.length);
  return exactas.length === 1 ? exactas[0] : null;
}

/** Cuatrimestre original del agrupamiento si pertenece a su año; si no, null. */
function cuatrimestreOriginal(grupo, anio) {
  const valor = Number(grupo.startTerm ?? grupo.termStart ?? grupo.term);
  return valor === 2 * anio - 1 || valor === 2 * anio ? valor : null;
}

/**
 * Distribuye los agrupamientos de un año en slots del mapa V2.
 * @returns {{ubicados: Array<{grupo, slot, cuatrimestre, fila}>, pendientes: Array<{grupo, motivo}>, opcionSocial: string|null}}
 */
function distribuir({ tipo, fila, anio, grupos }) {
  if (ANUALES.has(fila)) {
    if (grupos.length !== 1) {
      return { ubicados: [], opcionSocial: null,
        pendientes: grupos.map(grupo => ({ grupo, motivo: 'Una materia troncal admite un solo agrupamiento anual por año' })) };
    }
    return { ubicados: [{ grupo: grupos[0], fila, cuatrimestre: null, slot: `${fila}-n${anio}` }], pendientes: [], opcionSocial: null };
  }
  const terminos = grupos.map(grupo => cuatrimestreOriginal(grupo, anio));
  const usarOriginales = terminos.every(Boolean);
  if (!usarOriginales && grupos.length > 2) {
    return { ubicados: [], opcionSocial: null,
      pendientes: grupos.map(grupo => ({ grupo, motivo: 'Cantidad de agrupamientos del año incompatible con la regla de ubicación' })) };
  }
  const porCuatrimestre = new Map();
  grupos.forEach((grupo, posicion) => {
    const cuatrimestre = usarOriginales ? terminos[posicion] : 2 * anio - 1 + posicion;
    const lote = porCuatrimestre.get(cuatrimestre) || [];
    lote.push(grupo);
    porCuatrimestre.set(cuatrimestre, lote);
  });
  const ubicados = [], pendientes = [];
  let opcionSocial = null;
  const doblePermitido = c => tipo === 'media' && fila === 'socialA' && anio === 3 && (c === 5 || c === 6);
  for (const [cuatrimestre, lote] of [...porCuatrimestre].sort((a, b) => a[0] - b[0])) {
    if (lote.length === 1) {
      ubicados.push({ grupo: lote[0], fila, cuatrimestre, slot: `${fila}-c${cuatrimestre}` });
    } else if (lote.length === 2 && doblePermitido(cuatrimestre)) {
      ubicados.push({ grupo: lote[0], fila: 'socialA', cuatrimestre, slot: `socialA-c${cuatrimestre}` });
      ubicados.push({ grupo: lote[1], fila: 'socialB', cuatrimestre, slot: `socialB-c${cuatrimestre}` });
      opcionSocial = 'B';
    } else {
      lote.forEach(grupo => pendientes.push({ grupo,
        motivo: `Agrupamientos simultáneos en C${cuatrimestre} sin espacio equivalente en el mapa V2` }));
    }
  }
  if (tipo === 'media' && fila === 'socialA' && anio === 3 && opcionSocial === null && ubicados.length) opcionSocial = 'A';
  return { ubicados, pendientes, opcionSocial };
}

/**
 * @param {object} args Copia exportada de FG, catálogos de referencia y modelo V2.
 *   model: 'media' | 'tecnica' | 'ba15' o {model, subjects}. Sin subjects no se proponen materias.
 *   slotsHabilitados: opcional, ids de los espacios que la grilla real de esta orientación muestra.
 *     Un agrupamiento destinado a un espacio de una fila presente pero inexistente en la grilla
 *     (p. ej. Ciencias Naturales de 5.º en orientaciones sin ese laboratorio) no se oculta:
 *     queda sin ubicar, con su original íntegro y visible para la escuela.
 * @returns {{placements:object,groups:object,pendientes:Array,sinUbicar:Array,omitidosVacios:Array,socialOption:string|null,resumen:object}}
 */
export function migrarLegadoFgAV2({
  legacyState, matrixRows, v2FgRows, approvedMappings = {}, decisionesNoTransferibles = {}, equivalenciasOtroAnio = {}, equivalenciasParciales = {}, conjuntosDeCobertura = [], historicosAmbito = {}, decisionesAmbito = {}, model, orientationId, slotsHabilitados = null
}) {
  if (!objeto(legacyState?.areas) || !Array.isArray(matrixRows) || !Array.isArray(v2FgRows)) {
    throw new TypeError('Se requieren áreas históricas y ambos catálogos completos.');
  }
  if (![approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio,equivalenciasParciales,historicosAmbito,decisionesAmbito].every(objeto)||!Array.isArray(conjuntosDeCobertura)) throw new TypeError('Homologaciones inválidas.');
  for(const key of Object.keys(decisionesNoTransferibles)){
    const d=decisionesNoTransferibles[key];
    if(!objeto(d)||d.revision?.estado!=='aprobada'||!['sin-correspondencia','incompatible-estructural','dato-corrupto'].includes(d.decision)||mappingKey(d.area,d.year,d.matrixId)!==key||Object.hasOwn(approvedMappings,key))
      throw new TypeError('Decisión de homologación incompatible: '+key);
  }
  for(const [key,e] of Object.entries(equivalenciasOtroAnio)){
    if(!objeto(e)||e.revision?.estado!=='aprobada'||e.decision!=='equivalente-otro-anio'||mappingKey(e.area,e.year,e.matrixId)!==key||Object.hasOwn(approvedMappings,key)||Object.hasOwn(decisionesNoTransferibles,key)||!Number.isInteger(e.anioDestino)||e.anioDestino<1||e.anioDestino>5||e.anioDestino===e.year)
      throw new TypeError('Equivalencia de otro año incompatible: '+key);
  }
  for(const [key,e] of Object.entries(equivalenciasParciales)){
    if(!objeto(e)||e.revision?.estado!=='aprobada'||e.decision!=='equivalente-parcial'||mappingKey(e.area,e.year,e.matrixId)!==key||Object.hasOwn(approvedMappings,key)||Object.hasOwn(decisionesNoTransferibles,key)||Object.hasOwn(equivalenciasOtroAnio,key))
      throw new TypeError('Equivalencia parcial incompatible: '+key);
  }
  for(const [key,e] of Object.entries(decisionesAmbito)){
    if(!objeto(e)||e.revision?.estado!=='aprobada'||mappingKey(e.area,e.year,e.matrixId)!==key||!['tutoria','tecnica'].includes(e.ambito)||!['equivalente','desagregado','equivalente-otro-anio','equivalente-parcial','sin-correspondencia','incompatible-estructural','dato-corrupto'].includes(e.decision)||Object.hasOwn(approvedMappings,key)||Object.hasOwn(decisionesNoTransferibles,key)||Object.hasOwn(equivalenciasOtroAnio,key)||Object.hasOwn(equivalenciasParciales,key))
      throw new TypeError('Decisión de ámbito incompatible: '+key);
  }
  if (!String(orientationId ?? '').trim()) throw new TypeError('Falta la orientación del PCI.');
  const tipo = typeof model === 'string' ? model : (model?.model ?? model?.type);
  if (!['media', 'tecnica', 'ba15'].includes(tipo)) throw new TypeError('Modelo V2 no reconocido.');
  if(tipo!=='media'&&[approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio,equivalenciasParciales,decisionesAmbito,historicosAmbito].some(x=>Object.keys(x).length))throw new TypeError('Las tablas FG Media y sus ámbitos no se usan para Técnica ni BA +15');
  const modelo = { tipo, subjects: copiar(lista(objeto(model) ? model.subjects : null)) };
  const origen = copiar(legacyState);
  const matriz = copiar(matrixRows);
  const v2 = copiar(v2FgRows);
  const aprobadas = copiar(approvedMappings);
  if (slotsHabilitados !== null && !Array.isArray(slotsHabilitados)) throw new TypeError('slotsHabilitados debe ser una lista de espacios.');
  const grilla = slotsHabilitados ? new Set(slotsHabilitados.map(String)) : null;
  const filaDe = slot => String(slot).replace(/-[cn]\d+$/, '');
  const filasGrilla = grilla ? new Set([...grilla].map(filaDe)) : null;
  // Toda fila debe existir en la grilla, salvo las de la opción social (socialA/socialB), que la
  // propia incorporación activa al aplicar. «Otros formatos» no tiene fila fija en V2 (se crean
  // como espacios institucionales): sus agrupamientos quedan sin ubicar, íntegros y visibles.
  const fueraDeGrilla = slot => {
    if (!grilla || grilla.has(String(slot))) return false;
    const fila = filaDe(slot);
    return !(/^social[AB]$/.test(fila) && !filasGrilla.has(fila));
  };
  const placements = {}, groups = {}, pendientes = [], sinUbicar = [], omitidosVacios = [];
  let socialOption = null;
  const indiceMatriz = new Map(matriz.map(x => [String(x.id), x]));
  const ambitos=new Map(Object.entries(historicosAmbito).flatMap(([ambito,rows])=>lista(rows).map(r=>[String(r.id),{ambito,row:r}])));
  const areasAnalisis = {};
  for (const [area, bloque] of Object.entries(origen.areas)) {
    areasAnalisis[area] = { groups: lista(bloque?.groups).filter(objeto) };
  }
  const analisis = analyzeAutomaticFgMatches({
    areas: areasAnalisis, matrixRows: matriz, v2FgRows: v2,
    orientationId: String(orientationId), approvedMappings: aprobadas
  });
  const coincidencias = new Map();
  for (const fila of analisis.rows) {
    for (const referencia of fila.groups) {
      const clave = JSON.stringify([referencia.containerArea, referencia.id, fila.year, fila.matrixId]);
      coincidencias.set(clave, fila);
    }
  }

  const guardarSinUbicar = (area, grupo, motivo) => sinUbicar.push({
    tipo: 'agrupamiento', area, motivo, grupoOriginal: copiar(grupo)
  });
  const guardarPendiente = (area, grupo, motivo) => pendientes.push({
    tipo: 'agrupamiento', area, motivo, grupoOriginal: copiar(grupo)
  });

  for (const [area, bloque] of Object.entries(origen.areas)) {
    if (!objeto(bloque) || !Array.isArray(bloque.groups)) {
      sinUbicar.push({ tipo: 'area', area, motivo: 'Estructura de área no reconocida', datosOriginales: copiar(bloque) });
      continue;
    }
    const porAnio = new Map();
    for (const grupo of bloque.groups) {
      if (!objeto(grupo)) {
        guardarSinUbicar(area, grupo, 'Agrupamiento sin estructura válida');
        continue;
      }
      if (agrupamientoVacio(grupo)) {
        omitidosVacios.push({ area, grupoId: String(grupo.id ?? ''), nivel: grupo.level ?? null,
          planesPlantilla: lista(grupo.plansBimestrales).length });
        continue;
      }
      const anio = Number(grupo.level);
      if (!Number.isInteger(anio) || anio < 1 || anio > 5) {
        guardarSinUbicar(area, grupo, 'Año histórico inexistente o inválido');
        continue;
      }
      const listaAnio = porAnio.get(anio) || [];
      listaAnio.push(grupo);
      porAnio.set(anio, listaAnio);
    }
    const filaArea = FILAS[normalizar(area)];
    for (const [anio, gruposAnio] of porAnio) {
      if (!filaArea) {
        gruposAnio.forEach(grupo => guardarSinUbicar(area, grupo, 'Área sin fila equivalente en el mapa V2'));
        continue;
      }
      if (tipo === 'ba15') {
        gruposAnio.forEach(grupo => guardarSinUbicar(area, grupo,
          'BA +15 requiere equivalencia explícita entre los cinco años históricos y sus cuatro niveles'));
        continue;
      }
      const reparto = distribuir({ tipo, fila: filaArea, anio, grupos: gruposAnio });
      reparto.pendientes.forEach(({ grupo, motivo }) => guardarPendiente(area, grupo, motivo));
      const ubicadosOk = [];
      for (const { grupo, slot, cuatrimestre, fila } of reparto.ubicados) {
        if (!permitido(tipo, fila, anio, cuatrimestre)) {
          guardarSinUbicar(area, grupo, `El espacio ${slot} no está habilitado por el modelo V2`);
          continue;
        }
        if (fueraDeGrilla(slot)) {
          guardarSinUbicar(area, grupo, `El espacio ${slot} no existe en la grilla de esta orientación`);
          continue;
        }
        if (Object.hasOwn(groups, slot)) {
          guardarPendiente(area, grupo, `El slot ${slot} ya pertenece a otro agrupamiento anterior`);
          continue;
        }
        if (!Array.isArray(grupo.items) ||
          (grupo.plansBimestrales !== undefined && !Array.isArray(grupo.plansBimestrales)) ||
          lista(grupo.plansBimestrales).some(plan => !objeto(plan))) {
          guardarSinUbicar(area, grupo, 'Contenidos o planes con una estructura que V2 no admite');
          continue;
        }
        const planes = lista(grupo.plansBimestrales);
        const capacidad = ANUALES.has(fila) ? 4 : 2;
        if (planes.length > capacidad) {
          guardarSinUbicar(area, grupo,
            `Contiene ${planes.length} planes; V2 solo conserva ${capacidad} en ${slot}`);
          continue;
        }
        const materias = materiasExactas({
          grupo, anio, area, modelo, catalogoHistorico: indiceMatriz, catalogoV2: v2
        });
        // Las materias de bancos independientes se deducen sólo de sus
        // referencias aprobadas, presentes en el año y área de este grupo.
        if(tipo==='media')for(const id of lista(grupo.items).map(String)){
          const b=ambitos.get(id);if(!b)continue;
          const e=decisionesAmbito[mappingKey(b.row.area,anio,id)];
          const r=resolverEquivalenciaAmbito(e,b.row,v2);if(!r||r.year!==anio)continue;
          for(const ref of r.references){
            if(normalizar(ref.area)!==normalizar(area))continue;
            const m=lista(modelo.subjects).filter(s=>Number(s.year)===anio&&claveMotor(s.name)===claveMotor(ref.subject)&&(s.origin===undefined||s.origin==='FG'));
            if(m.length===1&&!materias.ids.includes(m[0].id))materias.ids.push(m[0].id);
          }
        }
        const contenidos = [], origenesContenido = {}, contenidosOtroAnio = [], homologacionesParciales=[];
        for (const matrixId of [...new Set(lista(grupo.items).map(String))]) {
          const clave = JSON.stringify([area, String(grupo.id ?? ''), anio, matrixId]);
          const hallazgo = coincidencias.get(clave);
          const banco=ambitos.get(matrixId),esAmbito=/^(tutoria-|tec-)/.test(matrixId);
          const original = esAmbito ? banco?.row??null : indiceMatriz.get(matrixId) || null;
          const keyOrigen=mappingKey(original?.area||area,anio,matrixId);
          const keyContenedor=mappingKey(area,anio,matrixId);
          const ambitoDecision=esAmbito&&banco&&decisionesAmbito[keyOrigen];
          const noTransferible=esAmbito
            ? ambitoDecision&&['sin-correspondencia','incompatible-estructural','dato-corrupto'].includes(ambitoDecision.decision)?ambitoDecision:null
            : decisionesNoTransferibles[keyOrigen]||decisionesNoTransferibles[keyContenedor];
          if(noTransferible){
            pendientes.push({tipo:'contenido',area,anio,slot,grupoId:String(grupo.id??''),
              matrixId,textoOriginal:original?.text??null,contenidoOriginal:original?copiar(original):null,
              estado:'recuperable',motivo:noTransferible.fundamento||noTransferible.decision,
              decision:noTransferible.decision,revision:copiar(noTransferible.revision),
              referenciasSugeridas:[],valorOriginal:matrixId});
            continue;
          }
          // Resolver los bancos ajenos exclusivamente mediante su adaptador.
          // Una parte aprobada nunca cae al cruce directo/exacto ni al de otro año.
          const parcial=esAmbito?(ambitoDecision?.decision==='equivalente-parcial'?ambitoDecision:null):equivalenciasParciales[keyOrigen];
          let fromAmbito=null;
          if(ambitoDecision&&ambitoDecision.ambito===banco?.ambito)
            fromAmbito=resolverEquivalenciaAmbito(ambitoDecision,original,v2);
          if(parcial){
            let resolved=fromAmbito;
            if(!esAmbito){
              const year=parcial.anioDestino??parcial.year,ids=lista(parcial.referenceIds),full=lista(parcial.destinosCompletos);
              const targetKey=mappingKey(parcial.area,year,matrixId);
              const m={status:'approved',area:parcial.area,year,matrixId,referenceIds:ids,referenceVersion:'fg-sec-aprende-v2/1',reason:parcial.fundamento,reviewer:parcial.revision.equipo};
              const r=matchMatrixToV2Fg({matrixRows:matriz,v2FgRows:v2,contentId:matrixId,level:year,area:parcial.area,approvedMappings:{[targetKey]:m}});
              if(r.status==='matched'&&r.approved===true&&full.length<ids.length&&new Set(full).size===full.length&&full.every(id=>ids.includes(id)))
                resolved={year,references:r.references,completos:r.references.filter(x=>full.includes(x.id))};
            }
            const complete=resolved?.completos||[],refs=resolved?.references||[],partialIds=refs.map(x=>x.id).filter(id=>!complete.some(r=>r.id===id));
            const canKeep=!!resolved&&!!texto(original?.text)&&partialIds.length>0&&!!String(grupo.id??'').trim();
            if(canKeep){
              for(const r of complete){if(!contenidos.includes(r.id))contenidos.push(r.id);(origenesContenido[r.id]||=[]).push(matrixId);}
              if(resolved.year!==anio&&complete.length)contenidosOtroAnio.push({matrixId,anioContenido:resolved.year,ids:complete.map(x=>x.id)});
              homologacionesParciales.push({id:idParcialHistorico(slot,grupo.id,matrixId),key:keyOrigen,matrixId,areaAgrupamiento:area,
                anioOrigen:anio,anioDestino:resolved.year,textoOriginal:original.text,contenidoOriginal:copiar(original),referenciasParciales:partialIds,
                destinosCompletos:complete.map(x=>x.id),decision:copiar(parcial)});
            }
            pendientes.push({tipo:'contenido',area,anio,slot,grupoId:String(grupo.id??''),matrixId,
              textoOriginal:original?.text??null,contenidoOriginal:original?copiar(original):null,
              estado:canKeep?'parcial':'recuperable',decision:'equivalente-parcial',revision:copiar(parcial.revision),
              motivo:canKeep?'Se conserva el texto histórico como parte propia; sólo los destinos completos explícitos acreditan cobertura.':'La parte no tiene destino u origen íntegro en este motor; se conserva para revisión.',
              referenciasSugeridas:copiar(parcial.referenceIds),destinosCompletos:complete.map(x=>x.id),anioDestino:parcial.anioDestino??anio});
            continue;
          }
          if(esAmbito){
            // Las tablas de Técnica aquí son para banco técnico usado en Media.
            // No se convierten en equivalencias de una especialidad técnica V2.
            if(fromAmbito&&tipo==='media'){
              for(const r of fromAmbito.references){if(!contenidos.includes(r.id))contenidos.push(r.id);(origenesContenido[r.id]||=[]).push(matrixId);}
              if(fromAmbito.year!==anio)contenidosOtroAnio.push({matrixId,anioContenido:fromAmbito.year,ids:fromAmbito.references.map(x=>x.id)});
            }else{
              pendientes.push({tipo:'contenido',area,anio,slot,grupoId:String(grupo.id??''),matrixId,
                textoOriginal:original?.text??null,contenidoOriginal:original?copiar(original):null,
                estado:'recuperable',motivo:'El contenido pertenece a otro banco curricular. Requiere decisión del ámbito o correspondencia nativa de la especialidad.',
                referenciasSugeridas:[],valorOriginal:matrixId,ambito:banco?.ambito??(matrixId.startsWith('tec-')?'tecnica':'tutoria')});
            }
            continue;
          }
          const cross=equivalenciasOtroAnio[keyOrigen];
          let crossValido=null;
          if(cross){
            const targetKey=mappingKey(cross.area,cross.anioDestino,matrixId);
            const check={status:'approved',area:cross.area,year:cross.anioDestino,matrixId,
              referenceIds:cross.referenceIds,referenceVersion:'fg-sec-aprende-v2/1',
              reason:cross.fundamento,reviewer:cross.revision.equipo};
            const r=matchMatrixToV2Fg({matrixRows:matriz,v2FgRows:v2,contentId:matrixId,level:cross.anioDestino,
              area:cross.area,approvedMappings:{[targetKey]:check}});
            if(r.status==='matched'&&r.approved===true)crossValido={year:cross.anioDestino,references:r.references};
          }
          const directo = !cross && hallazgo && ESTADOS_DIRECTOS.has(hallazgo.status) && hallazgo.references.length;
          const aprobacionInvalida=Object.hasOwn(aprobadas,keyOrigen)&&!directo;
          const otroAnio = cross ? crossValido : directo||aprobacionInvalida ? null : coincidenciaOtroAnio({ area: original?.area || area, matrixId, anio,
            matriz, v2, orientationId: String(orientationId) });
          if (directo || otroAnio) {
            for (const referencia of (directo ? hallazgo : otroAnio).references) {
              const id = String(referencia.id);
              if (!contenidos.includes(id)) contenidos.push(id);
              (origenesContenido[id] ||= []).push(matrixId);
            }
            if (otroAnio) contenidosOtroAnio.push({ matrixId, anioContenido: otroAnio.year, ids: otroAnio.references.map(x => String(x.id)) });
          } else {
            pendientes.push({
              tipo: 'contenido', area, anio, slot, grupoId: String(grupo.id ?? ''),
              matrixId, textoOriginal: original?.text ?? null,
              contenidoOriginal: original ? copiar(original) : null,
              estado: cross ? 'recuperable' : hallazgo?.status ?? 'unmatched',
              motivo: cross ? 'El destino aprobado de otro año no está disponible en este motor; se conserva el original.' : hallazgo?.reason ?? 'Sin correspondencia acreditada',
              referenciasSugeridas: cross ? [] : copiar(hallazgo?.references ?? [])
            });
          }
        }
        for (const falta of materias.faltantes) {
          pendientes.push({ tipo: 'materia', area, anio, slot,
            grupoId: String(grupo.id ?? ''), ...falta });
        }
        // Los planes se mantienen completos y en el campo que utiliza el editor V2.
        const planesConOrigen = copiar(planes).map(plan => ({
          ...plan, origen: 'pci-anterior', legacyGroupId: String(grupo.id ?? '')
        }));
        placements[slot] = materias.ids;
        groups[slot] = {
          name: String(grupo.name ?? ''),
          objectives: grupo.objectives ?? grupo.objective ?? '',
          synopsis: grupo.synopsis ?? grupo.summary ?? '',
          context: grupo.context ?? grupo.problemContext ?? '',
          practice: grupo.practice ?? grupo.practiceAxis ?? '',
          contents: contenidos,
          plansBimestrales: planesConOrigen,
          origen: 'pci-anterior',
          legacyGroupId: String(grupo.id ?? ''),
          materiasPropuestas: copiar(materias.ids),
          origenesContenido,
          // No cuentan en este nivel; solo cuentan si también se ubican en su nivel.
          contenidosOtroAnio,
          materiasOtroAnio: copiar(materias.otrosAnios),
          grupoOriginal: copiar(grupo),
          ...(homologacionesParciales.length?{homologacionesParciales}:{})
        };
        ubicadosOk.push(slot);
      }
      if (reparto.opcionSocial && ubicadosOk.some(slot => /^social[AB]-c[56]$/.test(slot))) {
        socialOption = ubicadosOk.some(slot => slot.startsWith('socialB-')) ? 'B' : (socialOption || 'A');
      }
    }
  }
  const bloqueados = [...pendientes.filter(x => x.tipo === 'agrupamiento'),
    ...sinUbicar.filter(x => x.tipo === 'agrupamiento')];
  const planesPendientes = bloqueados.reduce((s, x) => s + lista(x.grupoOriginal?.plansBimestrales).length, 0);
  const contenidosPendientesDeGrupos = bloqueados.reduce((s, x) =>
    s + lista(x.grupoOriginal?.items).length, 0);
  const resumen = {
    agrupamientosMigrados: Object.keys(groups).length,
    agrupamientosPendientes: pendientes.filter(x => x.tipo === 'agrupamiento').length,
    agrupamientosSinUbicar: sinUbicar.filter(x => x.tipo === 'agrupamiento').length,
    agrupamientosVaciosOmitidos: omitidosVacios.length,
    planesPlantillaOmitidos: omitidosVacios.reduce((s, x) => s + x.planesPlantilla, 0),
    contenidosDirectos: Object.values(groups).reduce((s, g) =>
      s + new Set(Object.values(g.origenesContenido).flat().filter(id=>!lista(g.homologacionesParciales).some(p=>p.matrixId===id))).size, 0),
    contenidosParciales: Object.values(groups).reduce((s,g)=>s+lista(g.homologacionesParciales).length,0),
    contenidosV2: Object.values(groups).reduce((s, g) => s + g.contents.length, 0),
    contenidosDeOtroAnio: Object.values(groups).reduce((s, g) => s + g.contenidosOtroAnio.length, 0),
    // Conservación y cobertura se informan por separado: una parte conservada
    // o un contenido no transferible aprobado no es un pendiente de decisión.
    contenidosPendientes: pendientes.filter(x => x.tipo === 'contenido' && !ESTADOS_RESUELTOS.has(x.estado)).length + contenidosPendientesDeGrupos,
    contenidosParcialesConservados: pendientes.filter(x => x.tipo === 'contenido' && x.estado === 'parcial').length,
    contenidosNoTransferibles: pendientes.filter(x => x.tipo === 'contenido' && x.estado === 'recuperable' && NO_TRANSFERIBLES.has(x.decision)).length,
    contenidosRecuperables: pendientes.filter(x => x.tipo === 'contenido' && x.estado === 'recuperable' && !NO_TRANSFERIBLES.has(x.decision)).length,
    materiasPendientes: pendientes.filter(x => x.tipo === 'materia').length,
    planesConservados: Object.values(groups).reduce((s, g) => s + g.plansBimestrales.length, 0),
    planesPendientes,
    sinUbicar: sinUbicar.length,
    socialOption,
    aprobacionesAutomaticasNuevas: 0
  };
  const registroHomologacion={schema:'pci-registro-homologacion/1',conjuntosDeCobertura:copiar(conjuntosDeCobertura),pendientes:copiar(pendientes),sinUbicar:copiar(sinUbicar),omitidosVacios:copiar(omitidosVacios)};
  return { placements, groups, pendientes, sinUbicar, omitidosVacios, socialOption, resumen, registroHomologacion };
}
