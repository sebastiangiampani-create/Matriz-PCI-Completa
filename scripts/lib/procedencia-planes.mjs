/**
 * Procedencia exacta de las selecciones de un plan histórico en su destino V2.
 * Cada contenido seleccionado en el plan original debe estar en el plan V2
 * (mismo id) o representado por un destino cuyo origen incluye ese id; y cada
 * selección del plan V2 debe provenir de ese mismo plan original. Una cantidad
 * igual o mayor de selecciones NO alcanza: se valida cada id.
 * Devuelve la lista de problemas (vacía si la procedencia es exacta).
 */
export function problemasProcedenciaPlan({ planOriginal, planV2, origenesContenido = {}, contenidosAsignados, partes = [] }) {
  const problemas = [];
  if (!planV2) return ['plan ' + planOriginal?.number + ' sin destino'];
  const historicos = new Set((planOriginal.contentIds || []).map(String));
  const seleccion = (planV2.contentIds || []).map(String);
  const asignados = contenidosAsignados === undefined ? null : new Set(contenidosAsignados.map(String));
  const origenes = c => {
    if (asignados && !asignados.has(c)) return [];
    return [...(origenesContenido[c] || []).map(String), ...partes.filter(p => String(p.id) === c).map(p => String(p.matrixId))];
  };
  for (const id of historicos)
    if (!seleccion.includes(id) && !seleccion.some(c => origenes(c).includes(id))) problemas.push('falta la selección histórica ' + id);
  for (const c of seleccion)
    if (!historicos.has(c) && !origenes(c).some(id => historicos.has(id))) problemas.push('selección ajena ' + c);
  return problemas;
}

/** Conservación de cada campo histórico del plan, salvo la selección (validada aparte).
 * Acepta campos adicionales del motor y compara recursivamente los valores originales.
 */
export function problemasCamposPlan(original, destino) {
  const problemas = [];
  const revisar = (a,b,ruta) => {
    if (a && typeof a === 'object') {
      if (!b || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b) ||
          (Array.isArray(a) && a.length !== b.length)) { problemas.push(ruta); return; }
      for (const k of Object.keys(a)) revisar(a[k],b[k],ruta+'.'+k);
    } else if (!Object.is(a,b)) problemas.push(ruta);
  };
  if (!destino) return ['plan sin destino'];
  for (const k of Object.keys(original || {})) if (k !== 'contentIds') revisar(original[k],destino[k],k);
  return problemas;
}
