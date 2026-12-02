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
const previousValidate=validateOffer;
validateOffer=function(...args){
 const result=reglas.auditarIntegracionMedia(current(),options());
 if(!result.valid){
  current().valid=false;
  const problem=result.errors[0]||result.pending[0];
  block(problem.message+' ('+problem.slot+').');save();return false;
 }
 return previousValidate(...args);
};
fetch('data/horas-v2.json',{cache:'force-cache'}).then(r=>r.ok?r.json():null).then(data=>{catalog=data;}).catch(()=>{});
window.PCIMediaIntegracion=Object.freeze({
 interceptarMovimiento,
 comprobarUbicacion:(slot,id)=>reglas.comprobarUbicacionAnualMedia(current(),slot,id),
 mismoAgrupamiento:reglas.mismoAgrupamientoAnualMedia,
 auditar:()=>reglas.auditarIntegracionMedia(current(),options())});
})();
