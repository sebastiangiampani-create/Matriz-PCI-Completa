// Sintético (sin datos reales): el MISMO agrupamiento (idéntico, mismo id y contenido) en dos áreas.
// Como el original copiado no incluye el área, ambos destinos son indistinguibles por contenido:
// cada agrupamiento necesita su propio destino (correspondencia uno a uno).
const lab = () => ({ id: 'laboratorio-compartido-1', kind: 'laboratory', name: 'Laboratorio', type: 'Obligatorio', level: 1, startTerm: 1, endTerm: 1,
  duration: 'quarterly', custom: false, context: '', elective: false, synopsis: '', objective: 'Objetivo común', formatType: 'Seminario',
  customItems: [{ id: 'custom-a', text: 'Propio' }], practiceAxis: '', items: ['c648', 'c650'],
  plansBimestrales: [{ number: 1, name: 'Plan', objectives: 'Objetivo plan', contentIds: ['c648'] }] });
export const escuela = 1998; // sintético
export const legado = { areas: { 'Ciencias Naturales': { closed: false, groups: [lab()] }, 'Matemática': { closed: false, groups: [lab()] } }, schemaVersion: 10 };
