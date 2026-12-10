// Agrega un destino histórico que no corresponde a ningún agrupamiento original.
export function mutar(p) {
  const [slot, g] = Object.entries(p.groups).find(([, x]) => x.origen === 'pci-anterior');
  p.groups[slot + '-copia'] = structuredClone(g);
}
