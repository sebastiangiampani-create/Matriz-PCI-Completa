/** Conciliación incremental del histórico, independiente del motor. No guarda,
 * no borra ni cambia identificadores. Las incorporaciones se hacen explícitas
 * por grupo y SOLO sobre un mapa con materias compatibles ya configuradas.
 * Toda diferencia, incluso incompatible, ambigua o retirada, es exportable.
 */
import { aplicarMigracionEnEstadoV2 } from './aplicar-en-v2.mjs';
import { groupHasWork } from '../vinculos-historicos.mjs';
import { revisarPropiosLegado } from './contenidos-propios-v2.mjs';
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const arr=x=>Array.isArray(x)?x:[];
const clone=x=>structuredClone(x);
const clean=x=>String(x??'').trim();
const ord=x=>Array.isArray(x)?x.map(ord):obj(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,ord(x[k])])):x;
export const canon=x=>JSON.stringify(ord(x));
const eq=(a,b)=>canon(a)===canon(b);
const set=x=>new Set(arr(x).map(String));
const sameSet=(a,b)=>{const x=set(a),y=set(b);return x.size===y.size&&[...x].every(v=>y.has(v));};
const key=(area,id,level)=>JSON.stringify([area,clean(id),clean(level)]);
const simple=(area,id)=>JSON.stringify([area,clean(id)]);
const fieldNames=['name','objectives','synopsis','context','practice'];
const textFields={name:['name'],objectives:['objectives','objective'],synopsis:['synopsis','summary'],context:['context','problemContext'],practice:['practice','practiceAxis']};
const val=(g,k)=>textFields[k].map(x=>g?.[x]).find(x=>x!==undefined&&x!==null)??'';
const nonblank=v=>typeof v==='string'&&!!v.trim();
const planData=p=>{
 if(!obj(p))return p;
 const {number,autoNameSource,updatedAt,origen,legacyGroupId,autoName,name,...rest}=p;
 return {...rest,...(autoName===true?{}:{name:name??''})};
};
const hasValue=v=>v==null||v===false?false:typeof v==='string'?!!v.trim():Array.isArray(v)?v.some(hasValue):obj(v)?Object.values(v).some(hasValue):true;
const planEmpty=p=>!p||obj(p)&&!hasValue(planData(p));
function index(state){
 const map=new Map(),byId=new Map(),invalid=[];
 if(!obj(state?.areas)){invalid.push({motivo:'Áreas ausentes o inválidas',original:clone(state)});return {map,byId,invalid};}
 for(const [area,section] of Object.entries(state.areas)){
  if(!obj(section)||!Array.isArray(section.groups)){invalid.push({area,motivo:'Área con estructura desconocida',original:clone(section)});continue;}
  for(const [position,g] of section.groups.entries()){
   if(!obj(g)||!clean(g.id)||!clean(g.level??g.year)){
    invalid.push({area,position,motivo:'Agrupamiento sin identidad inequívoca',original:clone(g)});continue;
   }
   const k=key(area,g.id,g.level??g.year),s=simple(area,g.id);
   (map.get(k)||map.set(k,[]).get(k)).push(g);
   (byId.get(s)||byId.set(s,[]).get(s)).push(k);
  }
 }
 return {map,byId,invalid};
}
export function compararHistorico(base,vigente){
 const b=index(base),v=index(vigente),rows=[];
 for(const k of new Set([...b.map.keys(),...v.map.keys()])){
  const [area,id,level]=JSON.parse(k),antes=b.map.get(k)||[],ahora=v.map.get(k)||[];
  const ambiguous=antes.length>1||ahora.length>1||(b.byId.get(simple(area,id))||[]).length>1||(v.byId.get(simple(area,id))||[]).length>1;
  const a=antes[0],n=ahora[0],old=set(a?.items),cur=set(n?.items);
  const changed=!eq(antes,ahora);
  rows.push({key:k,area,id,level,antes:clone(antes),ahora:clone(ahora),
   ambiguous,changed,withWork:antes.some(groupHasWork)||ahora.some(groupHasWork),
   added:[...cur].filter(x=>!old.has(x)),removed:[...old].filter(x=>!cur.has(x)),
   kind:ambiguous?'identidad-ambigua':!antes.length?'nuevo':!ahora.length?'retirado':changed?'modificado':'sin-cambios'});
 }
 return {rows,invalid:[...b.invalid.map(x=>({...x,origen:'resguardo'})),...v.invalid.map(x=>({...x,origen:'vigente'}))],
  profileChanged:base?.profile!==vigente?.profile,
  changes:rows.filter(r=>r.changed).length,
  added:rows.reduce((n,r)=>n+r.added.length,0),removed:rows.reduce((n,r)=>n+r.removed.length,0)};
}
/** Se excluyen por completo las identidades ambiguas. La formación orientada
 * y técnica específica no se homologa contra el catálogo FG. Sin asignación
 * explícita sólo se admite continuidad de la única modalidad/PCI compatible.
 */
