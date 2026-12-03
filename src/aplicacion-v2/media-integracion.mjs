/** Integración Media: reglas puras. El mapa real nunca se altera al validar. */
const list=x=>Array.isArray(x)?x:[];
const norm=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const info=slot=>{
 const m=String(slot||'').match(/^(.*)-(c|n)(\d+)$/);
 if(!m)return null;
 const n=Number(m[3]),annual=m[2]==='n';
 return {key:m[1],year:annual?n:Math.ceil(n/2),terms:annual?[n*2-1,n*2]:[n],annual};
};
const fgLab=s=>/^(naturales|socialA|socialB)-c(?:[1-9]|10)$/.test(String(s));
const foSlot=s=>/^(foN3-c[56]|foN4-c[78]|fo(?:Lab|Taller)5-c(?:9|10))$/.test(String(s));
const pair=s=>String(s).replace(/-c(\d+)$/,(_,n)=>'-c'+(Number(n)%2?Number(n)+1:Number(n)-1));
const paired=s=>[...new Set([s,pair(s)])];
const flexible=s=>s?.origin==='CUSTOM'||/^fg-\d+-(espacios-de-definicion-institucional|tutoria)$/.test(String(s?.id||''));
const real=s=>s&&!flexible(s);
const lookup=(subjects,id)=>subjects.find(s=>s.id===id);
const members=(map,slot,subjects)=>[...new Set(list(map?.placements?.[slot]))].map(id=>lookup(subjects,id)).filter(Boolean);
const check=(ok,message='')=>({ok,message});
export function laboratorioGeneralHabilitado(slot,map,orientationId){
 if(!fgLab(slot))return false;
 const i=info(slot);
 if(i.key==='socialB'&&(i.year!==3||map.socialOption!=='B'))return false;
 return !(i.key==='naturales'&&i.year===5&&orientationId==='ciencias_naturales');
}
export function horasMateriaMedia(s,orientation,alt,catalog){
 if(!s)return null;
 const year=String(s.year);
 const d=s.origin==='FG'?catalog?.formacion_general?.[year]:
  s.origin==='FO'?(Number(year)===3?catalog?.formacion_orientada?.[orientation]?.['3']:
   (catalog?.formacion_orientada?.[orientation]?.[alt||'A']?.[year]||
    (catalog?.formacion_orientada?.[orientation]?.sinAlternativas?catalog.formacion_orientada[orientation]?.A?.[year]:null))):null;
 const raw=s.origin==='CUSTOM'?(s.hours??s.weeklyHours??s.hc):
  Object.entries(d||{}).find(([name])=>norm(name)===norm(s.name))?.[1];
 const n=Number(raw);
 return raw!==undefined&&raw!==null&&raw!==''&&Number.isFinite(n)&&n>0?n:null;
}
const foMinimum=slot=>/^foN3-/.test(slot)?1:2;
const fgMinimum=slot=>{const i=info(slot);return i.key==='naturales'&&[1,2,4,5].includes(i.year)||
 i.key.startsWith('social')&&i.year===5?1:2};
const issue=(code,slot,message)=>({code,slot,message});
/** Media tiene composición anual: C1/C2, C3/C4, ... C9/C10.
 * El formato pedagógico y el desarrollo pueden diferir; las materias no.
 * Los espacios anuales -n (troncales y PVF) ya tienen una única ubicación.
 */
