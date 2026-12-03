import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepararIntegracionMedia,auditarIntegracionMedia,auditarReplicaMedia,mismoAgrupamientoAnualMedia,comprobarUbicacionAnualMedia } from '../src/aplicacion-v2/media-integracion.mjs';
import { filasIntegracionTecnica,cantidadIntegracionesTecnica,agregarIntegracionTecnica,conflictoMateriaTecnica } from '../src/v2-familia/espacios-tecnica.mjs';
import { validateCommonSpace } from '../src/normativa/composicion-pci-20261117.mjs';
const subjects=[
 {id:'g1',name:'Biología',year:3,origin:'FG'},
 {id:'g2',name:'Físico-Química',year:3,origin:'FG'},
 {id:'f1',name:'A',year:3,origin:'FO'},
 {id:'f2',name:'B',year:3,origin:'FO'},
 {id:'f3',name:'C',year:3,origin:'FO'},
 {id:'f4',name:'D',year:2,origin:'FO'},
 {id:'math',name:'Matemática',year:3,origin:'FG'}
];
const hours={formacion_general:{3:{'Biología':2,'Físico-Química':2}},formacion_orientada:{X:{3:{A:2,B:3,C:6}}}};
const opts={subjects,orientationId:'ciencias_sociales_humanidades',orientation:'X',catalogHours:hours};
const fixture=()=>({alt:'A',socialOption:'A',placements:{
 'naturales-c5':['g1','g2'],'naturales-c6':['g1','g2'],
 'foN3-c5':['f1','f2'],'foN3-c6':['f1','f2']},
 phase2V28:{groups:{'foN3-c5':{contents:['preservar']}}}});
test('FO hacia FG: traslado real, sin doble asignación ni mutación del borrador anterior',()=>{
 const map=fixture(),before=structuredClone(map);
 const r=prepararIntegracionMedia(map,{...opts,source:'foN3-c5',target:'naturales-c5',subject:subjects[2]});
 assert.equal(r.ok,true);
 assert.deepEqual(r.placements['foN3-c5'],['f2']);
 assert.deepEqual(r.placements['foN3-c6'],['f2']);
 assert.ok(r.placements['naturales-c5'].includes('f1'));
 assert.ok(r.placements['naturales-c6'].includes('f1'));
 assert.deepEqual(map,before);
});
test('Media: no admitir FG en FO, otro año, duplicación ni superar 9 HC',()=>{
 const map=fixture();
 for(const [target,subject] of [['foN3-c5',subjects[6]],['naturales-c5',subjects[5]],['naturales-c5',subjects[2]],['naturales-c5',subjects[4]]])
  assert.equal(prepararIntegracionMedia(map,{...opts,target,subject}).ok,false);
});
test('Media: no vaciar espacio FO de origen',()=>{
 const m=fixture();m.placements['foN3-c5']=['f1'];m.placements['foN3-c6']=['f1'];
 assert.equal(prepararIntegracionMedia(m,{...opts,source:'foN3-c5',target:'naturales-c5',subject:subjects[2]}).ok,false);
});
test('Media: no integrar en quinto FG de orientación Naturales',()=>{
 assert.equal(prepararIntegracionMedia(fixture(),{...opts,orientationId:'ciencias_naturales',target:'naturales-c9',subject:{...subjects[2],year:5}}).ok,false);
});
test('Media: auditoría denuncia asignación histórica FG en FO y conserva original',()=>{
 const m=fixture();m.placements['foN3-c5']=['math'];
 const before=structuredClone(m);
 assert.ok(auditarIntegracionMedia(m,opts).errors.some(e=>e.code==='FO_SOLO_ORIENTACION'));
 assert.deepEqual(m,before);
});
test('Media: no trasladar la materia anual de PVF',()=>{
 const m=fixture();m.pvfMedia={subjectId:'f1'};
 assert.equal(prepararIntegracionMedia(m,{...opts,source:'foN3-c5',target:'naturales-c5',subject:subjects[2]}).ok,false);
});
test('Técnica: cuatro espacios iniciales por año, sin tope normativo fijo',()=>{
 const rows=filasIntegracionTecnica({});
 for(const y of [4,5,6])assert.equal(rows.reduce((n,r)=>n+[y*2-1,y*2].filter(t=>r.a(t)).length,0),4);
 let m={};
 for(let i=0;i<5;i++)m={...m,techIntegracionesPorCuatrimestre:agregarIntegracionTecnica(m,7)};
 assert.equal(cantidadIntegracionesTecnica(m,7),7);
});
test('Técnica: conservar IDs de filas y planes ya existentes al agregar',()=>{
 const m={placements:{'foN3-c7':['x']},phase2V28:{groups:{'foN3x4-c7':{contents:['preservar']}}}},before=structuredClone(m);
 const next=agregarIntegracionTecnica(m,7);
 assert.equal(next[7],5);
 assert.equal(cantidadIntegracionesTecnica({...m,techIntegracionesPorCuatrimestre:next},7),5);
 assert.deepEqual(m,before);
});
test('Técnica: cantidad de referencia según plan solo cuando está verificado',()=>{
 const p={planParticularVerificado:true,integracionesEspecialidad:{porNivel:{4:5}}};
 assert.equal(cantidadIntegracionesTecnica({},7,p),3);
 assert.equal(cantidadIntegracionesTecnica({},8,p),2);
 assert.equal(cantidadIntegracionesTecnica({},7,{...p,planParticularVerificado:false}),2);
});
test('Técnica: no duplicar en el mismo cuatrimestre, permitir otra propuesta en otro cuatrimestre',()=>{
 const p={'foN3-c7':['x']};
 assert.equal(conflictoMateriaTecnica(p,['foN3x2-c7'],'x'),'foN3-c7');
 assert.equal(conflictoMateriaTecnica(p,['foN3x2-c8'],'x'),null);
 assert.equal(conflictoMateriaTecnica(p,['foN3x2-c7'],'x',['foN3-c7']),null);
});
test('Técnica: carga horaria no bloquea construcción, las reglas de año siguen activas',()=>{
 const space={year:3,term:5,format:'integracion_natural',duration:'cuatrimestral',weeklyHours:15,subjectIds:['a','b']};
 assert.ok(validateCommonSpace(space,{model:'tecnica'}).errors.some(x=>x.code==='MAX_9_HOURS'));
 assert.equal(validateCommonSpace(space,{model:'tecnica',checkHours:false}).errors.length,0);
 assert.ok(validateCommonSpace({...space,subjects:[{id:'a',year:2},{id:'b',year:3}]},{model:'tecnica',checkHours:false}).errors.some(x=>x.code==='SUBJECT_YEAR'));
});
test('No contabilizar dos referencias a una misma materia como dos asignaturas',()=>{
 const r=validateCommonSpace({year:3,term:5,format:'laboratorio_natural',duration:'cuatrimestral',weeklyHours:6,subjectIds:['a','a']});
 assert.ok(r.errors.some(e=>e.code==='DUPLICATE_SUBJECT'));
 assert.ok(r.errors.some(e=>e.code==='SINGLE_SUBJECT_NOT_ALLOWED'));
});
test('BA +15: distribución virtual no entra en el cierre del mapa, queda como recordatorio',()=>{
 const s=readFileSync(new URL('../src/v2-familia/v19-mapa-modalidad.js',import.meta.url),'utf8');
 const evaluate=s.slice(s.indexOf('function baEvaluate()'),s.indexOf('function auditAnnuals()'));
 const panel=s.slice(s.indexOf('function renderBa15VirtualPanel()'),s.indexOf('function renderBa15RulesAccess()'));
 assert.ok(!evaluate.includes('baVirtualAudit()'));
 assert.ok(panel.includes('27 HC presenciales y 11 asincrónicas'));
 assert.ok(panel.includes('Recordatorio leído'));
 assert.ok(!panel.includes('data-vterm'));
 assert.ok(!panel.includes('cur().valid=false'));
});

