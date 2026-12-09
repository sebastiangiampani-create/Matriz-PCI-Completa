/** Las partes históricas son contenidos propios, jamás IDs oficiales.
 * La cobertura conjunta se calcula desde las asignaciones VIGENTES del
 * mismo PCI y ámbito de agregación; no se materializa un ID completo
 * en cada espacio ni se acredita un plan por el trabajo de otros planes.
 */
const arr=v=>Array.isArray(v)?v:[];
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const enc=v=>encodeURIComponent(String(v));
export const idParcialHistorico=(slot,grupo,id)=>'custom:parcial:'+enc(slot)+':'+enc(grupo)+':'+enc(id);
export function materializarPartesHistoricas(grupo,slot,coleccion){
 if(!obj(grupo)||!Array.isArray(grupo.contents)||!Array.isArray(coleccion))throw Error('Grupo o bolsa de partes históricas inválidos');
 for(const parte of arr(grupo.homologacionesParciales)){
   const id=idParcialHistorico(slot,grupo.legacyGroupId,parte.matrixId);
   if(parte.id!==id||!parte.key||typeof parte.textoOriginal!=='string'||!parte.textoOriginal.trim()||!arr(parte.referenciasParciales).length)throw Error('Parte histórica sin procedencia válida');
   if(coleccion.some(c=>c.id===id)||grupo.contents.includes(id))throw Error('Colisión de parte histórica: '+id);
   coleccion.push({id,component:'CUSTOM',groupId:slot,area:parte.areaAgrupamiento,
     subject:parte.contenidoOriginal?.subject||'Contenido histórico parcial',axis:parte.contenidoOriginal?.axis||'',
     text:parte.textoOriginal,origen:'pci-anterior',tipoOrigen:'equivalente-parcial',legacyGroupId:grupo.legacyGroupId,
     legacyMatrixId:parte.matrixId,partialOriginKey:parte.key,partialReferenceIds:[...parte.referenciasParciales]});
   grupo.contents.push(id);
 }
 return grupo;
}
/** Solo se evalúan descriptores reales del motor, del mapa activo y año
 * de destino. El mismo componente en otra orientación, turno, año,
 * agrupamiento oculto o texto editado no suma. Si una parte se retira,
 * la cobertura conjunta se recalcula y deja de acreditarse.
 * El contrato actual, ya verificado por hash, es la autoridad.
 */
export function conjuntosAcreditables({mapa,grupos,universo,contrato}){
 if(!obj(mapa)||!Array.isArray(grupos)||!Array.isArray(universo)||!obj(contrato))return [];
 const phase=mapa.phase2V28,custom=new Map(arr(phase?.customContents).map(c=>[c.id,c]));
 const reference=new Map(universo.map(r=>[r.id,r]));
 const approved=contrato.equivalenciasParciales||{};
 const byKey=new Map();
 for(const g of grupos){
   const stored=phase?.groups?.[g?.id];
   // No admitir descriptores de otro PCI ni copias de un grupo ajeno.
   if(!stored||g.data!==stored||!Array.isArray(stored.contents)||!Array.isArray(g.subjectIds)||!g.subjectIds.length||!g.subjectIds.every(id=>arr(mapa.placements?.[g.id]).includes(id)))continue;
   for(const p of arr(stored.homologacionesParciales)){
     const e=approved[p.key],c=custom.get(p.id);
     if(!e||e.revision?.estado!=='aprobada'||e.matrixId!==p.matrixId||!c||
       c.component!=='CUSTOM'||c.tipoOrigen!=='equivalente-parcial'||c.groupId!==g.id||c.partialOriginKey!==p.key||
       c.legacyMatrixId!==p.matrixId||c.text!==p.textoOriginal||e.textoOrigenValidado!==p.textoOriginal||!stored.contents.includes(p.id)||
       !Number.isInteger(g.year)||g.year!==Number(e.anioDestino??e.year))continue;
     const rows=byKey.get(p.key)||[];
     rows.push({g,p,e});byKey.set(p.key,rows);
   }
 }
 const out=new Set();
 for(const set of arr(contrato.conjuntosDeCobertura)){
   const ref=reference.get(set.destino);
   if(!ref||ref.component!=='FG'||ref.year!==set.anio||set.regla!=='todos-los-componentes-en-el-mismo-pci'||!arr(set.componentes).length)continue;
   const ok=set.componentes.every(key=>(byKey.get(key)||[]).some(({g,p,e})=>
     g.year===set.anio&&g.area===ref.area&&arr(e.referenceIds).includes(ref.id)&&
     arr(p.referenciasParciales).includes(ref.id)));
   if(ok)out.add(ref.id);
 }
 return [...out].sort();
}
