/** Integración FG+FO en el motor escolar Media. No modificar vendor. */
(()=>{
'use strict';
const cfg=window.__PCI_APLICACION_CONFIG,reglas=cfg.mediaIntegracion;
if(!reglas?.prepararIntegracionMedia)throw Error('Falta la regla de integración curricular.');
const current=()=>ensure(state.active),fgLab=s=>/^(naturales|socialA|socialB)-c\d+$/.test(String(s)),
 foSlot=s=>/^(foN3|foN4|foLab5|foTaller5)-c\d+$/.test(String(s));
const flexible=s=>s?.origin==='CUSTOM'||/^fg-\d+-(espacios-de-definicion-institucional|tutoria)$/.test(String(s?.id||''));
let catalog=null;
const options=()=>({subjects:subjects(),orientationId:cfg.contexto.pci.orientation_id,orientation:cfg.track,catalogHours:catalog});
function block(message){
 const el=document.getElementById('validation');
 if(el){el.className='validation rule-block';el.textContent=message;}
 toast(message,true);
}
function prepare(source,target,subject){return reglas.prepararIntegracionMedia(current(),{...options(),source,target,subject});}
function apply(result){
 if(!result.ok){block(result.message);return false;}
 // Conservar la referencia del mapa y de los planes. Una sola escritura real.
 current().placements=result.placements;current().valid=false;picked=null;save();renderOffer();
 toast(result.message);return true;
}
const previousTarget=validTarget;
validTarget=function(slot,s){
 if(foSlot(slot)&&s?.origin==='FG'&&!flexible(s))
  return[false,'Las materias de FG permanecen en sus espacios. La integración normativa va de FO hacia un laboratorio FG.'];
 if(fgLab(slot)&&s?.origin==='FO'){
  const r=prepare(null,slot,s);return[r.ok,r.message];
 }
 return previousTarget(slot,s);
};
const previousAssign=assign;
assign=function(slot,id){
 const s=byId(id);
 if(!s)return false;
 const annual=reglas.comprobarUbicacionAnualMedia(current(),slot,id);
 if(!annual.ok){block(annual.message);return false;}
 if(fgLab(slot)&&s?.origin==='FO')return apply(prepare(null,slot,s));
 return previousAssign(slot,id);
};
// Interceptar también los movimientos táctiles del V19, sin alterar sus eventos.
function interceptarMovimiento(source,target,id){
 const s=byId(id);
 if(!s)return false;
 if(reglas.mismoAgrupamientoAnualMedia(source,target)){
  block('La materia se replica automáticamente en ambos cuatrimestres; no se puede modificar uno por separado.');return true;
 }
 if(foSlot(target)&&s.origin==='FG'&&!flexible(s)){
  block('Las materias de FG no se trasladan a espacios de la orientación.');return true;
 }
 if(s.origin==='FO'&&(fgLab(source)||fgLab(target))){
  if(foSlot(target)&&!previousTarget(target,s)[0]){
   block(previousTarget(target,s)[1]);return true;
  }
  apply(prepare(source,target,s));return true;
 }
 return false;
}
const editable=cfg.contexto.permissions.puedeEditar===true;
const electionAudit=()=>reglas.auditarElectividadMedia(current(),cfg.contexto.pci.orientation_id);
function setElectivity(slot,value){
 if(!editable)return false;
 const row=reglas.espaciosElectividadMedia(current(),cfg.contexto.pci.orientation_id).find(r=>r.slot===slot);
 if(row?.fixed!==null&&row?.fixed!==undefined&&row.fixed!==value){
  block('Este espacio es '+(row.fixed?'electivo':'obligatorio')+' según la prescripción.');return false;
 }
 return reglas.establecerElectividadMedia(current(),slot,value);
}
function buildElectivityPanel(){
 const host=document.querySelector('#offer .matrix-card');
 if(!host)return;
 let panel=document.getElementById('pciMediaElectividad');
 if(!panel){
  panel=document.createElement('details');panel.id='pciMediaElectividad';panel.className='card';
  panel.style.cssText='padding:10px 12px;margin:10px 0;order:19;font-size:.78rem';
  host.append(panel);
 }
 const audit=electionAudit();
 panel.replaceChildren();
 const summary=document.createElement('summary');
 summary.textContent='Carácter de los espacios · '+(audit.valid?'cantidades correctas':'revisar electividad');
 summary.style.cursor='pointer';panel.append(summary);
 const note=document.createElement('p');
 note.textContent='La composición de materias se mantiene anual. El carácter obligatorio/electivo corresponde al espacio cuatrimestral. La opción B desarrollada se conserva aunque se cambie el carácter.';
 panel.append(note);
 const fixed=document.createElement('button');fixed.type='button';fixed.className='btn soft small';
 fixed.textContent='Aplicar carácter prescripto a talleres y FO';
 fixed.disabled=!editable||!audit.rows.some(r=>r.fixed!==null&&r.elective!==r.fixed);
 fixed.onclick=()=>{
  for(const r of audit.rows)if(r.fixed!==null&&r.elective!==r.fixed)setElectivity(r.slot,r.fixed);
  save();renderOffer();
 };
 panel.append(fixed);
 for(const section of audit.counts){
  const line=document.createElement('p');
  line.textContent=section.area+': '+section.mandatory+'/'+section.required+' oblig. · '+section.elective+'/'+section.optional+' elect.'+(section.pending?' · '+section.pending+' pendientes':'');
  panel.append(line);
  if(!['Ciencias Sociales','Ciencias Naturales'].includes(section.area))continue;
  const grid=document.createElement('div');grid.style.cssText='display:flex;flex-wrap:wrap;gap:6px 10px';
  for(const row of audit.rows.filter(r=>r.area===section.area)){
   const label=document.createElement('label');label.style.cssText='display:flex;gap:4px;align-items:center';
   label.append(document.createTextNode(row.slot.replace('socialA-','A · ').replace('socialB-','B · ').replace('naturales-','').toUpperCase()));
   const select=document.createElement('select');select.setAttribute('aria-label',section.area+' '+row.slot);
   select.disabled=!editable;
   for(const [value,name] of [['','Definir'],['false','Obligatorio'],['true','Electivo']]){
    const opt=document.createElement('option');opt.value=value;opt.textContent=name;select.append(opt);
   }
   select.value=row.elective===null?'':String(row.elective);
   select.options[0].disabled=true;
   select.onchange=()=>{if(setElectivity(row.slot,select.value==='true')){save();buildElectivityPanel();}};
   label.append(select);grid.append(label);
  }
  panel.append(grid);
 }
}
const previousRender=renderOffer;
renderOffer=function(...args){const out=previousRender(...args);buildElectivityPanel();return out;};
const previousValidate=validateOffer;
validateOffer=function(...args){
 const result=reglas.auditarIntegracionMedia(current(),options());
 if(!result.valid){
  current().valid=false;
  const problem=result.errors[0]||result.pending[0];
  block(problem.message+' ('+problem.slot+').');save();return false;
 }
 const election=electionAudit();
 if(!election.valid){current().valid=false;const problem=election.errors[0]||election.pending[0];block(problem.message+' Revisá el carácter de los espacios.');save();const panel=document.getElementById('pciMediaElectividad');if(panel)panel.open=true;return false;}
 return previousValidate(...args);
};
fetch('data/horas-v2.json',{cache:'force-cache'}).then(r=>r.ok?r.json():null).then(data=>{catalog=data;}).catch(()=>{});
window.PCIMediaIntegracion=Object.freeze({
 interceptarMovimiento,
 setElectivity,
 auditarElectividad:electionAudit,
 comprobarUbicacion:(slot,id)=>reglas.comprobarUbicacionAnualMedia(current(),slot,id),
 mismoAgrupamiento:reglas.mismoAgrupamientoAnualMedia,
 auditar:()=>reglas.auditarIntegracionMedia(current(),options())});
})();
