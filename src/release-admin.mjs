/** Administracion exclusiva de pilotos. Nunca modifica documentos PCI. */
const API='https://agmebsotbuurbnldxewf.supabase.co/functions/v1/pci-multipci';
const fields=['contents','custom_contents','plans','text_groups'];
export const needsReview=row=>fields.some(k=>!Number.isSafeInteger(Number(row[k]))||Number(row[k])<0||Number(row[k])>0);
export const canPilot=row=>Number(row.pcis)>0||!needsReview(row);
const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function initReleaseAdmin(getSession,host=document.getElementById('releaseControl')){
 if(!host||host.dataset.initialized==='1')return;
 host.dataset.initialized='1';
 const $=id=>document.getElementById(id),status=$('releaseStatus'),rows=$('releaseRows');
 let inventory=[],busy=false,epoch=0;
 const say=(message)=>{status.textContent=message};
 const el=(tag,value)=>{const n=document.createElement(tag);n.textContent=String(value??'');return n};
 const button=(value,callback,disabled=false)=>{const n=el('button',value);n.type='button';n.className='btn small';n.disabled=disabled;n.onclick=callback;return n};
 async function call(action,body={}){
  const s=getSession();
  if(s?.role!=='admin'||!s.token)throw Error('Se requiere una sesión administrativa válida.');
  const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',
   body:JSON.stringify({action,token:s.token,...body})});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(d.error||d.code||'No se confirmó la operación.');
  return d;
 }
 function render(){
  const q=norm($('releaseSearch').value),filter=$('releaseFilter').value;
  const list=inventory.filter(r=>norm(r.name+' '+r.school_id).includes(q)&&
   (filter==='all'||filter==='review'&&needsReview(r)||filter==='changed'&&r.source_changed===true||r.mode===filter));
  rows.replaceChildren();
  for(const row of list){
   const tr=document.createElement('tr');
   for(const value of [row.name,row.mode==='pilot'?'Piloto':'En espera',
    Number(row.contents),Number(row.custom_contents),Number(row.plans),Number(row.text_groups),Number(row.pcis),
    row.source_changed?'Origen modificado':needsReview(row)?'Revisión requerida':'Sin trabajo detectado']){
    tr.append(el('td',value));
   }
   const actions=document.createElement('td');
   const next=row.mode==='pilot'?'held':'pilot';
   if(row.mode==='pilot'&&row.source_changed)
    actions.append(button('Revisar origen',()=>change(row,'pilot'),busy));
   actions.append(button(next==='held'?'Pausar altas':'Habilitar piloto',()=>change(row,next),
    busy||next==='pilot'&&!canPilot(row)));
   tr.append(actions);rows.append(tr);
  }
  if(!list.length){const tr=document.createElement('tr'),td=el('td','Sin resultados');td.colSpan=9;tr.append(td);rows.append(tr);}
  $('releaseTotal').textContent=inventory.length+' escuelas · '+inventory.filter(r=>r.mode==='pilot').length+' pilotos · '+inventory.filter(needsReview).length+' requieren revisión';
 }
 async function load(){
  if(busy)return;
  busy=true;render();$('releaseRefresh').disabled=true;const serial=++epoch;
  try{
   const d=await call('release-inventory');
   if(!Array.isArray(d.schools)||d.schools.some(r=>!Number.isSafeInteger(Number(r.school_id))||
    Number(r.school_id)<1001||!['held','pilot'].includes(r.mode)||!Number.isSafeInteger(Number(r.revision))||
    !/^[a-f0-9]{32}$/.test(String(r.source_hash))))throw Error('Inventario incompatible.');
   if(serial!==epoch)return;
   inventory=d.schools;
   say(d.enforced?'Control de altas activo. El guardado de PCI existentes no se bloquea.':
    'Modo de observación: las decisiones quedan registradas, pero todavía no bloquean las altas.');
  }catch(e){inventory=[];say('No se pudo cargar el inventario: '+e.message);}
  finally{busy=false;$('releaseRefresh').disabled=false;render();}
 }
 async function change(row,mode){
  if(busy)return;
  if(mode==='pilot'&&!canPilot(row)){say('Esta escuela requiere una validación de su trabajo previo.');return;}
  const note=window.prompt((mode==='held'?'Pausar nuevas altas':'Habilitar altas piloto')+' en '+row.name+
    '. Los PCI existentes se conservan. Escribí el motivo:');
  if(note===null)return;
  if(note.trim().length<5){say('Ingresá una justificación de al menos cinco caracteres.');return;}
  busy=true;render();$('releaseRefresh').disabled=true;
  try{
   const d=await call('release-set-pilot',{school_id:row.school_id,mode,
    expected_revision:Number(row.revision),source_hash:row.source_hash,note:note.trim()});
   if(d.ok!==true||Number(d.school_id)!==Number(row.school_id)||d.mode!==mode||
     Number(d.revision)!==Number(row.revision)+1)throw Error('No se confirmó la nueva revisión.');
   say('Estado registrado.');
  }catch(e){say('No se pudo actualizar: '+e.message);busy=false;$('releaseRefresh').disabled=false;render();return;}
  busy=false;await load();
 }
 $('releaseSearch').oninput=render;$('releaseFilter').onchange=render;
 $('releaseRefresh').onclick=load;
 host.classList.remove('hidden');void load();
}
