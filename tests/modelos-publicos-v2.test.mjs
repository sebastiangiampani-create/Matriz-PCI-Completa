import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MODELOS_PUBLICOS_V2,opcionesConsultaV2,rutaConsultaV2} from '../src/modelos-consulta-v2.mjs';

const read=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
test('la portada informa los tres modelos y dirige al Panel institucional DIR sin enlaces de consulta',async()=>{
 const html=await read('index.html');
 const start=html.indexOf('<aside class="card"><h2>Modelos curriculares</h2>');
 assert.ok(start>=0,'Debe existir el recuadro de modelos curriculares');
 const end=html.indexOf('</aside>',start);
 assert.ok(end>start,'El recuadro de modelos debe estar completo');
 const aside=html.slice(start,end+8);
 assert.ok(aside.length>80);
 for(const n of ['Secundaria Común (Media)','Secundaria Técnica','BA+15'])
   assert.ok(aside.includes(n),'Falta el modelo '+n);
 assert.match(html,/class="btn primary dir-access" href="panel-escuela.html">Panel institucional · DIR/);
 assert.doesNotMatch(aside,/href="panel-escuela.html"/);
 assert.doesNotMatch(aside,/href="modelos-v2\.html|href="modelo-comun\.html|href="modelo-tecnica\.html|href="modelo-ba15\.html/);
 assert.match(html,/Constructor curricular · clave PCI/);
});
test('los tres modelos usan reglas de 10, 12 y 8 cuatrimestres y catálogos completos',()=>{
 assert.deepEqual(MODELOS_PUBLICOS_V2.map(x=>x.cuatrimestres),[10,12,8]);
 assert.ok(opcionesConsultaV2('comun').length>=16);
 assert.ok(opcionesConsultaV2('tecnica').length>=26);
 assert.ok(opcionesConsultaV2('ba15').length>=16);
});
test('la consulta de Media sigue usando el V2 original y no el app.html histórico',()=>{
 const url=new URL(rutaConsultaV2('comun','comunicacion'),'https://pci.example/');
 assert.equal(url.pathname,'/revision-v2-embed.html');
 assert.equal(url.searchParams.get('orientation'),'Comunicación');
 assert.equal(url.searchParams.get('pci'),'modelo-v2-comun-comunicacion');
 assert.ok(!url.searchParams.has('token'));
});
test('Técnica y BA+15 abren el motor V2 derivado, sin credenciales ni escuelas reales',()=>{
 for(const [model,param,selected] of [['tecnica','specialty','computacion'],['ba15','orientation','economia_administracion']]){
   const url=new URL(rutaConsultaV2(model,selected),'https://pci.example/');
   assert.equal(url.pathname,'/revision-v2-modalidad.html');
   assert.equal(url.searchParams.get('model'),model);
   assert.equal(url.searchParams.get(param),selected);
   assert.equal(url.searchParams.get('pci'),'modelo-v2-'+model+'-'+selected);
   assert.equal(url.searchParams.has('school_id'),false);
   assert.equal(url.searchParams.has('token'),false);
 }
 assert.throws(()=>rutaConsultaV2('tecnica','no-existe'),/catálogo V2/);
 assert.throws(()=>rutaConsultaV2('ba15','inexistente'),/catálogo V2/);
});
test('rutas anteriores redirigen al motor V2 sin borrar almacenamientos históricos',async()=>{
 for(const [path,model] of [['modelo-comun.html','comun'],['modelo-tecnica.html','tecnica'],['modelo-ba15.html','ba15']]){
   const source=await read(path);
   assert.match(source,new RegExp("rutaConsultaV2\\('"+model+"'"));
   assert.doesNotMatch(source,/localStorage\\.(setItem|removeItem|clear)/);
   assert.equal(source.includes('app.html?v=modelo-'),false);
 }
 const selector=await read('modelos-v2.html');
 assert.match(selector,/opcionesConsultaV2/);
 assert.match(selector,/rutaConsultaV2/);
 assert.match(selector,/no se guardan en el PCI institucional/);
});

test('la portada separa los planes modélicos PDF de los constructores PCI V2',async()=>{
 const homepage=await read('index.html');
 const card=homepage.slice(homepage.indexOf('<div class="card plans-access">'),homepage.indexOf('</div></section>',homepage.indexOf('<div class="card plans-access">')));
 assert.match(card,/Planes modélicos/);
 assert.match(card,/href="planes-modelicos\.html"/);
 assert.match(card,/no son modelos curriculares ni PCI/i);
 assert.doesNotMatch(card,/href="modelos-v2\.html"|continuar=planes/);
 const selector=await read('modelos-v2.html');
 assert.match(selector,/MODELOS_PUBLICOS_V2/);
 assert.match(selector,/rutaConsultaV2/);
 assert.doesNotMatch(selector,/publicModelDocuments|Modelos de planes publicados/);
 const plans=await read('planes-modelicos.html');
 assert.match(plans,/<h1>Planes modélicos<\/h1>/);
 assert.match(plans,/solo|PDF|Biblioteca/);
 assert.match(plans,/id="publicModelDocuments"/);
 assert.doesNotMatch(plans,/MODELOS_PUBLICOS_V2|modelos-consulta-v2|rutaConsultaV2/);
});


test('el aviso de actualización descarga un PDF real, separado del acceso escolar y los modelos',async()=>{
 const html=await read('index.html');
 const start=html.indexOf('<aside class="release-notice" id="pciUpdateNotice"');
 assert.ok(start>=0,'Debe existir el aviso de actualización');
 const end=html.indexOf('</aside>',start);
 assert.ok(end>start,'Debe estar completo');
 const notice=html.slice(start,end+8);
 assert.match(notice,/Nueva actualización/);
 assert.match(notice,/href="manuales\/manual-usuario-pci-v2-actualizado\.pdf"\s+download="[^"]+\.pdf"/);
 assert.ok(end<html.indexOf('<form id="schoolForm"'),'Aviso independiente del formulario');
 assert.doesNotMatch(notice,/<form|<script|onclick=|token=/i);
 const pdf=await readFile(new URL('../manuales/manual-usuario-pci-v2-actualizado.pdf',import.meta.url));
 assert.equal(pdf.subarray(0,5).toString('ascii'),'%PDF-');
 assert.ok(pdf.length>1000,'PDF de usuario no vacío');
 const manual=await read('manuales/manual-usuario-pci-v2-actualizado.html');
 assert.equal((manual.match(/class="sheet"/g)||[]).length,10);
 assert.match(notice,/id="manualOpen"/);
 assert.match(html,/<dialog class="manual-dialog" id="manualDialog"/);
 assert.match(html,/manuales\/manual-usuario-pci-v2-actualizado\.html/);
 for(const img of (manual.match(/src="img\/[^"]+"/g)||[]))await readFile(new URL('../manuales/'+img.slice(5,-1),import.meta.url));
 for(const label of ['Guardar asignaciones','Incorporar al borrador','Tabla de control de contenidos','Confirmá el guardado','Imprimir Mapa de la Oferta','Cambios simultáneos detectados'])assert.ok(manual.includes(label),label);
});