export function mismoAgrupamientoAnualMedia(a,b){
 const x=info(a),y=info(b);
 return !!x&&!!y&&x.year===y.year&&x.key===y.key&&x.annual===y.annual;
}
export function auditarReplicaMedia(map){
 const p=map?.placements||{},errors=[];
 const canonical=new Set();
 for(const slot of Object.keys(p)){
  const i=info(slot);
  if(i&&!i.annual&&i.year>=1&&i.year<=5)canonical.add(i.key+'-c'+(2*i.year-1));
 }
 for(const first of canonical){
  const second=pair(first),a=list(p[first]),b=list(p[second]);
  const sa=new Set(a),sb=new Set(b);
  if(sa.size!==sb.size||[...sa].some(id=>!sb.has(id)))
   errors.push(issue('MEDIA_REPLICA_ANUAL',first,
    'Las materias de '+first+' y '+second+' deben ser exactamente las mismas. Corregí el agrupamiento anual; se conserva el trabajo anterior.'));
 }
 return errors;
}
export function comprobarUbicacionAnualMedia(map,target,id){
 const dest=info(target);
 if(!dest)return check(true);
 for(const [slot,ids] of Object.entries(map?.placements||{})){
  if(!list(ids).includes(id))continue;
  const src=info(slot);
  if(src?.year===dest.year&&!mismoAgrupamientoAnualMedia(slot,target))
   return check(false,'La materia ya pertenece al agrupamiento anual '+slot+'. Trasladala como unidad de ambos cuatrimestres; no se puede cambiar solo uno.');
 }
 return check(true);
}
export function auditarIntegracionMedia(map,{subjects=[],orientationId,orientation,catalogHours}={}){
 const errors=auditarReplicaMedia(map),pending=[],seen=new Map(),p=map?.placements||{};
 for(const [slot,ids] of Object.entries(p)){
  if(!Array.isArray(ids))continue;
  const i=info(slot);if(!i)continue;
  const all=members(map,slot,subjects);
  for(const id of new Set(ids)){
   const s=lookup(subjects,id);
   if(!s){if(fgLab(slot)||foSlot(slot))errors.push(issue('MATERIA_DESCONOCIDA',slot,'Hay una materia que no pertenece al catálogo activo.'));continue;}
   if(!real(s))continue;
   if(Number(s.year)!==i.year)errors.push(issue('MISMO_ANIO',slot,s.name+' no corresponde a este año.'));
   for(const t of i.terms){
    const key=t+'|'+id,old=seen.get(key);
    if(old&&old!==slot)errors.push(issue('DOBLE_ASIGNACION',slot,s.name+' ya figura en '+old+'.'));
    else seen.set(key,slot);
   }
  }
  if(new Set(ids).size!==ids.length)errors.push(issue('DUPLICADO',slot,'Una materia repetida no constituye dos materias.'));
  if(foSlot(slot)){
   const incorrect=all.filter(s=>real(s)&&s.origin!=='FO');
   if(incorrect.length)errors.push(issue('FO_SOLO_ORIENTACION',slot,'La Formación Orientada no absorbe materias de Formación General: '+incorrect.map(s=>s.name).join(', ')+'.'));
   const count=all.filter(s=>real(s)&&s.origin==='FO'&&Number(s.year)===i.year).length;
   if(count<foMinimum(slot))errors.push(issue('FO_MINIMO',slot,'El espacio debe conservar al menos '+foMinimum(slot)+' materia(s) propias de la orientación.'));
  }
  if(fgLab(slot)&&all.some(s=>real(s)&&s.origin==='FO')){
   if(!laboratorioGeneralHabilitado(slot,map,orientationId)||i.year<3)
    errors.push(issue('INTEGRACION_DESTINO',slot,'Solo se integra FO a un laboratorio FG habilitado del mismo año desde 3.º.'));
   const fg=all.filter(s=>real(s)&&s.origin==='FG');
   if(fg.length<fgMinimum(slot))errors.push(issue('INTEGRACION_BASE_FG',slot,'El laboratorio integrado debe conservar su base de Formación General.'));
   const hours=all.map(s=>horasMateriaMedia(s,orientation,map.alt,catalogHours));
   const total=hours.reduce((n,h)=>n+(h||0),0);
   if(total>9)errors.push(issue('INTEGRACION_MAX_9',slot,'El laboratorio integrado suma '+total+' HC; el máximo es 9.'));
   else if(hours.some(h=>h===null))pending.push(issue('INTEGRACION_HORAS',slot,'Falta contrastar las horas de las materias del laboratorio integrado.'));
  }
 }
 // La validación de FO no cuenta EDI, tutoría ni espacios personalizados como materias propias.
 for(const slot of ['foN3-c5','foN3-c6','foN4-c7','foN4-c8','foLab5-c9','foLab5-c10','foTaller5-c9','foTaller5-c10']){
  if(!list(p[slot]).length)errors.push(issue('FO_MINIMO',slot,'Falta conformar el espacio de Formación Orientada.'));
 }
 return {valid:errors.length===0&&pending.length===0,errors,pending};
}
export function prepararIntegracionMedia(map,{source=null,target,subject,subjects=[],orientationId,orientation,catalogHours}={}){
 const i=info(target);
 if(!subject||subject.origin!=='FO'||!i||i.year<3||Number(subject.year)!==i.year)
  return check(false,'La integración requiere una materia propia de la orientación del mismo año, desde 3.º.');
 const destFG=fgLab(target),sourceFG=fgLab(source);
 if(!(destFG||sourceFG)||(!destFG&&!foSlot(target)))
  return check(false,'El destino debe ser un laboratorio FG o un espacio FO correspondiente.');
 if(destFG&&!laboratorioGeneralHabilitado(target,map,orientationId))
  return check(false,'Ese laboratorio no está habilitado para esta orientación o alternativa.');
 if(source&&(!fgLab(source)&&!foSlot(source)||!list(map.placements?.[source]).includes(subject.id)))
  return check(false,'La asignación de origen no existe.');
 if(source&&info(source)?.year!==i.year)return check(false,'El traslado no puede cambiar el año de la materia.');
 if(source&&mismoAgrupamientoAnualMedia(source,target))return check(false,'Los dos cuatrimestres representan el mismo agrupamiento anual; no se trasladan entre sí.');
 if(map.pvfMedia?.subjectId===subject.id||list(map.placements?.['proyecto-n5']).includes(subject.id))
  return check(false,'La materia del Proyecto de Vinculación permanece en su espacio anual.');
 const p=Object.fromEntries(Object.entries(map.placements||{}).map(([k,v])=>[k,[...list(v)]]));
 const next={...map,placements:p},sourceSlots=source?paired(source):[],targets=paired(target);
 for(const slot of sourceSlots)p[slot]=list(p[slot]).filter(id=>id!==subject.id);
 const annual=comprobarUbicacionAnualMedia(next,target,subject.id);
 if(!annual.ok)return annual;
 if(source&&foSlot(source)&&destFG){
  for(const slot of sourceSlots){
   const count=members(next,slot,subjects).filter(s=>real(s)&&s.origin==='FO'&&Number(s.year)===i.year).length;
   if(count<foMinimum(slot))return check(false,'El espacio FO de origen debe conservar '+foMinimum(slot)+' materia(s) propias de la orientación.');
  }
 }
 for(const slot of targets){
  if(destFG&&!laboratorioGeneralHabilitado(slot,map,orientationId))return check(false,'El laboratorio del otro cuatrimestre no está habilitado.');
  const t=info(slot).terms[0];
  for(const [key,ids] of Object.entries(p)){
   if(key!==slot&&info(key)?.terms.includes(t)&&ids.includes(subject.id))
    return check(false,'La materia ya está ubicada en '+key+'. Trasladala desde su ubicación original.');
  }
  p[slot]=[...new Set([...list(p[slot]),subject.id])];
  if(destFG){
   const all=members(next,slot,subjects);
   const total=all.reduce((n,s)=>n+(horasMateriaMedia(s,orientation,map.alt,catalogHours)||0),0);
   if(total>9)return check(false,'El laboratorio integrado tendría '+total+' HC; el máximo es 9.');
  }
 }
 return {ok:true,placements:p,message:'Integración actualizada. Las materias conservan su año y no se duplican.'};
}