export function fuenteConciliable({base,vigente,links,pci,pcis}){
 const diff=compararHistorico(base,vigente);
 const excluded=new Map(),allowed=new Set(),areas={};
 const single=arr(pcis).length===1&&pcis[0]?.pci_id===pci?.pci_id;
 const compatible=pci?.model==='comun'&&vigente?.profile==='comun';
 const assignments=arr(links?.assignments);
 for(const r of diff.rows){
  const a=assignments.filter(x=>simple(x.area,x.id)===simple(r.area,r.id));
  const explicit=!!links&&a.length===1&&a[0].kind==='general'&&['comun','tecnica'].includes(pci?.model)&&
   (a[0].mode==='all'||arr(a[0].pci_ids).includes(pci?.pci_id));
  let motivo='';
  if(pci?.model==='ba15')motivo='BA +15: equivalencia explícita pendiente';
  else if(diff.profileChanged)motivo='La modalidad de origen cambió; revisar';
  else if(r.ambiguous)motivo='ID de agrupamiento ambiguo; no se traslada';
  else if(!r.ahora.length)motivo='Retiro de origen: no se elimina en V2';
  else if(!explicit&&!(links==null&&single&&compatible))motivo='Sin vínculo FG inequívoco a este PCI';
  if(motivo){excluded.set(r.key,motivo);continue;}
  allowed.add(r.key);
  (areas[r.area]||= {groups:[]}).groups.push(clone(r.ahora[0]));
 }
 return {diff,allowed,excluded,state:{...clone(vigente),areas}};
}
function groupEmpty(g){
 if(g==null)return true;
 if(!obj(g))return false;
 const {contents,plansBimestrales,...rest}=g;
 // Ignoramos únicamente estructuras de plantilla explícitamente vacías.
 return Array.isArray(contents??[])&&!arr(contents).length&&
  Array.isArray(plansBimestrales??[])&&arr(plansBimestrales).every(planEmpty)&&!hasValue(rest);
}
function locate(groups,r){
 return Object.entries(groups||{}).filter(([,g])=>g?.legacyGroupId!=null&&
  clean(g.legacyGroupId)===r.id&&clean(g.grupoOriginal?.level??g.grupoOriginal?.year)===r.level);
}
function sourceHasDuplicate(g){
 return !Array.isArray(g?.items)||(g.customItems!==undefined&&!Array.isArray(g.customItems))||
  new Set(arr(g?.customItems).map(x=>clean(x?.id))).size!==arr(g?.customItems).length||
  (g.plansBimestrales!==undefined&&!Array.isArray(g.plansBimestrales))||
  new Set(arr(g?.plansBimestrales).map(x=>clean(x?.number))).size!==arr(g?.plansBimestrales).length;
}
const ledgerKey=(r,slot,kind,id)=>JSON.stringify([r.key,slot,kind,id]);
/** Se evalúa sobre estado actual; no se remueve el marcador inicial ni se
 * modifica la composición. Las celdas sin materias compatibles quedan pendientes.
 * Si el usuario modificó un contenido, texto o plan de V2, no se sustituye.
 */
