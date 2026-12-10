/**
 * Clave canónica de un PCI, idéntica a la de PostgreSQL en producción
 * (índice pcis_unico_vigente_v1 y derivación de orientation_id técnico).
 * - Nombre: lower(btrim(regexp_replace(title, '[[:space:]]+', ' ', 'g'))).
 *   [[:space:]] en PostgreSQL (ICU, en_US.UTF-8) = espacio blanco Unicode
 *   incluido U+0085 y excluido U+FEFF; difiere de \s de JavaScript en esos dos.
 * - Especialidad técnica: lower(btrim(especialidad)), sin colapsar espacios
 *   internos, como la fórmula de orientation_id en pci_workspace_create_pci_v2.
 * La función se copia literalmente en supabase/functions/pci-multipci/index.ts
 * (una prueba verifica que ambas copias sean idénticas).
 */
// CLAVE-PCI-INICIO
const ESPACIOS_PG=/(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+/g;
const recortarTituloPci=x=>String(x??'').replace(/^(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+|(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+$/g,'');
const recortarEspecialidadPci=x=>String(x??'').replace(/^ +| +$/g,'');
const nombrePci=x=>String(x??'').replace(ESPACIOS_PG,' ').replace(/^ +| +$/g,'').toLowerCase();
const especialidadPci=x=>recortarEspecialidadPci(x).toLowerCase();
const ofertaPci=x=>[x.model,x.model==='tecnica'?especialidadPci(x.specialty_name):String(x.orientation_id||''),x.shift_id].join('|');
const clavePci=x=>ofertaPci(x)+'|'+nombrePci(x.title);
// CLAVE-PCI-FIN
export {nombrePci,especialidadPci,ofertaPci,clavePci,recortarTituloPci,recortarEspecialidadPci};
