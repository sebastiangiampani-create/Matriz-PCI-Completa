/**
 * Conservación de selecciones históricas en los planes bimestrales.
 *
 * Un plan migrado puede conservar IDs históricos que todavía no tienen
 * equivalencia aprobada y, por eso, no figuran entre los contenidos del
 * espacio. El editor de planes solo guardaba las casillas de los contenidos
 * del espacio y las perdía sin aviso. Este módulo:
 *  - las muestra dentro del plan, con su texto original, como «Selecciones
 *    históricas pendientes de homologación»;
 *  - las conserva al guardar aunque no tengan casilla de contenido V2;
 *  - solo las retira si la persona destilda explícitamente esa selección.
 * No modifica vendor: el cargador reemplaza tres expresiones del editor.
 */
const lista = v => Array.isArray(v) ? v : [];
const unicos = ids => [...new Set(ids.map(String))];

/** IDs del plan que no están entre los contenidos del espacio. */
export function seleccionesHistoricas(grupo, plan) {
  const contenidos = new Set(lista(grupo?.contents).map(String));
  return unicos(lista(plan?.contentIds)).filter(id => !contenidos.has(id));
}

/**
 * Selección que se guarda. `anteriores` es plan.contentIds antes de editar;
 * `visibles` las casillas de contenidos V2 mostradas; `marcadas` las tildadas;
 * `historicasVisibles` y `historicasMarcadas` las selecciones históricas
 * mostradas y tildadas. Lo que no se mostró nunca se descarta.
 */
export function combinarSeleccion({ anteriores = [], visibles = [], marcadas = [], historicasVisibles = [], historicasMarcadas = [] }) {
  const mostradas = new Set([...visibles, ...historicasVisibles].map(String));
  const conservadas = lista(anteriores).map(String).filter(id => !mostradas.has(id));
  const elegidas = new Set([...marcadas, ...historicasMarcadas, ...conservadas].map(String));
  // Mantener el orden original de las selecciones existentes y agregar las nuevas al final.
  return unicos([...lista(anteriores).map(String).filter(id => elegidas.has(id)), ...[...marcadas, ...historicasMarcadas].map(String)]);
}

/** Texto original de una selección histórica: catálogo histórico, propio del original o banco del ámbito. */
export function textoHistorico(id, { grupo = null, catalogos = [] } = {}) {
  const propio = lista(grupo?.grupoOriginal?.customItems).find(x => String(x?.id) === String(id));
  if (propio && typeof propio.text === 'string' && propio.text.trim()) return { texto: propio.text, origen: 'Contenido propio del PCI anterior' };
  for (const { filas, etiqueta } of catalogos) {
    const fila = lista(filas).find(x => String(x?.id) === String(id));
    if (fila && typeof fila.text === 'string') return { texto: fila.text, origen: etiqueta, materia: fila.subject || '', eje: fila.axis || '' };
  }
  return { texto: '', origen: 'Sin texto en los catálogos disponibles' };
}

/** HTML con las mismas clases del editor (v38-pick-*): no agrega estilos nuevos. */
export function htmlSeleccionesHistoricas(g, p, editable, esc, resolver) {
  const ids = seleccionesHistoricas(g?.data, p);
  if (!ids.length) return '';
  const deshabilitado = editable ? '' : ' disabled';
  const items = ids.map(id => {
    const r = resolver(id, g?.data);
    const titulo = [r.materia, r.eje].filter(Boolean).join(' · ') || r.origen;
    const texto = r.texto || ('Selección histórica ' + id);
    return `<label class="v38-pick"><input type="checkbox" data-phist="${esc(id)}" checked${deshabilitado}><span><small>${esc(titulo)} · pendiente de homologación</small><p>${esc(texto)}</p></span></label>`;
  }).join('');
  return `<div class="v38-pick-title">Selecciones históricas pendientes de homologación</div>` +
    `<div class="v38-note">Se conservan del PCI anterior aunque todavía no tengan un contenido V2 equivalente en este espacio. Destildalas solo si querés retirarlas del plan.</div>` +
    `<div class="v38-pick-group">${items}</div>`;
}

