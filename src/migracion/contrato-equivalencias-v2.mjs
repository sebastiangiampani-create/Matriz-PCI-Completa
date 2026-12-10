/** Adaptador del contrato común. El catálogo y el validador son propiedad
 * de la rama de homologación. No sustituye una tabla ausente o inválida.
 * Nunca guarda, aprueba, cambia IDs ni utiliza similitud léxica.
 */
import { mappingKey } from '../integracion-curricular/homologaciones.js';
import { matchMatrixToV2Fg, loadV2Fg } from '../integracion-curricular/catalogos.js';
import { cargarBancoAtomicoTecnica } from '../tecnica/contenidos-atomicos-2026.mjs';
import { norm, claveMateria } from '../homologacion/analisis.mjs';

const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const copy=v=>JSON.parse(JSON.stringify(v));
const noTransfer=new Set(['sin-correspondencia','incompatible-estructural','dato-corrupto']);
const transfer=new Set(['equivalente','desagregado']);
const fail=message=>{throw new Error('Equivalencias FG: '+message)};
export async function prepararContratoEquivalencias({tabla,matrixRows,v2FgRows,adapter}){
 if(!object(tabla)||tabla.schema!=='pci-equivalencias-fg/1'||tabla.ambito!=='fg-media'||!object(tabla.entradas)||
   tabla.catalogoV2?.version!=='fg-sec-aprende-v2/1'||!Array.isArray(matrixRows)||!Array.isArray(v2FgRows))
   fail('tabla o catálogos incompatibles');
 if(!adapter||['validarTabla','aEquivalenciasAprobadas','contenidosNoTransferibles','equivalenciasOtroAnio','equivalenciasParciales','conjuntosDeCobertura'].some(k=>typeof adapter[k]!=='function'))
   fail('adaptador de homologación no disponible');
 const valid=await adapter.validarTabla(tabla,{matrixRows,v2FgRows});
 if(valid===false||valid?.ok===false||valid?.valid===false)fail('tabla rechazada por el validador');
 const mapped=await adapter.aEquivalenciasAprobadas(tabla);
 const recover=await adapter.contenidosNoTransferibles(tabla);
 const cross=await adapter.equivalenciasOtroAnio(tabla);
 const partial=await adapter.equivalenciasParciales(tabla);
 const sets=await adapter.conjuntosDeCobertura(tabla,{matrixRows,v2FgRows});
 if(!object(mapped)||![recover,cross,partial,sets].every(Array.isArray))fail('respuesta del adaptador inválida');
 const approvedMappings={},decisionesNoTransferibles={},equivalenciasOtroAnio={},equivalenciasParciales={};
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
   }else if(entry.decision==='equivalente-parcial'){
     if(!partial.some(e=>object(e)&&keyOf(e)===key&&JSON.stringify(e)===JSON.stringify(entry)))fail('equivalencia parcial omitida por el adaptador: '+key);
     const destYear=entry.anioDestino??entry.year,ids=entry.referenceIds,complete=entry.destinosCompletos??[];
     if(!Number.isInteger(destYear)||destYear<1||destYear>5||!Array.isArray(ids)||!ids.length||!Array.isArray(complete)||complete.length>=ids.length||new Set(complete).size!==complete.length||complete.some(id=>!ids.includes(id)))fail('alcance parcial inválido: '+key);
     const targetKey=mappingKey(entry.area,destYear,entry.matrixId);
     const m={status:'approved',area:entry.area,year:destYear,matrixId:entry.matrixId,referenceIds:ids,referenceVersion:tabla.catalogoV2.version,reason:entry.fundamento,reviewer:entry.revision.equipo};
     const r=matchMatrixToV2Fg({matrixRows,v2FgRows,contentId:entry.matrixId,level:destYear,area:entry.area,approvedMappings:{[targetKey]:m}});
     if(r.status!=='matched'||r.approved!==true)fail('destinos parciales no válidos: '+key);
     equivalenciasParciales[key]={...copy(entry),textoOrigenValidado:matrixRows.find(r=>String(r.id)===entry.matrixId).text};
   }else fail('decisión aprobada no reconocida: '+key+' / '+entry.decision);
 }
 for(const key of Object.keys(mapped))if(!Object.hasOwn(approvedMappings,key))
   fail('aprobación no autorizada en la tabla: '+key);
 for(const e of partial)if(!Object.hasOwn(equivalenciasParciales,keyOf(e)))fail('parcial no autorizada en la tabla');
 for(const e of cross)if(!Object.hasOwn(equivalenciasOtroAnio,keyOf(e)))fail('otro año no autorizado en la tabla');
 for(const e of recover)if(!Object.hasOwn(decisionesNoTransferibles,keyOf(e)))fail('decisión negativa no autorizada en la tabla');
 const seen=new Set();
 for(const set of sets){
   if(!object(set)||set.regla!=='todos-los-componentes-en-el-mismo-pci'||!Array.isArray(set.componentes)||!set.componentes.length||new Set(set.componentes).size!==set.componentes.length||seen.has(set.destino)||!v2FgRows.some(r=>r.id===set.destino&&r.year===set.anio)||set.componentes.some(k=>!equivalenciasParciales[k]?.referenceIds.includes(set.destino)||(equivalenciasParciales[k].anioDestino??equivalenciasParciales[k].year)!==set.anio))fail('conjunto de cobertura inválido');
   seen.add(set.destino);
 }
 return {approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio,equivalenciasParciales,conjuntosDeCobertura:copy(sets),catalogoV2:copy(tabla.catalogoV2),catalogoHistorico:copy(tabla.catalogoHistorico)};
}
/** Se valida el catálogo de referencia COMPLETO. El catálogo de pantalla
 * puede estar recortado por la orientación y no sirve para validar su hash.
 * La aplicación debe comprobar, además, cada destino en su motor efectivo.
 * Una tabla/adapter ausentes o desactualizados son un bloqueo de habilitación.
 */
