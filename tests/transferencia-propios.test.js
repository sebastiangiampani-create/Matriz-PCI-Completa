import {test} from 'node:test';
import assert from 'node:assert/strict';
import {revisarPropiosLegado,recuperarPropiosLegado} from '../src/migracion/contenidos-propios-v2.mjs';
const state=()=>{
 const slots=['lengua-n1','lengua-n2','lengua-n3','socialA-c7','socialA-c8'];
 return {active:'Media',maps:{Media:{valid:false,placements:{'lengua-n1':['fg-materia-1']},migracionLegado:{version:'legado-fg-v2/1',resumen:{contenidosPendientes:76}},phase2V28:{customContents:[],groups:Object.fromEntries(slots.map((slot,i)=>[slot,{name:'Espacio '+i,origen:'pci-anterior',legacyGroupId:'g'+i,contents:['fg-'+i],origenesContenido:{['fg-'+i]:['c'+i]},grupoOriginal:{customItems:[{id:'propio-'+i,text:'Texto propio '+i}]},plansBimestrales:[{contentIds:['fg-'+i,'propio-'+i,'c-pendiente'],objectives:'Original'}]}]))}}}};
};
test('Detectar las cinco ubicaciones de Oxford sin leer textos institucionales reales',()=>{
 const s=state(),before=structuredClone(s),r=revisarPropiosLegado(s);
 assert.equal(r.available.length,5);
 assert.equal(r.pending.length,0);
 assert.equal(new Set(r.available.map(x=>x.id)).size,5);
 assert.deepEqual(s,before);
});
test('Recuperación parcial explícita preserva mapa, original, oficiales y otros planes',()=>{
 const s=state(),before=structuredClone(s),r=revisarPropiosLegado(s),chosen=r.available[0];
 const out=recuperarPropiosLegado(s,{selectedIds:[chosen.id]});
 assert.equal(out.added,1);
 assert.deepEqual(s,before);
 const m=out.estadoV2.maps.Media,g=m.phase2V28.groups[chosen.slot];
 assert.deepEqual(m.placements,s.maps.Media.placements);
 assert.deepEqual(m.migracionLegado,s.maps.Media.migracionLegado);
 assert.deepEqual(g.grupoOriginal,s.maps.Media.phase2V28.groups[chosen.slot].grupoOriginal);
 assert.deepEqual(g.contents,['fg-0',chosen.id]);
 assert.deepEqual(g.plansBimestrales[0].contentIds,['fg-0',chosen.id,'c-pendiente']);
 assert.equal(g.plansBimestrales[0].objectives,'Original');
 assert.equal(m.phase2V28.customContents[0].component,'CUSTOM');
 assert.equal(m.phase2V28.customContents[0].legacyCustomId,'propio-0');
 assert.deepEqual(m.phase2V28.groups['lengua-n2'],s.maps.Media.phase2V28.groups['lengua-n2']);
});
test('Repetición idempotente y protección de edición manual',()=>{
 const s=state(),r=revisarPropiosLegado(s);
 const out=recuperarPropiosLegado(s,{selectedIds:r.available.map(x=>x.id)});
 assert.equal(out.added,5);
 const m=out.estadoV2.maps.Media;
 m.phase2V28.customContents[0].text='Texto editado posteriormente';
 const r2=revisarPropiosLegado(out.estadoV2);
 assert.equal(r2.available.length,0);
 assert.equal(r2.preserved.length,5);
 const again=recuperarPropiosLegado(out.estadoV2,{selectedIds:r.available.map(x=>x.id)});
 assert.equal(again.added,0);
 assert.deepEqual(again.estadoV2,out.estadoV2);
});
test('No duplicar texto recuperado manualmente ni cambiar una fila no autorizada',()=>{
 const s=state(),m=s.maps.Media;
 m.phase2V28.customContents.push({id:'manual',component:'CUSTOM',groupId:'lengua-n1',text:'Texto propio 0'});
 const r=revisarPropiosLegado(s,{slotPermitido:slot=>slot!=='lengua-n2'});
 assert.equal(r.available.length,3);
 assert.equal(r.pending.length,2);
 const out=recuperarPropiosLegado(s,{selectedIds:r.available.map(x=>x.id),slotPermitido:()=>false});
 assert.equal(out.added,0);
 assert.deepEqual(out.estadoV2,s);
});
test('IDs duplicados, texto vacío y colisiones quedan pendientes sin inferir equivalencias',()=>{
 const s=state(),g=s.maps.Media.phase2V28.groups['lengua-n1'];
 g.grupoOriginal.customItems.push({id:'propio-0',text:'Otro texto'},{id:'vacio',text:''});
 const r=revisarPropiosLegado(s);
 assert.equal(r.available.length,4);
 assert.equal(r.pending.length,3);
 const c=r.available[0];
 s.maps.Media.phase2V28.customContents.push({id:c.id,component:'CUSTOM',groupId:'otro'});
 assert.equal(revisarPropiosLegado(s).pending.length,4);
});
