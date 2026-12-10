/**
 * Análisis estructural de equivalencias por IDENTIDAD DE ORACIONES.
 *
 * No mide similitud. Una oración histórica solo se vincula con un destino V2
 * si ese destino contiene exactamente la misma oración (normalizada en tildes,
 * mayúsculas, puntuación y espacios). El resultado es siempre una PROPUESTA
 * que requiere aprobación del equipo de área.
 */
export const norm = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const ALIAS_MATERIA = new Map([
  ['lengua adicional', 'lenguas adicionales'],
  ['formacion etica ciudadana', 'formacion etica y ciudadana'],
  ['tecnologia de la informacion', 'tecnologias de la informacion'],
  ['educacion artistica artes visuales', 'artes visuales']
]);
export const claveMateria = v => ALIAS_MATERIA.get(norm(v)) || norm(v);

/** Oraciones normalizadas. Corta en punto, punto y coma o dos puntos seguidos de espacio. */
export function oraciones(texto) {
  return String(texto ?? '').split(/(?<=[.;:])\s+/).map(norm).filter(Boolean);
}
/** Oraciones que terminan en «:»: encabezan una enumeración y no son contenido por sí solas. */
export function encabezadosDeTexto(texto) {
  return String(texto ?? '').split(/(?<=[.;:])\s+/).filter(f => f.trim().endsWith(':')).map(norm).filter(Boolean);
}
/** Oraciones con contenido propio (sin encabezados de enumeración). */
export function oracionesDeContenido(texto) {
  return String(texto ?? '').split(/(?<=[.;:])\s+/).filter(f => !f.trim().endsWith(':')).map(norm).filter(Boolean);
}

/** Encabezado del subeje histórico (último tramo del eje, tras «—»). */
export function encabezadoHistorico(original) {
  const tramos = String(original?.axis ?? '').split('—').map(t => t.replace(/^\s*Eje( transversal)?:\s*/i, '').trim()).filter(Boolean);
  return tramos.length ? norm(tramos[tramos.length - 1]) : '';
}

/**
 * Unidades de un contenido V2. La extracción del PDF a veces pegó, sin punto,
 * el encabezado del subeje histórico o dos contenidos consecutivos. Si el texto
 * normalizado se puede segmentar EXACTAMENTE en oraciones y encabezados
 * históricos de la misma área y materia, las unidades son esas oraciones
 * (sin encabezados). Si no, se usan sus oraciones.
 */
export function unidadesV2(fila, piezas, encabezados) {
  const tokens = norm(fila.text).split(' ').filter(Boolean);
  const n = tokens.length, mejor = new Array(n + 1).fill(null);
  mejor[0] = [];
  for (let i = 0; i < n; i++) {
    if (!mejor[i]) continue;
    for (let j = i + 1; j <= n; j++) {
      const pieza = tokens.slice(i, j).join(' ');
      const esFrase = piezas.has(pieza), esEncabezado = encabezados.has(pieza);
      if (!esFrase && !esEncabezado) continue;
      const camino = [...mejor[i], { pieza, encabezado: !esFrase }];
      if (!mejor[j] || camino.length < mejor[j].length) mejor[j] = camino;
    }
  }
  if (mejor[n] && mejor[n].length > 1) {
    const unidades = mejor[n].filter(x => !x.encabezado).map(x => x.pieza);
    if (unidades.length) return unidades;
  }
  return oracionesDeContenido(fila.text);
}

/**
 * Busca destinos V2 del mismo área y materia cuyas oraciones contienen
 * todas las oraciones del contenido histórico, en un único año.
 * @returns {null | {anio, destinos:[{id, completo}], cobertura, ambiguo?}}
 */
