/** Recuperación conservadora de contenidos propios en grupos históricos ya
 * incorporados. No altera IDs oficiales, el original, ni selecciona saberes
 * en planes por inferencia. La operación es explícita para PCI ya aceptados.
 */
const list=v=>Array.isArray(v)?v:[];
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const enc=v=>encodeURIComponent(String(v));
const text=v=>typeof v==='string'?v.trim():'';
const areaOf=(slot,areasPorSlot)=>{
 if(areasPorSlot&&Object.hasOwn(areasPorSlot,slot)&&text(areasPorSlot[slot]))return areasPorSlot[slot];
 const k=String(slot).replace(/-(c|n)\d+$/,'');
 if(k==='otros'||k.startsWith('otherSpace_'))return 'Otros formatos pedagógicos';
 return ({lengua:'Lengua y Literatura',matematica:'Matemática',adicional:'Lenguas Adicionales',naturales:'Ciencias Naturales',socialA:'Ciencias Sociales',socialB:'Ciencias Sociales',artes:'Artes',tecnologias:'Tecnologías',ef:'Educación Física',foN3:'Formación Orientada',foN4:'Formación Orientada',foLab5:'Formación Orientada',foTaller5:'Formación Orientada',proyecto:'Formación Orientada'})[k]||null;
};
export function revisarPropiosLegado(estado,{slotPermitido=()=>true,areasPorSlot=null}={}){
 const map=estado?.maps?.[estado?.active],phase=map?.phase2V28,groups=phase?.groups;
 const custom=list(phase?.customContents),existing=new Map(custom.map(c=>[String(c?.id),c]));
 const available=[],pending=[],preserved=[];
 if(!object(groups))return {available,pending,preserved};
 for(const [slot,g] of Object.entries(groups)){
  if(g?.origen!=='pci-anterior'||g.legacyGroupId==null)continue;
  const area=areaOf(slot,areasPorSlot);
  const items=list(g.grupoOriginal?.customItems);
  const multiplicity=new Map();
  for(const item of items){const k=String(item?.id??'');multiplicity.set(k,(multiplicity.get(k)||0)+1);}
  for(const item of items){
   const originalId=String(item?.id??''),legacyGroupId=String(g.legacyGroupId);
   const ref={slot,legacyGroupId,legacyCustomId:originalId};
   if(!object(item)||!originalId||!text(item.text)||multiplicity.get(originalId)!==1){
    pending.push({...ref,motivo:'Contenido propio con ID/texto ausente o duplicado. Conservar el original para revisión.'});continue;
   }
   // No adivinar materia ni llevar a una fila no habilitada.
   if(!area||!slotPermitido(slot,area)){pending.push({...ref,motivo:'El espacio necesita verificar su ubicación o permiso de edición.'});continue;}
   const id='custom:legado:'+enc(slot)+':'+enc(legacyGroupId)+':'+enc(originalId);
   const prior=existing.get(id);
   if(prior){
    if(prior.groupId===slot&&prior.legacyCustomId===originalId&&prior.legacyGroupId===legacyGroupId)
     preserved.push({...ref,id,assigned:list(g.contents).includes(id)});
    else pending.push({...ref,motivo:'El identificador de destino ya está ocupado; no se reemplaza.'});
    continue;
   }
   // Si una escuela ya recuperó el texto manualmente, no añadirlo otra vez.
   const manual=custom.filter(c=>c?.groupId===slot&&(String(c?.id)===originalId||text(c?.text)===text(item.text)));
   if(manual.length){pending.push({...ref,motivo:'Existe un contenido propio coincidente en el espacio; revisar antes de duplicar.'});continue;}
   if(list(g.contents).some(x=>String(x)===id)){pending.push({...ref,motivo:'Hay una referencia sin fila propia en el destino; revisión necesaria.'});continue;}
   available.push({...ref,id,area,name:String(g.name||slot),row:{
    id,component:'CUSTOM',groupId:slot,area,
    subject:text(item.subject)||'Contenido propio histórico · materia por revisar',
    axis:text(item.axis),text:item.text,origen:'pci-anterior',
    legacyCustomId:originalId,legacyGroupId
   }});
  }
 }
 return {available,pending,preserved};
}
export function recuperarPropiosLegado(estado,{selectedIds=[],slotPermitido=()=>true,areasPorSlot=null}={}){
 const review=revisarPropiosLegado(estado,{slotPermitido,areasPorSlot});
 const selected=new Set(list(selectedIds).map(String));
 const rows=review.available.filter(r=>selected.has(r.id));
 const next=structuredClone(estado);
 if(!rows.length)return {estadoV2:next,added:0,review};
 const phase=next.maps[next.active].phase2V28;
 phase.customContents??=[];
 if(!Array.isArray(phase.customContents))throw Error('La colección de contenidos propios no admite cambios.');
 for(const x of rows){
  const g=phase.groups[x.slot];
  if(!Array.isArray(g.contents))throw Error('Las asignaciones del espacio no admiten cambios.');
  phase.customContents.push(structuredClone(x.row));
  g.contents.push(x.id);
  // Remapear solo selecciones de plan que ya apuntaban explícitamente a este ID
  // propio, y solo cuando no existe una referencia oficial al mismo ID.
  const officialConflict=Object.values(g.origenesContenido||{}).some(ids=>list(ids).map(String).includes(x.legacyCustomId));
  if(!officialConflict&&!g.contents.some(id=>String(id)===x.legacyCustomId)){
   for(const plan of list(g.plansBimestrales)){
    if(!object(plan)||!Array.isArray(plan.contentIds))continue;
    plan.contentIds=plan.contentIds.map(id=>String(id)===x.legacyCustomId?x.id:id);
   }
  }
 }
 return {estadoV2:next,added:rows.length,review};
}
