/** Filas de integración Técnico-Específica: referencia inicial, no cuota normativa. */
export const esFilaIntegracionTecnica=key=>/^foN3(?:x(?:[2-9]|[1-9]\d+))?$/.test(String(key));
export const claveIntegracionTecnica=index=>index===1?'foN3':'foN3x'+index;
const integer=x=>Number.isSafeInteger(x)&&x>=0;
function nivelPrescripto(profile,year){
 // Solo un plan particular explícitamente verificado puede prescribir cantidades.
 const n=profile?.integracionesEspecialidad?.porNivel?.[year];
 return profile?.planParticularVerificado===true&&integer(n)?n:null;
}
export function cantidadIntegracionesTecnica(map,term,profile=null){
 if(!integer(term)||term<7||term>12)return 0;
 const prescribed=nivelPrescripto(profile,Math.ceil(term/2));
 const base=prescribed===null?2:(term%2?Math.ceil(prescribed/2):Math.floor(prescribed/2));
 const configured=map?.techIntegracionesPorCuatrimestre?.[term];
 const keys=new Set([...Object.keys(map?.placements||{}),...Object.keys(map?.phase2V28?.groups||{})]);
 let existing=0;
 for(const slot of keys){
  const m=slot.match(/^foN3(?:x(\d+))?-c(\d+)$/);
  if(m&&Number(m[2])===term){
   const n=m[1]?Number(m[1]):1;if(integer(n))existing=Math.max(existing,n);
  }
 }
 // El contador no elimina ni reenumera slots ya usados.
 return Math.max(base,integer(configured)?configured:0,existing);
}
export function filasIntegracionTecnica(map,profile=null){
 const terms=[7,8,9,10,11,12];
 const counts=Object.fromEntries(terms.map(t=>[t,cantidadIntegracionesTecnica(map,t,profile)]));
 const n=Math.max(...Object.values(counts),0);
 return Array.from({length:n},(_,i)=>({
  k:claveIntegracionTecnica(i+1),
  l:i===0?'Espacios de integración de la Especialidad':'Espacio de integración de la Especialidad '+(i+1),
  area:'Formación Técnico-Específica',format:'integracion',
  a:t=>terms.includes(t)&&counts[t]>=i+1
 }));
}
export function agregarIntegracionTecnica(map,term,profile=null){
 const count=cantidadIntegracionesTecnica(map,term,profile);
 if(!integer(term)||term<7||term>12)throw Error('La integración de especialidad corresponde a 4.º, 5.º o 6.º.');
 const next=count+1;
 // No borrar el mapa anterior ni sus grupos. Solo declarar una nueva celda.
 return {...(map.techIntegracionesPorCuatrimestre||{}),[term]:next};
}
export function terminosDeUbicacion(slot){
 const m=String(slot).match(/-(n|c)(\d+)$/);if(!m)return [];
 const n=Number(m[2]);return m[1]==='n'?[n*2-1,n*2]:[n];
}
export function conflictoMateriaTecnica(placements,targets,id,removed=[]){
 const removedSet=new Set(removed),targetSet=new Set(targets);
 const used=new Set(targets.flatMap(terminosDeUbicacion));
 for(const [slot,ids] of Object.entries(placements||{})){
  if(removedSet.has(slot)||targetSet.has(slot)||!Array.isArray(ids)||!ids.includes(id))continue;
  if(terminosDeUbicacion(slot).some(t=>used.has(t)))return slot;
 }
 return null;
}
