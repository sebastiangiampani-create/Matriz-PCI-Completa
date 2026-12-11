// Regresión del arrastre modal y su integración con la capa V25 original.
// Se ejecutan las funciones del motor real con estado sintético, sin DOM ni servidor reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as layout from '../src/v2-familia/espacios-tecnica.mjs';
import {adaptarOtrosFormatosV25} from '../src/aplicacion-v2/otros-formatos-v25.mjs';
const leer=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const codigo=leer('src/v2-familia/v19-mapa-modalidad.js');
const motor=codigo.slice(codigo.indexOf('(() => {')+8,codigo.indexOf('function decodePayload('));
const v25=adaptarOtrosFormatosV25(leer('vendor/pci-sec-aprende-v2/src/v25-institutional-spaces.js'),{modal:true});
function escenario(model,editable=true){
 const materias=[{id:'edi',year:1,name:'Espacios de Definición Institucional',area:'Otros formatos pedagógicos',origin:'FG'},{id:'custom',year:1,name:'Taller de prueba',origin:'CUSTOM'},{id:'mate',year:1,name:'Matemática',area:'Matemática',origin:'FG'},{id:'edi2',year:2,name:'EDI',area:'Otros formatos pedagógicos',origin:'FG'}];
 const m={placements:{},otherSpaces:[],phase2V28:{groups:{},customContents:[]}};
 const w={__V2_MODAL:{model,levels:model==='tecnica'?6:4,terms:model==='tecnica'?12:8,subjects:materias,integrationLayout:layout},__PCI_APLICACION_CONFIG:{contexto:{permissions:{puedeEditar:editable}},tecnicaEspacios:layout}};
 const d={getElementById:()=>null,createElement:()=>({}),head:{appendChild(){}}};
 const fuente=motor+'\nlet rowDefs=rowsForMap,label=()=>"",validTarget=canAssign,assign=assignModal,fg=()=>materias,byId=id=>materias.find(x=>x.id===id);\n'+v25+'\nreturn {canAssign,assign,move:moveModal,remove:removeModal,rows:rowDefs,validTarget};';
 let saves=0;
 const api=new Function('window','state','ensure','subjects','document','toast','save','renderOffer','picked','materias',fuente)(w,{active:'prueba'},()=>m,()=>materias,d,()=>{},()=>{saves++},()=>{},null,materias);
 return {...api,m,guardados:()=>saves,materias};
}
for(const model of ['tecnica','ba15']){
 test(model+': crear, integrar y trasladar otros formatos sin alterar duración ni perder desarrollo',()=>{
  const a=escenario(model);
  assert.equal(a.assign('otrosCreate-c1','edi'),true);
  const first=a.m.otherSpaces[0].id,slot='otherSpace_'+first+'-c1',pair=slot.replace('-c1','-c2');
  assert.ok(a.m.placements[slot].includes('edi'));
  assert.equal(Boolean(a.m.placements[pair]?.includes('edi')),model==='tecnica');
  assert.ok(a.rows().some(r=>r.k==='otherSpace_'+first&&r.area==='Otros formatos pedagógicos'&&r.format==='otros'));
  assert.equal(a.validTarget(slot,a.materias[1])[0],true);
  assert.equal(a.assign(slot,'custom'),true);
  const g={contents:['contenido-historico'],plansBimestrales:[{objectives:'No perder'}]};
  a.m.phase2V28.groups[slot]=structuredClone(g);
  const antes=structuredClone(a.m),n=a.guardados();
  assert.equal(a.assign('otrosCreate-c3','edi'),false);
  assert.equal(a.assign('otrosCreate-c1','mate'),false);
  assert.equal(a.assign(slot,'edi2'),false);
  assert.deepEqual(a.m,antes);assert.equal(a.guardados(),n);
  a.move(slot,'otrosCreate-c1','edi');a.move(slot,'otrosCreate-c1','custom');
  assert.deepEqual(a.m.placements[slot],[]);
  assert.deepEqual(a.m.phase2V28.groups[slot],g);
  assert.ok(a.rows().some(r=>r.k==='otherSpace_'+first),'la fila con desarrollo sigue visible');
  assert.equal(a.m.otherSpaces.length,3);
  assert.ok(a.m.otherSpaces.filter(x=>x.id!==first).every(x=>a.m.placements['otherSpace_'+x.id+'-c1']?.length===1));
 });
 test(model+': preservar filas anteriores y bloquear cambios con clave de consulta',()=>{
  const a=escenario(model,false);
  a.m.placements['otros-c1']=['edi'];
  a.m.phase2V28.groups['otros-c2']={objectives:'Histórico'};
  assert.ok(a.rows().some(r=>r.k==='otros'&&r.a(1)&&r.a(2)));
  const antes=structuredClone(a.m);
  assert.equal(a.assign('otrosCreate-c1','custom'),false);
  assert.equal(a.move('otros-c1','otrosCreate-c1','edi'),false);
  assert.equal(a.remove('otros-c1','edi'),false);
  assert.deepEqual(a.m,antes);
  assert.equal(a.guardados(),0);
 });
}