export function prepararConciliacion({base,vigente,links,pci,pcis,estado,propuesta,sourceUpdatedAt,slotPermitido=()=>true}){
 if(!obj(estado?.maps?.[estado.active]))throw Error('Mapa activo inválido');
 if(!nonblank(sourceUpdatedAt))throw Error('Falta revisión del origen histórico');
 const {diff,allowed,excluded}=fuenteConciliable({base,vigente,links,pci,pcis});
 const map=estado.maps[estado.active],phase=map.phase2V28||{},target=phase.groups||{},custom=arr(phase.customContents);
 if(!obj(target)||(phase.customContents!==undefined&&!Array.isArray(phase.customContents)))throw Error('Desarrollo V2 con estructura desconocida; revisión manual');
 const ledger=map.conciliacionLegadoV1?.acciones||{};
 const rows=[],operations=[];
 let proposedMap=null;
 if(propuesta&&obj(propuesta.groups)&&Object.keys(propuesta.groups).length){
  proposedMap=aplicarMigracionEnEstadoV2({active:estado.active,maps:{}},{...propuesta,fecha:'2000-01-01T00:00:00Z'}).maps[estado.active];
 }
 for(const r of diff.rows){
  if(!r.changed&&!r.withWork)continue;
  const row={...r,estado:'sin-cambios',motivos:[],acciones:[]};rows.push(row);
  if(!allowed.has(r.key)){
   row.estado='pendiente';row.motivos.push(excluded.get(r.key)||'Sin destino compatible');continue;
  }
  if(!r.changed)continue;
  row.estado='pendiente';
  const old=r.antes[0],live=r.ahora[0];
  if(sourceHasDuplicate(live)){row.motivos.push('Contenidos propios o planes con identidad/estructura dudosa');continue;}
  const dest=locate(proposedMap?.phase2V28?.groups,r).filter(([,g])=>eq(g.grupoOriginal,live));
  if(dest.length!==1){row.motivos.push('No hay una ubicación homologada única');continue;}
  const [slot,proposed]=dest[0],existing=target[slot],currentLocations=locate(target,r);
  row.slot=slot;
  if(!slotPermitido(slot)){row.motivos.push('Espacio no disponible para edición');continue;}
  if(propuesta.socialOption!=null&&/^social[AB]-c[56]$/.test(slot)&&propuesta.socialOption!==(map.socialOption||'A')){
   row.motivos.push('La alternativa de Sociales requiere revisión');continue;
  }
  const required=arr(proposedMap.placements[slot]),placed=arr(map.placements?.[slot]);
  if(!required.length||required.some(id=>!placed.includes(id))||!placed.length){
   row.motivos.push('Configurá primero las materias compatibles del espacio en el mapa; no se altera la composición');continue;
  }
  if(currentLocations.length>1||currentLocations.length===1&&currentLocations[0][0]!==slot){
   row.motivos.push('El agrupamiento ya existe en otro espacio o en más de uno; revisar traslado');continue;
  }
  const fresh=currentLocations.length===0;
  if(fresh&&(!groupEmpty(existing)||custom.some(c=>c.groupId===slot))){
   row.motivos.push('El espacio tiene desarrollo propio de V2; se conserva intacto');continue;
  }
  if(fresh&&old&&groupHasWork(old)){row.motivos.push('El grupo inicial tenía trabajo pero no está incorporado; requiere decisión explícita de ubicación');continue;}
  if(!fresh&&(!eq(existing.grupoOriginal,old)&&!eq(existing.grupoOriginal,live))){
   row.motivos.push('El original guardado no coincide con la procedencia revisada');continue;
  }
  if(!fresh&&!Array.isArray(existing.contents)){row.motivos.push('Asignaciones V2 con estructura desconocida');continue;}
  if(fresh){
   const opId=ledgerKey(r,slot,'grupo',r.id);
   if(Object.hasOwn(ledger,opId)){row.motivos.push('Grupo ya incorporado anteriormente; no se repone sin revisión');continue;}
   const safe=clone(proposed);
   const unresolved=arr(safe.plansBimestrales).some(p=>arr(p?.contentIds).some(x=>!arr(safe.contents).includes(x)));
   // El original contiene todos los planes, incluso los que requieren homologación.
   if(unresolved){safe.plansBimestrales=[];row.motivos.push('Planes con selecciones no homologadas: conservados en el original, revisar');}
   const customRows=arr(proposedMap.phase2V28.customContents).filter(c=>c.groupId===slot&&arr(safe.contents).includes(c.id));
   if(customRows.some(c=>custom.some(x=>x.id===c.id))){row.motivos.push('Colisión de contenido propio o parcial; no se incorpora el grupo');continue;}
   operations.push({id:opId,rowKey:r.key,slot,type:'grupo',group:safe,customRows:clone(customRows)});
   row.acciones.push({id:opId,label:'Incorporar agrupamiento en espacio vacío'});
   row.estado='aplicable';
  }else{
   const additions=new Set(r.added),priorMap=existing.origenesContenido||{};
   const add=(type,id,data,label)=>{
    const opId=ledgerKey(r,slot,type,id);
    if(Object.hasOwn(ledger,opId)){row.motivos.push('Ya se procesó '+label+'; no se repone automáticamente');return;}
    operations.push({id:opId,rowKey:r.key,slot,type,...data});
    row.acciones.push({id:opId,label});
   };
   const mapped=new Set();
   for(const [v2Id,ids] of Object.entries(proposed.origenesContenido||{})){
    const origins=arr(ids).filter(x=>additions.has(String(x)));
    for(const x of origins)mapped.add(String(x));
    if(!origins.length)continue;
    if(!existing.contents.includes(v2Id)&&Object.hasOwn(priorMap,v2Id)){
     row.motivos.push('Contenido ya conocido pero retirado en V2: '+v2Id);continue;
    }
    for(const origin of origins){
     if(existing.contents.includes(v2Id)&&arr(priorMap[v2Id]).includes(origin))continue;
     add('contenido',JSON.stringify([v2Id,origin]),{v2Id,origin},'Incorporar '+origin+' → '+v2Id);
    }
   }
   for(const p of arr(proposed.homologacionesParciales).filter(p=>additions.has(String(p.matrixId)))){
    mapped.add(String(p.matrixId));
    const c=arr(proposedMap.phase2V28.customContents).find(x=>x.id===p.id&&x.groupId===slot);
    if(!c||custom.some(x=>x.id===p.id)||existing.contents.includes(p.id)||arr(existing.homologacionesParciales).some(x=>x.key===p.key)){
      row.motivos.push('Parte histórica ya existente o con identidad dudosa: '+p.matrixId);continue;
    }
    add('parcial',p.matrixId,{row:clone(c),parte:clone(p)},'Conservar parte histórica '+p.matrixId+' sin acreditarla completa');
   }
   for(const id of r.added.filter(x=>!mapped.has(x)))row.motivos.push('Sin homologación directa: '+id);
   for(const field of fieldNames){
    const before=val(old,field),after=val(live,field);
    if(eq(before,after)||eq(existing[field],after))continue;
    if(nonblank(after)&&eq(existing[field]??'',before))add('texto',field,{field,value:after},'Actualizar '+field+' no modificado en V2');
    else row.motivos.push('Cambio de '+field+' requiere revisión; no se sobrescribe');
   }
   // Contenidos propios nuevos: ejecutar el mismo recuperador sobre una copia
   // temporal del grupo con el origen vigente; conservar grupoOriginal real.
   const oldOwn=new Map(arr(old?.customItems).map(x=>[clean(x?.id),x]));
   const newOwn=arr(live.customItems).filter(x=>!oldOwn.has(clean(x?.id)));
   for(const own of arr(live.customItems))if(oldOwn.has(clean(own?.id))&&!eq(oldOwn.get(clean(own.id)),own))row.motivos.push('Contenido propio editado en origen: '+clean(own.id));
   if(newOwn.length){
    const tmp=clone(estado),tg=tmp.maps[tmp.active].phase2V28.groups[slot];
    tg.grupoOriginal={...clone(live),customItems:clone(newOwn)};
    const review=revisarPropiosLegado(tmp,{slotPermitido:s=>s===slot});
    for(const x of review.available.filter(x=>x.slot===slot))add('propio',x.legacyCustomId,{row:x.row},'Recuperar contenido propio '+x.legacyCustomId);
    for(const x of review.pending.filter(x=>x.slot===slot))row.motivos.push(x.motivo);
   }
   // Los planes nunca se sustituyen si tienen desarrollo en V2. El plan
   // vigente completo sigue disponible en el informe aunque no sea aplicable.
   const oldPlans=new Map(arr(old?.plansBimestrales).map(p=>[clean(p?.number),p]));
   const targetPlans=arr(existing.plansBimestrales);
   for(const plan of arr(proposed.plansBimestrales)){
    const n=Number(plan.number),src=arr(live.plansBimestrales).find(p=>Number(p.number)===n);
    if(!Number.isSafeInteger(n)||n<1||n>(/-n\d+$/.test(slot)?4:2)||!src){row.motivos.push('Numeración de plan incompatible');continue;}
    if(eq(oldPlans.get(String(n)),src)||planEmpty(src))continue;
    const matches=targetPlans.filter(p=>Number(p?.number)===n);
    if(matches.length>1){row.motivos.push('Planes duplicados en V2: '+n);continue;}
    const prev=matches[0];
    if(eq(planData(prev),planData(plan)))continue;
    if(planEmpty(prev)&&!arr(plan.contentIds).some(x=>!existing.contents.includes(x))){
     add('plan',String(n),{number:n,plan:clone(plan)},'Incorporar plan '+n+' en plantilla vacía');
    }else row.motivos.push('Plan '+n+' con desarrollo o selecciones pendientes; no se sobrescribe');
   }
   if(row.acciones.length)row.estado='aplicable';
  }
  if(r.removed.length)row.motivos.push('Bajas/movimientos de origen: '+r.removed.join(', ')+'; no se eliminan en V2');
  const liveOwn=set(arr(live.customItems).map(x=>x?.id));
  if(arr(old?.customItems).some(x=>!liveOwn.has(String(x?.id))))row.motivos.push('Contenidos propios retirados en origen: revisión sin borrado.');
  if(arr(old?.plansBimestrales).some(p=>!arr(live.plansBimestrales).some(q=>Number(q?.number)===Number(p?.number))))row.motivos.push('Planes retirados en origen: revisión sin borrado.');
  if(row.estado==='pendiente'&&!row.motivos.length)row.motivos.push('Sin incorporación automática segura; revisar diferencias completas');
 }
 return {schema:'pci-conciliacion-legado/1',sourceUpdatedAt,rows,invalid:diff.invalid,
  summary:{changes:diff.changes,added:diff.added,removed:diff.removed,actions:operations.length,
   pending:rows.filter(r=>r.estado==='pendiente'||r.motivos.length).length},
  operations,propuestaPendiente:clone(propuesta?.pendientes||[]),sinUbicar:clone(propuesta?.sinUbicar||[]),
  snapshot:{source:canon(vigente),links:canon(links??null),state:canon(estado)}};
}
export function aplicarConciliacion({estado,revision,selectedIds,sourceUpdatedAt,vigente,links}){
 if(revision?.schema!=='pci-conciliacion-legado/1'||revision.sourceUpdatedAt!==sourceUpdatedAt||
  revision.snapshot.source!==canon(vigente)||revision.snapshot.links!==canon(links??null)||revision.snapshot.state!==canon(estado))
  throw Error('El origen, los vínculos o el PCI cambiaron. Volvé a revisar; no se aplicó nada.');
 const ids=new Set(arr(selectedIds)),ops=revision.operations.filter(x=>ids.has(x.id));
 if(!ids.size||ops.length!==ids.size)throw Error('Selección de conciliación inválida');
 const next=clone(estado),map=next.maps[next.active];
 map.phase2V28??={groups:{}};
 const phase=map.phase2V28;phase.groups??={};
 map.conciliacionLegadoV1??={version:1,acciones:{}};
 const ledger=map.conciliacionLegadoV1.acciones;
 phase.customContents??=[];
 for(const op of ops){
  if(Object.hasOwn(ledger,op.id))throw Error('Operación ya aplicada');
  let g=phase.groups[op.slot];
  if(op.type==='grupo'){
   for(const c of arr(op.customRows)){
    if(c.groupId!==op.slot||!arr(op.group.contents).includes(c.id)||phase.customContents.some(x=>x.id===c.id))throw Error('Contenido propio/parte de grupo inconsistente');
    phase.customContents.push(clone(c));
   }
   phase.groups[op.slot]=clone(op.group);
  }
  else if(op.type==='contenido'){
   if(!g.contents.includes(op.v2Id))g.contents.push(op.v2Id);
   g.origenesContenido??={};g.origenesContenido[op.v2Id]??=[];
   if(!g.origenesContenido[op.v2Id].includes(op.origin))g.origenesContenido[op.v2Id].push(op.origin);
  }else if(op.type==='parcial'){
   if(op.row.groupId!==op.slot||op.row.id!==op.parte.id||phase.customContents.some(c=>c.id===op.row.id)||g.contents.includes(op.row.id)||arr(g.homologacionesParciales).some(p=>p.key===op.parte.key))throw Error('Parte histórica duplicada o ajena');
   phase.customContents.push(clone(op.row));g.contents.push(op.row.id);g.homologacionesParciales??=[];g.homologacionesParciales.push(clone(op.parte));
  }else if(op.type==='texto'){g[op.field]=op.value;}
  else if(op.type==='propio'){if(phase.customContents.some(c=>c.id===op.row.id))throw Error('Contenido propio duplicado');phase.customContents.push(clone(op.row));g.contents.push(op.row.id);}
  else if(op.type==='plan'){
   g.plansBimestrales??=[];
   const i=g.plansBimestrales.findIndex(p=>Number(p.number)===op.number);
   if(i<0)g.plansBimestrales.push(clone(op.plan));else g.plansBimestrales[i]=clone(op.plan);
  }else throw Error('Operación desconocida');
  ledger[op.id]={sourceUpdatedAt,type:op.type,slot:op.slot};
 }
 return {estadoV2:next,added:ops.length};
}