test('Media: las dos columnas de cada agrupamiento tienen exactamente las mismas materias',()=>{
 const m=fixture();
 assert.equal(auditarReplicaMedia(m).length,0);
 m.placements['foN3-c6']=['f2'];
 const before=structuredClone(m);
 assert.ok(auditarReplicaMedia(m).some(e=>e.code==='MEDIA_REPLICA_ANUAL'&&e.slot==='foN3-c5'));
 assert.deepEqual(m,before);
});
test('Media: no reubicar una materia en otro agrupamiento desde el segundo cuatrimestre',()=>{
 const m=fixture();
 assert.equal(comprobarUbicacionAnualMedia(m,'foN3-c6','f1').ok,true);
 assert.equal(comprobarUbicacionAnualMedia(m,'naturales-c6','f1').ok,false);
 assert.equal(mismoAgrupamientoAnualMedia('foN3-c5','foN3-c6'),true);
 assert.equal(mismoAgrupamientoAnualMedia('foN3-c5','naturales-c6'),false);
 assert.equal(mismoAgrupamientoAnualMedia('naturales-c5','naturales-c7'),false);
});
test('Media: par anual incluye otros formatos y talleres, pero no duplica troncales ni PVF',()=>{
 const m={placements:{'otherSpace_abc-c3':['x'],'otherSpace_abc-c4':['x'],'artes-c1':['y'],'artes-c2':['y'],'lengua-n1':['z'],'proyecto-n5':['p']}};
 assert.equal(auditarReplicaMedia(m).length,0);
 m.placements['artes-c2']=[];
 assert.equal(auditarReplicaMedia(m).length,1);
});
test('Media: no mover una materia entre las dos representaciones del mismo laboratorio',()=>{
 const m=fixture();m.placements['naturales-c5'].push('f3');m.placements['naturales-c6'].push('f3');
 const before=structuredClone(m);
 assert.equal(prepararIntegracionMedia(m,{...opts,source:'naturales-c5',target:'naturales-c6',subject:subjects[4]}).ok,false);
 assert.deepEqual(m,before);
});
