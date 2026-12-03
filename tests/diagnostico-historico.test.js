import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recuperarDiagnosticoHistorico,montarAvisoAceptacionV2} from '../src/migracion/aviso-aceptacion-v2.mjs';
import {prepararRevisionMigracionV2} from '../src/migracion/revision-aceptacion-v2.mjs';

const estado=()=>({active:'Media',maps:{Media:{
 migracionLegado:{version:'legado-fg-v2/1',fecha:'2026-12-02T12:00:00Z',resumen:{agrupamientosMigrados:2,contenidosPendientes:76,materiasPendientes:1}},
 phase2V28:{groups:{'naturales-c1':{origen:'pci-anterior',legacyGroupId:'g1',name:'Laboratorio',contents:['x','y'],plansBimestrales:[{objectives:'conservar'}]}}},
 conflictos:[{tipo:'agrupamiento',slot:'naturales-c2',grupo:{name:'En conflicto'}}]
}}});
const propuesta=()=>({groups:{},placements:{},resumen:{agrupamientosMigrados:2,contenidosPendientes:76,materiasPendientes:1},
 pendientes:[{tipo:'contenido',matrixId:'c188',area:'Ciencias Naturales',anio:1,slot:'naturales-c1',referenciasSugeridas:[{id:'fg-1'}]}],
 sinUbicar:[{tipo:'agrupamiento',area:'Ciencias Sociales',grupoOriginal:{id:'g2',items:['c12']}}],omitidosVacios:[]});
test('reabrir una incorporación recupera sus pendientes sin modificar ni volver a aplicar el mapa',()=>{
 const e=estado(),p=propuesta(),prev=structuredClone(e);
 const rev=recuperarDiagnosticoHistorico(e,p,prepararRevisionMigracionV2(e,p));
 assert.equal(rev.estado,'ya-aplicada');
 assert.equal(rev.puedeAceptar,false);
 assert.equal(rev.resumen.pendientesContenidos,76);
 assert.equal(rev.resumen.agrupamientos,1);
 assert.equal(rev.resumen.planesBimestrales,1);
 assert.equal(rev.resumen.conflictosAgrupamientos,1);
 assert.equal(rev.detalles.pendientes[0].matrixId,'c188');
 assert.deepEqual(rev.detalles.sinUbicar,p.sinUbicar);
 rev.detalles.pendientes[0].matrixId='otro';
 assert.equal(p.pendientes[0].matrixId,'c188');
 assert.deepEqual(e,prev);
});
test('si no se dispone del origen, muestra el resumen previo y no declara cero pendientes',()=>{
 const e=estado(),rev=recuperarDiagnosticoHistorico(e,null,prepararRevisionMigracionV2(e,null));
 assert.equal(rev.fuenteDisponible,false);
 assert.equal(rev.resumen.pendientesContenidos,76);
 assert.equal(rev.resumen.pendientesMaterias,1);
 assert.equal(rev.puedeAceptar,false);
});
test('una revisión previa a la aceptación no cambia de estado ni se interpreta como aplicada',()=>{
 const rev={estado:'sin-aplicables',puedeAceptar:false,resumen:{pendientesContenidos:1},detalles:{pendientes:[{matrixId:'c188'}]}};
 assert.equal(recuperarDiagnosticoHistorico({active:'Media'},propuesta(),rev),rev);
});
