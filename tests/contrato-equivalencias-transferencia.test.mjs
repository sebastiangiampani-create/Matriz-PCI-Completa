import test from 'node:test';
import assert from 'node:assert/strict';
import { mappingKey } from '../src/integracion-curricular/homologaciones.js';
import { prepararContratoEquivalencias, filtrarContratoPorMotor } from '../src/migracion/contrato-equivalencias-v2.mjs';
import { migrarLegadoFgAV2 } from '../src/migracion/legado-fg-a-v2.mjs';

const area='Matemática',matrixId='c-prueba',subject='Matemática';
const matrixRows=[{id:matrixId,area,subject,axis:'Álgebra',text:'Operaciones algebraicas en problemas'}];
const v2FgRows=[{id:'fgv103:exacto-1',area,subject,year:1,text:matrixRows[0].text},
 {id:'fgv103:otro-2',area,subject,year:2,text:'Problemas con polinomios y operaciones'}];
const key=mappingKey(area,1,matrixId),key2=mappingKey(area,2,matrixId);
const baseEntry={area,year:1,matrixId,decision:'equivalente',referenceIds:['fgv103:exacto-1'],
 fundamento:'Mismo saber curricular comprobado.',fuente:{documento:'Prueba sintética',ubicacion:'fixture'},
 revision:{estado:'aprobada',equipo:'Equipo de prueba',fecha:'2026-12-09'}};
const mapping=(e)=>({area:e.area,year:e.year,matrixId:e.matrixId,status:'approved',referenceIds:e.referenceIds,
 referenceVersion:'fg-sec-aprende-v2/1',reason:e.fundamento,reviewer:e.revision.equipo});
const tabla=entries=>({schema:'pci-equivalencias-fg/1',ambito:'fg-media',catalogoHistorico:{version:'matriz-pci/1',sha256:'fixture'},
 catalogoV2:{version:'fg-sec-aprende-v2/1',sha256:'fixture'},entradas:entries});
// Doble del adaptador de Claude: no simula una validación real de hashes.
// La prueba de integración real queda para cuando se publique esa rama.
const adapter={validarTabla:async()=>true,aEquivalenciasAprobadas:t=>Object.fromEntries(Object.entries(t.entradas)
 .filter(([,e])=>['equivalente','desagregado'].includes(e.decision)&&e.revision.estado==='aprobada').map(([k,e])=>[k,mapping(e)])),
 contenidosNoTransferibles:t=>Object.values(t.entradas).filter(e=>['sin-correspondencia','incompatible-estructural','dato-corrupto'].includes(e.decision)),
 equivalenciasOtroAnio:t=>Object.values(t.entradas).filter(e=>e.decision==='equivalente-otro-anio'&&e.revision.estado==='aprobada'),
 equivalenciasParciales:t=>Object.values(t.entradas).filter(e=>e.decision==='equivalente-parcial'&&e.revision.estado==='aprobada'),conjuntosDeCobertura:()=>[]};
const prepare=(entries,a=adapter)=>prepararContratoEquivalencias({tabla:tabla(entries),matrixRows,v2FgRows,adapter:a});
const args=(extra={})=>({legacyState:{areas:{[area]:{groups:[{id:'g1',level:1,name:'Troncal',items:[matrixId]}]}}},
 matrixRows,v2FgRows,model:{model:'media',subjects:[{id:'fg-1-matematica',name:subject,year:1,origin:'FG'}]},orientationId:'Comunicación',...extra});
