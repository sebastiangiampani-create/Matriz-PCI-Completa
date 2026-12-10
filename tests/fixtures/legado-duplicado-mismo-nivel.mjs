// Sintético (sin datos reales): mismo id de agrupamiento repetido en el MISMO nivel, ambos con trabajo. Patrón detectado en 2 casos de producción (consulta agregada de solo lectura, 2026-12-09).
const lab = (name, t, items, extra = {}) => ({ id: 'ciencias-naturales-laboratory-1', kind: 'laboratory', name, type: 'Obligatorio', level: 1, startTerm: t, endTerm: t,
  duration: 'quarterly', custom: false, context: '', elective: false, synopsis: '', objective: 'Objetivo ' + name, formatType: 'Seminario', customItems: [], practiceAxis: '', items, ...extra });
export const escuela = 1999; // sintético
export const legado = { areas: {
  'Ciencias Naturales': { closed: false, groups: [
    lab('Laboratorio A', 1, ['c648', 'c650'], { customItems: [{ id: 'custom-a', text: 'Propio del laboratorio A' }],
      plansBimestrales: [{ number: 1, name: 'Plan A', objectives: 'Objetivo plan A', contentIds: ['c648'] }] }),
    lab('Laboratorio B', 2, ['c649', 'c188'], { customItems: [{ id: 'custom-b', text: 'Propio del laboratorio B' }],
      plansBimestrales: [{ number: 1, name: 'Plan B', objectives: 'Objetivo plan B', contentIds: ['c649', 'c188'] }] })] } },
  schemaVersion: 10 };
