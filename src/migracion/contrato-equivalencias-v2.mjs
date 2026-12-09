/** Adaptador del contrato común. El catálogo y el validador son propiedad
 * de la rama de homologación. No sustituye una tabla ausente o inválida.
 * Nunca guarda, aprueba, cambia IDs ni utiliza similitud léxica.
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { matchMatrixToV2Fg, loadV2Fg } from '../integracion-curricular/catalogos.js';

const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const copy=v=>JSON.parse(JSON.stringify(v));
const noTransfer=new Set(['sin-correspondencia','incompatible-estructural','dato-corrupto']);
const transfer=new Set(['equivalente','desagregado']);
const fail=message=>{throw new Error('Equivalencias FG: '+message)};
export async function prepararContratoEquivalencias({tabla,matrixRows,v2FgRows,adapter}){
 if(!object(tabla)||tabla.schema!=='pci-equivalencias-fg/1'||tabla.ambito!=='fg-media'||!object(tabla.entradas)||
   tabla.catalogoV2?.version!=='fg-sec-aprende-v2/1'||!Array.isArray(matrixRows)||!Array.isArray(v2FgRows))
   fail('tabla o catálogos incompatibles');
 if(!adapter||['validarTabla','aEquivalenciasAprobadas','contenidosNoTransferibles','equivalenciasOtroAnio'].some(k=>typeof adapter[k]!=='function'))
   fail('adaptador de homologación no disponible');
 const valid=await adapter.validarTabla(tabla,{matrixRows,v2FgRows});
 if(valid===false||valid?.ok===false||valid?.valid===false)fail('tabla rechazada por el validador');
 const mapped=await adapter.aEquivalenciasAprobadas(tabla);
 const recover=await adapter.contenidosNoTransferibles(tabla);
 const cross=await adapter.equivalenciasOtroAnio(tabla);
 if(!object(mapped)||!Array.isArray(recover)||!Array.isArray(cross))fail('respuesta del adaptador inválida');
 const approvedMappings={},decisionesNoTransferibles={},equivalenciasOtroAnio={};
 const keyOf=e=>mappingKey(e.area,e.year,e.matrixId);
 for(const [key,entry] of Object.entries(tabla.entradas)){
   if(!object(entry)||keyOf(entry)!==key)fail('clave de origen no coincide: '+key);
   if(entry.revision?.estado!=='aprobada')continue;
   if(transfer.has(entry.decision)){
     const m=mapped[key],ids=entry.referenceIds;
     if(!object(m)||!Array.isArray(ids)||!ids.length||
       (entry.decision==='equivalente'?ids.length!==1:ids.length<2)||
       !Array.isArray(m.referenceIds)||JSON.stringify(ids)!==JSON.stringify(m.referenceIds)||
       m.referenceVersion!==tabla.catalogoV2.version||
       typeof m.reason!=='string'||m.reason.trim().length<10||
       typeof m.reviewer!=='string'||!m.reviewer.trim())
       fail('aprobación sin datos completos: '+key);
     // No basta con el esquema JSON: se comprueba la misma función que usa
     // el migrador, incluida la coincidencia de área, año, materia y versión.
     const r=matchMatrixToV2Fg({matrixRows,v2FgRows,contentId:entry.matrixId,
       level:entry.year,area:entry.area,approvedMappings:{[key]:m}});
     if(r.status!=='matched'||r.approved!==true)fail('referencias no válidas para el motor: '+key);
     approvedMappings[key]=copy(m);
   }else if(noTransfer.has(entry.decision)){
     if(!recover.some(e=>object(e)&&keyOf(e)===key&&e.decision===entry.decision))
       fail('decisión no transferible omitida por el adaptador: '+key);
     decisionesNoTransferibles[key]=copy(entry);
   }else if(entry.decision==='equivalente-otro-anio'){
     if(!cross.some(e=>object(e)&&keyOf(e)===key&&JSON.stringify(e.referenceIds)===JSON.stringify(entry.referenceIds)&&e.anioDestino===entry.anioDestino))
       fail('equivalencia de otro año omitida por el adaptador: '+key);
     const {area,year,matrixId,anioDestino,referenceIds}=entry;
     if(!Number.isInteger(anioDestino)||anioDestino===year||anioDestino<1||anioDestino>5||!Array.isArray(referenceIds)||!referenceIds.length)
       fail('año de destino inválido: '+key);
     const targetKey=mappingKey(area,anioDestino,matrixId);
     const check={status:'approved',area,year:anioDestino,matrixId,referenceIds,
       referenceVersion:tabla.catalogoV2.version,reason:entry.fundamento,reviewer:entry.revision.equipo};
     const r=matchMatrixToV2Fg({matrixRows,v2FgRows,contentId:matrixId,level:anioDestino,area,approvedMappings:{[targetKey]:check}});
     if(r.status!=='matched'||r.approved!==true)fail('destino de otro año no validado: '+key);
     equivalenciasOtroAnio[key]=copy(entry);
   }
 }
 for(const key of Object.keys(mapped))if(!Object.hasOwn(approvedMappings,key))
   fail('aprobación no autorizada en la tabla: '+key);
 return {approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio,catalogoV2:copy(tabla.catalogoV2),catalogoHistorico:copy(tabla.catalogoHistorico)};
}
/** Se valida el catálogo de referencia COMPLETO. El catálogo de pantalla
 * puede estar recortado por la orientación y no sirve para validar su hash.
 * La aplicación debe comprobar, además, cada destino en su motor efectivo.
 * Una tabla/adapter ausentes o desactualizados son un bloqueo de habilitación.
 */
