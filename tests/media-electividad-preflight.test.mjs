import assert from 'node:assert/strict';
import {test} from 'node:test';
import {espaciosElectividadMedia,auditarElectividadMedia,establecerElectividadMedia} from '../src/aplicacion-v2/media-integracion.mjs';
function complete(socialOption,orientation){
 const map={socialOption,foTypes:{3:{5:'lab',6:'taller'},4:{7:'taller',8:'lab'}},phase2V28:{groups:{}}};
 for(const r of espaciosElectividadMedia(map,orientation)){
  establecerElectividadMedia(map,r.slot,r.fixed??Number(r.slot.match(/c(\d+)$/)[1])%2===0);
 }
 return map;
}
for(const option of ['A','B'])for(const orientation of ['sociales','ciencias_naturales'])test('Electividad '+option+' '+orientation,()=>{
 const map=complete(option,orientation);
 const before=JSON.stringify(map);
 const audit=auditarElectividadMedia(map,orientation);
 assert.equal(audit.valid,true,JSON.stringify(audit.errors));
 assert.equal(JSON.stringify(map),before);
 assert.equal(audit.counts.find(c=>c.area==='Ciencias Sociales').required,option==='B'?6:5);
 assert.equal(audit.counts.find(c=>c.area==='Ciencias Naturales').required,orientation==='ciencias_naturales'?4:5);
 assert.equal(audit.counts.find(c=>c.area==='Formación Orientada').elective,4);
 establecerElectividadMedia(map,'socialA-c1',true);
 assert.equal(auditarElectividadMedia(map,orientation).valid,false);
});
test('Preservar opción B y planes al cambiar carácter',()=>{
 const map={valid:true,placements:{'socialA-c1':['x'],'socialA-c2':['x']},phase2V28:{groups:{'socialA-c1':{elective:true,twin:{name:'B',synopsis:'Trabajo guardado',plans:[{id:'p'}]},plans:[{id:'a'}]}}}};
 const before=structuredClone(map);
 establecerElectividadMedia(map,'socialA-c1',false);
 establecerElectividadMedia(map,'socialA-c1',true);
 assert.deepEqual(map.phase2V28,before.phase2V28);
 assert.deepEqual(map.placements,before.placements);
 assert.equal(map.valid,false);
});
test('Sin carácter definido no se certifica el mapa',()=>{
 assert.equal(auditarElectividadMedia({socialOption:'A'},'sociales').valid,false);
});