/** Carácter de los espacios prescriptos. El par anual replica las materias,
 * no la obligatoriedad ni el desarrollo cuatrimestral. No modificar datos al leer.
 * Fuente: Anexo II IF-2026-51169092-GCABA-SSPIE, págs. 9–11.
 */
export function espaciosElectividadMedia(map,orientationId){
 const out=[],push=(slot,area,fixed=null)=>out.push({slot,area,fixed});
 for(let t=1;t<=10;t++){
  push('socialA-c'+t,'Ciencias Sociales');
  if(map.socialOption==='B'&&(t===5||t===6))push('socialB-c'+t,'Ciencias Sociales');
  if(t<=8||orientationId!=='ciencias_naturales')push('naturales-c'+t,'Ciencias Naturales');
  if([1,2,3,4,7,8].includes(t))push('artes-c'+t,'Artes',true);
  if(t<=8)push('tecnologias-c'+t,'Tecnologías',true);
  push('ef-c'+t,'Educación Física',true);
  if(t>=5&&t<=8){
   const year=Math.ceil(t/2),type=map.foTypes?.[String(year)]?.[String(t)];
   push('foN'+year+'-c'+t,'Formación Orientada',type==='taller'?true:type==='lab'?false:null);
  }
  if(t>=9){push('foLab5-c'+t,'Formación Orientada',false);push('foTaller5-c'+t,'Formación Orientada',true);}
 }
 return out;
}
export function auditarElectividadMedia(map,orientationId){
 const groups=map.phase2V28?.groups||{},errors=[],pending=[];
 const rows=espaciosElectividadMedia(map,orientationId).map(r=>{
  const declared=groups[r.slot]?.elective;
  const elective=typeof declared==='boolean'?declared:null;
  if(r.fixed!==null&&elective!==r.fixed){
   const problem=issue('CARACTER_PRESCRIPTO',r.slot,'Corresponde '+(r.fixed?'electivo':'obligatorio')+'.');
   (elective===null?pending:errors).push(problem);
  }
  return {...r,elective};
 });
 const counts=[
  ['Ciencias Sociales',map.socialOption==='B'?6:5,map.socialOption==='B'?6:5],
  ['Ciencias Naturales',orientationId==='ciencias_naturales'?4:5,orientationId==='ciencias_naturales'?4:5],
  ['Artes',0,6],['Tecnologías',0,8],['Educación Física',0,10],['Formación Orientada',4,4]
 ].map(([area,required,optional])=>{
  const section=rows.filter(r=>r.area===area),mandatory=section.filter(r=>r.elective===false).length,elective=section.filter(r=>r.elective===true).length,undefinedCount=section.length-mandatory-elective;
  if(undefinedCount)pending.push(issue('CARACTER_PENDIENTE',area,'Falta definir el carácter de '+undefinedCount+' espacio(s).'));
  if(mandatory>required||elective>optional||(!undefinedCount&&(mandatory!==required||elective!==optional)))
   errors.push(issue('CANTIDAD_ELECTIVOS',area,area+': corresponde '+required+' obligatorio(s) y '+optional+' electivo(s).'));
  return {area,required,optional,mandatory,elective,pending:undefinedCount};
 });
 for(const y of [3,4]){
  const formats=[map.foTypes?.[String(y)]?.[String(y*2-1)],map.foTypes?.[String(y)]?.[String(y*2)]];
  if(formats.filter(t=>t==='lab').length!==1||formats.filter(t=>t==='taller').length!==1)
   errors.push(issue('FORMATOS_FO','N'+y,'Debe haber un laboratorio y un taller de FO en el nivel '+y+'.'));
 }
 return {rows,counts,errors,pending,valid:!errors.length&&!pending.length};
}
/** Edita únicamente el carácter solicitado. Retiene el gemelo y sus planes
 * aunque se desactive la electividad; al reactivarla, recupera la misma opción B.
 */
export function establecerElectividadMedia(map,slot,elective){
 if(typeof elective!=='boolean')return false;
 map.phase2V28 ||= {};
 map.phase2V28.groups ||= {};
 const group=map.phase2V28.groups[slot] ||= {};
 group.elective=elective;
 if(elective&&!group.twin)group.twin={name:(group.name||slot)+' · Opción B',context:'',practice:'',synopsis:'',door:'',plans:''};
 map.valid=false;
 return true;
}