export async function cargarContratoEquivalenciasFg({
 matrixRows,fetchFn=globalThis.fetch,base=new URL('../../',import.meta.url),
 importar=()=>import('../homologacion/equivalencias.mjs')
}={}){
 const raiz=new URL(base);
 const res=await fetchFn(new URL('data/homologacion/equivalencias-fg-v1.json',raiz),{cache:'no-store'});
 if(!res.ok)fail('tabla no disponible (HTTP '+res.status+')');
 const [tabla,v2FgRows,adapter]=await Promise.all([
  res.json(),loadV2Fg({fetchFn,base:new URL('data/integracion-curricular/referencia-v2',raiz).href}),
  importar()
 ]);
 return prepararContratoEquivalencias({tabla,matrixRows,v2FgRows,adapter});
}
/** Verifica los destinos contra la modalidad/orientación efectiva. No
 * sustituye un ID excluido por otro. Devuelve el motivo como recuperable
 * específico de ese PCI (no cambia la homologación central).
 */
export function filtrarContratoPorMotor(contrato,v2FgRows){
 if(!object(contrato)||!object(contrato.approvedMappings)||!object(contrato.decisionesNoTransferibles)||!Array.isArray(v2FgRows))
   fail('no se confirmó el catálogo del motor');
 const present=new Set(v2FgRows.map(x=>String(x.id)));
 const approvedMappings={},decisionesNoTransferibles=copy(contrato.decisionesNoTransferibles),equivalenciasOtroAnio={};
 for(const [key,m] of Object.entries(contrato.approvedMappings)){
  if(m.referenceIds.every(id=>present.has(String(id))))approvedMappings[key]=copy(m);
  else decisionesNoTransferibles[key]={area:m.area,year:m.year,matrixId:m.matrixId,
    decision:'incompatible-estructural',fundamento:'La orientación efectiva no dispone de todos los destinos homologados.',
    referenceIds:copy(m.referenceIds),revision:{estado:'aprobada'},alcance:'motor-efectivo'};
 }
 for(const [key,e] of Object.entries(contrato.equivalenciasOtroAnio||{})){
  if(e.referenceIds.every(id=>present.has(String(id))))equivalenciasOtroAnio[key]=copy(e);
  else decisionesNoTransferibles[key]={...copy(e),decision:'incompatible-estructural',fundamento:'El motor efectivo no dispone de todos los destinos del otro año.',alcance:'motor-efectivo'};
 }
 return {approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio};
}
