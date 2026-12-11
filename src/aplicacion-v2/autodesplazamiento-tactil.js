/**
 * Autodesplazamiento durante el arrastre táctil.
 * En pantallas angostas la bolsa queda arriba del mapa: al acercar el dedo al
 * borde superior o inferior mientras se arrastra una materia, la página se
 * desplaza para alcanzar el espacio de destino. No cambia estética, reglas ni
 * datos: solo actúa mientras existe el fantasma de arrastre (.drag-ghost).
 */
(() => {
  if (window.__pciAutodesplazamientoTactil) return;
  window.__pciAutodesplazamientoTactil = true;
  const MARGEN = 72, MAXIMO = 18;
  let y = null, cuadro = 0;
  const arrastrando = () => !!document.querySelector('.drag-ghost');
  const paso = () => {
    cuadro = 0;
    if (y == null || !arrastrando()) return;
    const alto = innerHeight;
    let d = 0;
    if (y < MARGEN) d = -Math.ceil(MAXIMO * (MARGEN - y) / MARGEN);
    else if (y > alto - MARGEN) d = Math.ceil(MAXIMO * (y - (alto - MARGEN)) / MARGEN);
    if (!d) return;
    scrollBy(0, d);
    cuadro = requestAnimationFrame(paso);
  };
  document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (!arrastrando()) { y = null; return; }
    y = e.clientY;
    if (!cuadro) cuadro = requestAnimationFrame(paso);
  }, true);
  const fin = () => { y = null; };
  document.addEventListener('pointerup', fin, true);
  document.addEventListener('pointercancel', fin, true);
})();