const CACHE = new WeakMap();
function indiceHistorico(matrixRows) {
  if (CACHE.has(matrixRows)) return CACHE.get(matrixRows);
  const porMateria = new Map();
  for (const h of matrixRows) {
    const k = norm(h.area) + '|' + claveMateria(h.subject);
    if (!porMateria.has(k)) porMateria.set(k, { piezas: new Set(), encabezados: new Set() });
    const x = porMateria.get(k);
    for (const f of oracionesDeContenido(h.text)) x.piezas.add(f);
    for (const f of encabezadosDeTexto(h.text)) x.encabezados.add(f);
    const e = encabezadoHistorico(h);
    if (e) x.encabezados.add(e);
  }
  CACHE.set(matrixRows, porMateria);
  return porMateria;
}

export function analizarPorOraciones(original, v2FgRows, anioUbicacion, matrixRows = []) {
  const indice = indiceHistorico(matrixRows).get(norm(original?.area) + '|' + claveMateria(original?.subject)) ||
    { piezas: new Set(), encabezados: new Set() };
  const propias = [...new Set(oracionesDeContenido(original?.text))];
  if (!propias.length) return null;
  const candidatos = v2FgRows.filter(r => norm(r.area) === norm(original.area) &&
    claveMateria(r.subject) === claveMateria(original.subject))
    .map(r => ({ r, frases: unidadesV2(r, indice.piezas, indice.encabezados) }));
  const porAnio = new Map();
  for (const c of candidatos) {
    if (!porAnio.has(c.r.year)) porAnio.set(c.r.year, []);
    porAnio.get(c.r.year).push(c);
  }
  const resultados = [];
  for (const [anio, filas] of porAnio) {
    const asignacion = [];
    let valido = true;
    for (const f of propias) {
      const con = filas.filter(c => c.frases.includes(f));
      if (con.length !== 1) { valido = false; break; }
      asignacion.push(con[0]);
    }
    if (!valido) continue;
    const destinos = [...new Map(asignacion.map(c => [c.r.id, c])).values()].map(c => ({
      id: c.r.id, completo: c.frases.every(f => propias.includes(f)),
      extra: c.frases.filter(f => !propias.includes(f)).length
    }));
    resultados.push({ anio, destinos });
  }
  if (!resultados.length) return null;
  // Año: 1) el de ubicación; 2) el único posible; 3) el único cuyo destino
  // pertenece al mismo subeje que el contenido histórico; 4) el único más
  // próximo a la ubicación. Si persiste el empate, decide el equipo.
  let elegido = resultados.find(r => r.anio === anioUbicacion), criterioAnio = elegido ? 'ubicacion' : null;
  if (!elegido && resultados.length === 1) { elegido = resultados[0]; criterioAnio = 'unico'; }
  if (!elegido) {
    const encabezado = encabezadoHistorico(original);
    const mismos = encabezado ? resultados.filter(r => r.destinos.every(d => {
      const fila = v2FgRows.find(x => x.id === d.id);
      return norm(fila?.subaxis) === encabezado || norm(fila?.axis) === encabezado;
    })) : [];
    if (mismos.length === 1) { elegido = mismos[0]; criterioAnio = 'subeje'; }
  }
  if (!elegido) {
    const distancia = r => Math.abs(r.anio - anioUbicacion);
    const minimo = Math.min(...resultados.map(distancia));
    const cercanos = resultados.filter(r => distancia(r) === minimo);
    if (cercanos.length === 1) { elegido = cercanos[0]; criterioAnio = 'proximidad'; }
  }
  if (!elegido) return { ambiguo: true, anios: resultados.map(r => r.anio).sort() };
  const completa = elegido.destinos.every(d => d.completo);
  const identico = elegido.destinos.length === 1 && completa &&
    norm(v2FgRows.find(r => r.id === elegido.destinos[0].id)?.text) === norm(original.text);
  return { anio: elegido.anio, destinos: elegido.destinos, cobertura: completa ? 'completa' : 'parcial', identico, criterioAnio,
    aniosPosibles: resultados.map(r => r.anio).sort() };
}

