export function mutar(p) {
  const [slot,g] = Object.entries(p.groups)[0];
  const copia = structuredClone(g); delete copia.grupoOriginal;
  p.groups[slot+'-huerfano'] = copia;
}