export async function cargarContratoEquivalenciasFg({
 matrixRows,legacyState=null,fetchFn=globalThis.fetch,base=new URL('../../',import.meta.url),
 importar=()=>import('../homologacion/equivalencias.mjs'),
 importarAmbitos=()=>import('../homologacion/equivalencias-ambitos.mjs')
}={}){
 const raiz=new URL(base);
 const res=await fetchFn(new URL('data/homologacion/equivalencias-fg-v1.json',raiz),{cache:'no-store'});
 if(!res.ok)fail('tabla no disponible (HTTP '+res.status+')');
 const [tabla,v2FgRows,adapter]=await Promise.all([
  res.json(),loadV2Fg({fetchFn,base:new URL('data/integracion-curricular/referencia-v2',raiz).href}),
  importar()
 ]);
 const contrato=await prepararContratoEquivalencias({tabla,matrixRows,v2FgRows,adapter});
 const ids=Object.values(legacyState?.areas||{}).flatMap(a=>Array.isArray(a?.groups)?a.groups:[]).flatMap(g=>Array.isArray(g?.items)?g.items:[]).map(String);
 contrato.historicosAmbito={};contrato.decisionesAmbito={};
 const readJson=async path=>{const r=await fetchFn(new URL(path,raiz),{cache:'no-store'});if(!r.ok)fail('no se pudo cargar '+path);return r.json();};
 for(const ambito of ['tutoria','tecnica']){
  const prefix=ambito==='tutoria'?'tutoria-':'tec-';
  if(!ids.some(id=>id.startsWith(prefix)))continue;
  const [t,historicoRows,am]=await Promise.all([readJson('data/homologacion/equivalencias-'+ambito+'-v1.json'),ambito==='tutoria'?readJson('data/tutoria.json'):cargarBancoAtomicoTecnica({fetcher:fetchFn,base:new URL('tecnica/data/',raiz).href}),importarAmbitos()]);
  const a=await prepararContratoAmbito({tabla:t,ambito,historicoRows,destinoRows:v2FgRows,adapter:am});
  contrato.historicosAmbito[ambito]=a.historicoRows;
  for(const [key,e] of Object.entries(a.decisiones)){if(Object.hasOwn(contrato.decisionesAmbito,key))fail('colisión de ámbitos: '+key);contrato.decisionesAmbito[key]=e;}
 }
 return contrato;
}
/** Verifica los destinos contra la modalidad/orientación efectiva. No
 * sustituye un ID excluido por otro. Devuelve el motivo como recuperable
 * específico de ese PCI (no cambia la homologación central).
 */
export function filtrarContratoPorMotor(contrato,v2FgRows){
 if(!object(contrato)||!object(contrato.approvedMappings)||!object(contrato.decisionesNoTransferibles)||!Array.isArray(v2FgRows))
   fail('no se confirmó el catálogo del motor');
 const present=new Set(v2FgRows.map(x=>String(x.id)));
 const approvedMappings={},decisionesNoTransferibles=copy(contrato.decisionesNoTransferibles),equivalenciasOtroAnio={},equivalenciasParciales={},decisionesAmbito={};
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
 for(const [key,e] of Object.entries(contrato.equivalenciasParciales||{})){
  if(e.referenceIds.every(id=>present.has(String(id))))equivalenciasParciales[key]=copy(e);
  else decisionesNoTransferibles[key]={...copy(e),decision:'incompatible-estructural',fundamento:'El motor efectivo no dispone de todos los destinos parciales.',alcance:'motor-efectivo'};
 }
 for(const [key,e] of Object.entries(contrato.decisionesAmbito||{})){
  decisionesAmbito[key]=e.referenceIds.every(id=>present.has(String(id)))?copy(e):{...copy(e),decision:'incompatible-estructural',referenceIds:[],fundamento:'El motor efectivo no dispone de todos los destinos del ámbito.',alcance:'motor-efectivo'};
 }
 return {approvedMappings,decisionesNoTransferibles,equivalenciasOtroAnio,equivalenciasParciales,conjuntosDeCobertura:copy((contrato.conjuntosDeCobertura||[]).filter(c=>present.has(c.destino)&&c.componentes.every(k=>Object.hasOwn(equivalenciasParciales,k)))),historicosAmbito:copy(contrato.historicosAmbito||{}),decisionesAmbito};
}