/** Decisión propuesta y fundamento a partir del análisis por oraciones. */
export function propuestaPorOraciones(original, analisis, anioUbicacion, v2) {
  if (!analisis || analisis.ambiguo) return null;
  const ids = analisis.destinos.map(d => d.id);
  const otroAnio = analisis.anio !== anioUbicacion;
  const motivoAnio = { subeje: '; se elige ese año porque el destino pertenece al mismo subeje que el contenido histórico',
    proximidad: '; el mismo texto figura en ' + (analisis.aniosPosibles || []).join(', ') + '.º y se propone el año más próximo a la ubicación' }[analisis.criterioAnio] || '';
  const lugar = otroAnio ? ' de ' + analisis.anio + '.º año (el contenido estaba ubicado en ' + anioUbicacion + '.º' + motivoAnio + ')' : ' del mismo año';
  if (analisis.cobertura === 'completa') {
    if (otroAnio) return { decision: 'equivalente-otro-anio', referenceIds: ids, anioDestino: analisis.anio,
      fundamento: 'Cada oración del contenido histórico coincide con ' + (ids.length > 1 ? 'los contenidos V2' : 'el contenido V2') + lugar + ', sin agregados. Requiere confirmar el traslado de año.' };
    if (ids.length === 1 && analisis.identico) return null; // Texto idéntico: el motor ya la transfiere.
    if (ids.length === 1) return { decision: 'equivalente', referenceIds: ids,
      fundamento: 'El contenido V2 reproduce exactamente el texto histórico; solo antepone el encabezado del subeje que la extracción del documento pegó al texto.' };
    return { decision: 'desagregado', referenceIds: ids,
      fundamento: 'El diseño nuevo separó el contenido histórico en ' + ids.length + ' contenidos del mismo año, área y materia; entre todos reproducen exactamente sus oraciones.' };
  }
  const completos = analisis.destinos.filter(d => d.completo).map(d => d.id);
  const amplios = analisis.destinos.filter(d => !d.completo).map(d => d.extra || 0);
  return { decision: 'equivalente-parcial', referenceIds: ids,
    ...(otroAnio ? { anioDestino: analisis.anio } : {}),
    ...(completos.length ? { destinosCompletos: completos } : {}),
    fundamento: 'Las oraciones del contenido histórico figuran textualmente en ' + (ids.length > 1 ? 'los contenidos V2' : 'el contenido V2') + lugar +
      ', que ' + (ids.length > 1 ? 'incluyen' : 'incluye') + ' además ' + amplios.reduce((a, b) => a + b, 0) +
      ' oración(es) que la escuela no trabajó. Acredita cobertura parcial; la cobertura completa requiere los demás componentes.' };
}

/**
 * Conjuntos de cobertura: un destino V2 queda completo cuando una escuela
 * tiene ubicados todos los contenidos históricos que, juntos, reproducen
 * todas sus oraciones. Se calcula solo con entradas aprobadas.
 */
export function conjuntosPorOraciones(entradasParciales, matrixRows, v2FgRows) {
  const historico = new Map(matrixRows.map(r => [String(r.id), r]));
  const v2 = new Map(v2FgRows.map(r => [String(r.id), r]));
  const porDestino = new Map();
  for (const [clave, e] of entradasParciales) for (const id of e.referenceIds) {
    if (!porDestino.has(id)) porDestino.set(id, []);
    porDestino.get(id).push({ clave, e });
  }
  const conjuntos = [];
  for (const [destino, componentes] of porDestino) {
    const ref = v2.get(destino);
    if (!ref) continue;
    const requeridas = unidadesV2(ref, ...(() => { const x = indiceHistorico(matrixRows).get(norm(ref.area) + '|' + claveMateria(ref.subject)) || { piezas: new Set(), encabezados: new Set() }; return [x.piezas, x.encabezados]; })());
    const cubiertas = new Set(componentes.flatMap(c => oracionesDeContenido(historico.get(c.e.matrixId)?.text)));
    if (requeridas.every(f => cubiertas.has(f)))
      conjuntos.push({ destino, anio: ref.year, componentes: componentes.map(c => c.clave).sort(),
        regla: 'todos-los-componentes-en-el-mismo-pci' });
  }
  return conjuntos.sort((a, b) => a.destino.localeCompare(b.destino));
}