test('Contrato: respeta decisión aprobada y no convierte propuestas pendientes',async()=>{
 const result=await prepare({[key]:baseEntry,[key2]:{...baseEntry,year:2,referenceIds:['fgv103:otro-2'],decision:'pendiente',revision:{estado:'pendiente'}}});
 assert.deepEqual(result.approvedMappings[key],mapping(baseEntry));
 assert.equal(result.approvedMappings[key2],undefined);
 const p=migrarLegadoFgAV2(args(result));
 assert.deepEqual(p.groups['matematica-n1'].contents,['fgv103:exacto-1']);
});
test('Contrato: un destino inválido o un reviewer ausente bloquea toda homologación',async()=>{
 await assert.rejects(prepare({[key]:{...baseEntry,referenceIds:['fgv103:otro-2']}}),/referencias no válidas/);
 await assert.rejects(prepare({[key]:baseEntry},{...adapter,aEquivalenciasAprobadas:()=>({[key]:{...mapping(baseEntry),reviewer:''}})}),/datos completos/);
 await assert.rejects(prepare({[key]:baseEntry},{...adapter,validarTabla:async()=>{throw Error('hash distinto')}}),/hash distinto/);
});
test('Contrato: decisión negativa impide incluso una equivalencia textual exacta',async()=>{
 const e={...baseEntry,decision:'sin-correspondencia',referenceIds:[]};
 const r=await prepare({[key]:e});
 const p=migrarLegadoFgAV2(args(r));
 assert.deepEqual(p.groups['matematica-n1'].contents,[]);
 assert.equal(p.pendientes.find(x=>x.matrixId===matrixId).estado,'recuperable');
 assert.equal(p.pendientes.find(x=>x.matrixId===matrixId).textoOriginal,matrixRows[0].text);
 assert.deepEqual(p.groups['matematica-n1'].grupoOriginal.items,[matrixId]);
 // Conservado y no transferible: ya no cuenta como pendiente de decisión.
 assert.equal(p.resumen.contenidosPendientes,0);
 assert.equal(p.resumen.contenidosNoTransferibles,1);
});
test('Contrato: una aprobación de otro año no se reutiliza sin decisión para el año original',async()=>{
 const r=await prepare({[key2]:{...baseEntry,year:2,referenceIds:['fgv103:otro-2']}});
 const p=migrarLegadoFgAV2(args({...r,v2FgRows:v2FgRows.slice(1)}));
 assert.deepEqual(p.groups['matematica-n1'].contents,[]);
 assert.equal(p.resumen.contenidosPendientes,1);
});
test('Contrato: un destino excluido del catálogo efectivo nunca genera cobertura parcial',async()=>{
 const c=await prepare({[key]:baseEntry});
 const r=filtrarContratoPorMotor(c,v2FgRows.slice(1));
 assert.deepEqual(r.approvedMappings,{});
 assert.equal(r.decisionesNoTransferibles[key].alcance,'motor-efectivo');
 const p=migrarLegadoFgAV2(args({...r,v2FgRows:v2FgRows.slice(1)}));
 assert.deepEqual(p.groups['matematica-n1'].contents,[]);
 assert.equal(p.pendientes.find(x=>x.matrixId===matrixId).estado,'recuperable');
});
test('Contrato: una aprobación anterior inválida nunca activa búsqueda de otro año',()=>{
 const p=migrarLegadoFgAV2(args({v2FgRows:[{...v2FgRows[0],year:2}],approvedMappings:{[key]:mapping(baseEntry)}}));
 assert.deepEqual(p.groups['matematica-n1'].contents,[]);
 assert.equal(p.resumen.contenidosPendientes,1);
});

test('Contrato: otro año aprobado explícitamente conserva ubicación y no entra en approvedMappings',async()=>{
 const e={...baseEntry,decision:'equivalente-otro-anio',anioDestino:2,referenceIds:['fgv103:otro-2']};
 const r=await prepare({[key]:e});
 assert.deepEqual(r.approvedMappings,{});
 assert.equal(r.equivalenciasOtroAnio[key].anioDestino,2);
 const p=migrarLegadoFgAV2(args(r)),g=p.groups['matematica-n1'];
 assert.deepEqual(g.contents,['fgv103:otro-2']);
 assert.deepEqual(g.contenidosOtroAnio,[{matrixId,anioContenido:2,ids:['fgv103:otro-2']}]);
 assert.equal(p.resumen.contenidosDirectos,1);
 assert.deepEqual(g.grupoOriginal.items,[matrixId]);
});
test('Contrato: otro año explícito con destino excluido conserva el original sin sustituirlo por el exacto',async()=>{
 const e={...baseEntry,decision:'equivalente-otro-anio',anioDestino:2,referenceIds:['fgv103:otro-2']};
 const r=filtrarContratoPorMotor(await prepare({[key]:e}),v2FgRows.slice(0,1));
 const p=migrarLegadoFgAV2(args({...r,v2FgRows:v2FgRows.slice(0,1)}));
 assert.deepEqual(p.groups['matematica-n1'].contents,[]);
 assert.equal(p.pendientes.find(x=>x.matrixId===matrixId).estado,'recuperable');
});
test('Una desagregación cuenta UNA asignación de origen, aunque tenga dos destinos',async()=>{
 const rows=[...v2FgRows,{...v2FgRows[0],id:'fgv103:segundo',text:'Segunda unidad'}];
 const e={...baseEntry,decision:'desagregado',referenceIds:['fgv103:exacto-1','fgv103:segundo']};
 const r=await prepararContratoEquivalencias({tabla:tabla({[key]:e}),matrixRows,v2FgRows:rows,adapter});
 const p=migrarLegadoFgAV2(args({...r,v2FgRows:rows}));
 assert.equal(p.resumen.contenidosDirectos,1);
 assert.equal(p.resumen.contenidosV2,2);
});
