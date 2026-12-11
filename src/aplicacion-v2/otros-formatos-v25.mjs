/** Adaptación local de V25 sin modificar vendor. */
const comunes=[
  // V26 completa formatType='asignatura' al dibujar; se crea completo para que el
  // primer guardado ya lo contenga y salir del PCI no produzca una escritura tardía.
  [
    "m.otherSpaces.push({id,year});return id;",
    "m.otherSpaces.push({id,year,formatType:'asignatura'});return id;"
  ],
  [
    "return (m.placements[a]||[]).length||(m.placements[b]||[]).length;",
    "return (m.placements[a]||[]).length||(m.placements[b]||[]).length||[a,b].some(slot=>Object.values(m.phase2V28?.groups?.[slot]||{}).some(v=>Array.isArray(v)?v.length>0:v&&typeof v==='object'?Object.keys(v).length>0:typeof v==='string'?v.trim().length>0:Boolean(v)))||(m.phase2V28?.customContents||[]).some(c=>c.groupId===a||c.groupId===b);"
  ]
];
const modales=[
  [
    "const rows=previousRows().filter(r=>r.k!=='otros');",
    "const originales=previousRows(),rows=originales.filter(r=>r.k!=='otros');const otros=originales.find(r=>r.k==='otros');const historico=t=>{const slot='otros-c'+t;return (current().placements[slot]||[]).length||Object.values(current().phase2V28?.groups?.[slot]||{}).some(v=>Array.isArray(v)?v.length>0:v&&typeof v==='object'?Object.keys(v).length>0:typeof v==='string'?v.trim().length>0:Boolean(v))};if(otros&&Array.from({length:window.__V2_MODAL.terms},(_,i)=>i+1).some(historico))rows.push({...otros,a:historico});"
  ],
  [
    "l:groupLabel(g.id),a:t=>t===c1||t===c2,otherSpace:true",
    "l:groupLabel(g.id),area:'Otros formatos pedagógicos',format:'otros',a:t=>t===c1||t===c2,otherSpace:true"
  ],
  [
    "return [...new Set(current().placements[`${otherKey(group)}-c${c}`]||[])].map(byId).filter(Boolean);",
    "return [...new Set([...(current().placements[otherKey(group)+'-c'+c]||[]),...(current().placements[otherKey(group)+'-c'+(c+1)]||[])])].map(byId).filter(Boolean);"
  ],
  [
    "validTarget=function(slot,s){",
    "validTarget=function(slot,s){\n    return previousValidTarget(slot,s);"
  ],
  [
    "assign=function(slot,id){",
    "assign=function(slot,id){\n    return previousAssign(slot,id);"
  ],
  [
    "function bindOtherDropCapture(){",
    "function bindOtherDropCapture(){\n    return; // El motor modal recibe los drops."
  ],
  [
    "function touchDrag(handle,payload,text){",
    "function touchDrag(handle,payload,text){\n    return; // Mantener el traslado táctil propio de la modalidad."
  ]
];
export function adaptarOtrosFormatosV25(source,{modal=false}={}){
 for(const [a,b] of [...comunes,...(modal?modales:[])]){
  if(source.split(a).length!==2)throw Error('No coincide V25: '+a);
  source=source.replace(a,()=>b);
 }
 return source;
}
