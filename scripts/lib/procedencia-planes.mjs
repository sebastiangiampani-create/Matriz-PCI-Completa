/**
 * Procedencia exacta de las selecciones de un plan histórico en su destino V2.
 * Cada contenido seleccionado en el plan original debe estar en el plan V2
 * (mismo id) o representado por un destino cuyo origen incluye ese id; y cada
 * selección del plan V2 debe provenir de ese mismo plan original. Una cantidad
 * igual o mayor de selecciones NO alcanza: se valida cada id.
 * Devuelve la lista de problemas (vacía si la procedencia es exacta).
 */
export function problemasProcedenciaPlan({ planOriginal, planV2, origenesContenido = {} }) {
  const problemas = [];
  if (!planV2) return ['plan ' + planOriginal?.number + ' sin destino'];
  const historicos = new Set((planOriginal.contentIds || []).map(String));
  const seleccion = (planV2.contentIds || []).map(String);
  const origenes = c => (origenesContenido[c] || []).map(String);
  for (const id of historicos)
    if (!seleccion.includes(id) && !seleccion.some(c => origenes(c).includes(id))) problemas.push('falta la selección histórica ' + id);
  for (const c of seleccion)
    if (!historicos.has(c) && !origenes(c).some(id => historicos.has(id))) problemas.push('selección ajena ' + c);
  return problemas;
}