/** Lectura del contenedor del editor (formulario o modal). */
export function leerSeleccion(contenedor, anteriores) {
  const todos = sel => [...contenedor.querySelectorAll(sel)];
  return combinarSeleccion({
    anteriores,
    visibles: todos('[data-pcontent]').map(x => x.dataset.pcontent),
    marcadas: todos('[data-pcontent]:checked').map(x => x.dataset.pcontent),
    historicasVisibles: todos('[data-phist]').map(x => x.dataset.phist),
    historicasMarcadas: todos('[data-phist]:checked').map(x => x.dataset.phist)
  });
}

/**
 * Antes de guardar un contenido propio que conserva una parte histórica:
 * si el texto cambia, la cobertura conjunta deja de acreditarse. Se pide
 * confirmación; el texto original queda en homologacionesParciales y en
 * grupoOriginal, y los indicadores se recalculan al guardar.
 */
export function admitirEdicionParcial(fila, nuevoTexto, confirmar) {
  if (!fila || fila.tipoOrigen !== 'equivalente-parcial') return true;
  if (String(nuevoTexto ?? '').trim() === String(fila.text ?? '').trim()) return true;
  return confirmar('Este contenido conserva una parte del PCI anterior. Si cambiás su texto, deja de sumar a la cobertura conjunta del contenido V2 que completa con otras partes. El texto original se conserva en el registro histórico. ¿Guardar el cambio?') === true;
}

/** Reemplazos sobre el código del editor de planes (vendor y derivados). */
export const REEMPLAZOS_EDITOR_PLANES = Object.freeze([
  ["return rows.length?`${render(official,'Contenidos priorizados / oficiales')}${render(own,'Contenidos propios del espacio')}`:'<div class=\"v38-note\">Primero asigná contenidos priorizados o agregá contenidos propios al espacio.</div>';",
    "return (rows.length?`${render(official,'Contenidos priorizados / oficiales')}${render(own,'Contenidos propios del espacio')}`:'<div class=\"v38-note\">Primero asigná contenidos priorizados o agregá contenidos propios al espacio.</div>')+(window.PCIPlanesHistoricos?.html(g,p,editable,esc)||'');",
    'las selecciones históricas del plan'],
  ["p.contentIds=[...s.querySelectorAll('[data-pcontent]:checked')].map(x=>String(x.dataset.pcontent));",
    "p.contentIds=window.PCIPlanesHistoricos?window.PCIPlanesHistoricos.leer(s,p.contentIds):[...s.querySelectorAll('[data-pcontent]:checked')].map(x=>String(x.dataset.pcontent));",
    'la selección viva del plan'],
  ["p.contentIds=[...f.querySelectorAll('[data-pcontent]:checked')].map(x=>String(x.dataset.pcontent));",
    "p.contentIds=window.PCIPlanesHistoricos?window.PCIPlanesHistoricos.leer(f,p.contentIds):[...f.querySelectorAll('[data-pcontent]:checked')].map(x=>String(x.dataset.pcontent));",
    'el guardado del plan'],
  ["e.preventDefault(); const fd=new FormData(e.currentTarget); const gd=g.data;",
    "e.preventDefault(); const fd=new FormData(e.currentTarget); const gd=g.data;if(old&&window.PCIPlanesHistoricos&&!window.PCIPlanesHistoricos.admitirEdicion(old,String(fd.get('text')||'')))return;",
    'la advertencia de edición de partes históricas']
]);

/** Instala la API global que usan los reemplazos. */
export function instalarPlanesHistoricos(ventana, { catalogos = [] } = {}) {
  const resolver = (id, grupo) => textoHistorico(id, { grupo, catalogos });
  ventana.PCIPlanesHistoricos = Object.freeze({
    html: (g, p, editable, esc) => htmlSeleccionesHistoricas(g, p, editable, esc, resolver),
    leer: (contenedor, anteriores) => leerSeleccion(contenedor, anteriores),
    admitirEdicion: (fila, texto) => admitirEdicionParcial(fila, texto, m => ventana.confirm(m)),
    texto: resolver
  });
  return ventana.PCIPlanesHistoricos;
}
