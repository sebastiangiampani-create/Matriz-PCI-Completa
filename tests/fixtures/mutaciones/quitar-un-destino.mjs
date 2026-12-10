// Quita uno de los destinos V2 de trabajo histórico (simula una migración que pierde un agrupamiento).
export function mutar(p) {
  const slots = Object.keys(p.groups).filter(s => p.groups[s].origen === 'pci-anterior');
  delete p.groups[slots.at(-1)];
}
