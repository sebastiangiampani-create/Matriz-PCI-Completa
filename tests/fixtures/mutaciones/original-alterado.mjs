// Altera un campo del original guardado en el destino (mismo id, mismos contenidos y propios).
export function mutar(p) {
  const g = Object.values(p.groups).find(x => x.origen === 'pci-anterior');
  g.grupoOriginal.objective = 'Objetivo cambiado';
}