/** Los ámbitos tienen origen propio. Nunca se introducen sus IDs en
 * approvedMappings de Matriz FG. Se valida la tabla completa y cada destino. */
export async function prepararContratoAmbito({tabla,ambito,historicoRows,destinoRows,adapter}){
 if(!['tutoria','tecnica'].includes(ambito)||tabla?.schema!=='pci-equivalencias-ambito/1'||tabla.ambito!==ambito||!object(tabla.entradas)||!Array.isArray(historicoRows)||!Array.isArray(destinoRows))fail('ámbito incompatible');
 const methods=['validarTablaAmbito','aEquivalenciasAprobadasAmbito','contenidosNoTransferiblesAmbito','equivalenciasOtroAnioAmbito','equivalenciasParcialesAmbito'];
 if(methods.some(k=>typeof adapter?.[k]!=='function'))fail('adaptador de ámbito incompleto');
 const valid=await adapter.validarTablaAmbito(tabla,{historicoRows,destinoRows});
 if(valid?.ok!==true)fail('tabla de ámbito rechazada');
 const maps=await adapter.aEquivalenciasAprobadasAmbito(tabla),neg=await adapter.contenidosNoTransferiblesAmbito(tabla),cross=await adapter.equivalenciasOtroAnioAmbito(tabla),partial=await adapter.equivalenciasParcialesAmbito(tabla);
 if(!object(maps)||![neg,cross,partial].every(Array.isArray))fail('salida de ámbito inválida');
 const byKey=e=>mappingKey(e.area,e.year,e.matrixId),decisiones={};
 const source=new Map(historicoRows.map(r=>[String(r.id),r]));
 if(source.size!==historicoRows.length)fail('IDs de origen repetidos en ámbito '+ambito);
 const target=new Map(destinoRows.map(r=>[String(r.id),r]));
 for(const [key,e] of Object.entries(tabla.entradas)){
   if(byKey(e)!==key||!source.has(e.matrixId)||!e.matrixId.startsWith(ambito==='tutoria'?'tutoria-':'tec-'))fail('origen de ámbito inválido');
   if(e.revision?.estado!=='aprobada')continue;
   const list=transfer.has(e.decision)?Object.values(maps):noTransfer.has(e.decision)?neg:e.decision==='equivalente-otro-anio'?cross:e.decision==='equivalente-parcial'?partial:null;
   if(!list||!list.some(x=>byKey(x)===key&&JSON.stringify(x.referenceIds)===JSON.stringify(e.referenceIds)))fail('decisión aprobada de ámbito no reconocida: '+key);
   const out={...copy(e),ambito};
   if(!noTransfer.has(e.decision)&&!resolverEquivalenciaAmbito(out,source.get(e.matrixId),destinoRows))fail('destino de ámbito incompatible: '+key);
   decisiones[key]=out;
 }
 for(const e of [...Object.values(maps),...neg,...cross,...partial])if(!Object.hasOwn(decisiones,byKey(e)))fail('decisión de ámbito no autorizada');
 return {historicoRows:copy(historicoRows),decisiones};
}
/** Resuelve una decisión aprobada contra el catálogo efectivo FG de Media.
 * No usa matchMatrixToV2Fg, porque el origen pertenece a otro banco. */
export function resolverEquivalenciaAmbito(e,original,destinoRows){
 if(!object(e)||!object(original)||e.revision?.estado!=='aprobada'||!['tutoria','tecnica'].includes(e.ambito)||String(original.id)!==e.matrixId||norm(original.area)!==norm(e.area)||!Array.isArray(e.referenceIds)||!e.referenceIds.length||new Set(e.referenceIds).size!==e.referenceIds.length)return null;
 if(!['equivalente','desagregado','equivalente-otro-anio','equivalente-parcial'].includes(e.decision))return null;
 if(e.decision==='equivalente'&&e.referenceIds.length!==1||e.decision==='desagregado'&&e.referenceIds.length<2)return null;
 const destYear=e.anioDestino??e.year,full=e.destinosCompletos??[];
 if(!Number.isInteger(destYear)||destYear<1||destYear>5||e.decision==='equivalente-otro-anio'&&destYear===e.year||e.decision!=='equivalente-otro-anio'&&e.decision!=='equivalente-parcial'&&e.anioDestino!==undefined||!Array.isArray(full)||new Set(full).size!==full.length||full.some(id=>!e.referenceIds.includes(id))||e.decision==='equivalente-parcial'&&full.length>=e.referenceIds.length||e.decision!=='equivalente-parcial'&&e.destinosCompletos!==undefined)return null;
 const byId=new Map(destinoRows.map(r=>[String(r.id),r])),refs=e.referenceIds.map(id=>byId.get(id));
 const expectedArea=e.ambito==='tutoria'?'Otros formatos pedagógicos':original.area;
 if(refs.some(r=>!r||r.year!==destYear||norm(r.area)!==norm(expectedArea)||claveMateria(r.subject)!==claveMateria(original.subject)))return null;
 return {year:destYear,references:refs,completos:e.decision==='equivalente-parcial'?refs.filter(r=>full.includes(r.id)):refs};
}
