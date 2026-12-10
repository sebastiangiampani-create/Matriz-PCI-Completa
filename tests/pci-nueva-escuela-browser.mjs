import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,relative,extname,sep} from 'node:path';
import {chromium} from 'playwright';
import {clavePci,ofertaPci} from '../src/aplicacion-v2/clave-pci.mjs';

const root=process.cwd(),schoolId=1235,pciId='10000000-0000-4000-8000-000000001235';
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url||'/', 'http://localhost');
  const path=resolve(root,'.'+decodeURIComponent(url.pathname));
  const rel=relative(root,path);
  if(rel==='..'||rel.startsWith('..'+sep))throw Error('Fuera de raíz');
  const data=await readFile(path);
  res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream'});res.end(data);
 }catch(e){res.writeHead(404);res.end(String(e?.message||e))}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch(process.env.CHROME_BIN?{headless:true,executablePath:process.env.CHROME_BIN}:{headless:true});
const oldData={schemaVersion:2,schoolName:'Prueba',_meta:{origin:'alta_admin_multipci',cue:'0000000000000000'},areas:{
 'Lengua y Literatura':{groups:[{id:'lengua-trunk-1',name:'Nivel 1',level:1,startTerm:1,endTerm:2,kind:'trunk',items:[],plansBimestrales:[]}]},
 'Matemática':{groups:[{id:'math-trunk-1',name:'Nivel 1',level:1,startTerm:1,endTerm:2,kind:'trunk',items:[],plansBimestrales:[]}]}
},current:null,profile:null};
// La creación pertenece a DIR/administración. La clave PCI permite editar,
 // pero no declarar oferta, ni siquiera con ?nuevo=1.
let pcis=[],saveLegacy=0,created=0,lastCreate=null,habilitada=true,duplicadosRechazados=0,divisionSinConfirmar=0;
const originalSnapshot=JSON.stringify(oldData),pageErrors=[],unexpected=[],units=new Map();
const school={school_id:schoolId,name:'Prueba',cue:'0000000000000000',model:'comun'};
const fulfill=(route,obj,status=200)=>route.fulfill({status,contentType:'application/json',
 headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'},
 body:JSON.stringify(obj)});
async function mockRoute(route){
 const req=route.request(),url=new URL(req.url());
 if(url.origin===origin)return route.continue();
 if(['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname))
   return route.fulfill({status:200,contentType:'text/css',body:''});
 if(!/supabase\.co$/.test(url.hostname))return route.abort('blockedbyclient');
 if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'}});
 const b=req.postDataJSON()||{},action=b.action,token=b.token;
 const role=token==='referente-test'?'school_admin':token==='editor-test'?'editor':null;
 if(url.pathname.endsWith('/pci-modelos-publicos'))return fulfill(route,{modelos:[]});
 if(url.pathname.endsWith('/pci-access')){
   if(action==='public-catalog')return fulfill(route,{schools:[school]});
   if(action==='school-login')return fulfill(route,{...school,role:'editor',token:'editor-test',identity:{first_name:'Equipo',last_name:'Prueba',email:'demo@escuela.example'}});
   if(action==='get-state'&&role)return fulfill(route,{data:structuredClone(oldData)});
   if(action==='save-state'){saveLegacy++;return fulfill(route,{error:'La prueba no autoriza reescribir el histórico'},403);}
 }
 if(!role)return fulfill(route,{error:'Token inválido'},401);
 if(action==='session-info')return fulfill(route,{...school,role,permissions:[],identity:{}});
 if(Number(b.school_id)!==schoolId)return fulfill(route,{error:'Fuera del alcance escolar'},403);
 if(action==='list-school-pci-conflict-backups')return fulfill(route,{school_id:schoolId,pci_id:b.pci_id,total:0,resguardos:[],siguiente:null});
 if(action==='release-status')return fulfill(route,{school_id:schoolId,enforced:true,mode:habilitada?'pilot':'held',can_create:habilitada,source_changed:false});
 if(action==='get-school-legacy-links')return fulfill(route,{exists:false,revision:0,document:null,rows:[],source_model:'comun',source_updated_at:'2026-11-21T12:00:00Z'});
 if(action==='list-school-pcis')return fulfill(route,{pcis:pcis.map(({legacy_state,...p})=>p)});
 if(action==='create-school-pci'){
   if(role!=='school_admin'||!habilitada)return fulfill(route,{error:'Alta no autorizada'},403);
   // Mismo contrato que pci-multipci: un PCI vigente por modalidad, orientación y turno.
   const vigentes=pcis.filter(x=>x.status!=='archivado');
   if(vigentes.some(x=>clavePci(x)===clavePci(b))){duplicadosRechazados++;
     return fulfill(route,{error:'Ya existe un PCI con ese nombre para esa modalidad, orientación y turno. Abrí el existente o usá otro nombre (por ejemplo, la división).',code:'PCI_DUPLICADO'},409);}
   // Otra división del mismo turno: el servidor exige confirmación explícita aunque el cliente no la vea.
   const hermanos=vigentes.filter(x=>ofertaPci(x)===ofertaPci(b));
   if(hermanos.length&&b.confirmar_division!==true){divisionSinConfirmar++;
     return fulfill(route,{error:'Ya existe un PCI de esta orientación en este turno. Confirmá que se trata de otra división o comisión.',
       code:'PCI_DIVISION_REQUIERE_CONFIRMACION',existentes:hermanos.map(x=>({pci_id:x.pci_id,title:x.title}))},409);}
   created++;lastCreate=structuredClone(b);
   const p={pci_id:created===1?pciId:created===2?'10000000-0000-4000-8000-000000001236':'10000000-0000-4000-8000-00000000123'+(5+created),
     school_id:schoolId,model:b.model,orientation_id:b.orientation_id,shift_id:b.shift_id,
     title:b.title,specialty_name:b.specialty_name||null,status:'borrador',process_id:'process'+created,
     legacy_sha256:'a'.repeat(64),legacy_state:structuredClone(oldData)};
   pcis.push(p);return fulfill(route,p,201);
 }
 const p=pcis.find(x=>x.pci_id===b.pci_id);
 if(!p)return fulfill(route,{error:'PCI inexistente'},404);
 if(action==='get-school-pci')return fulfill(route,{pci:p});
 if(action==='get-school-pci-unit')return fulfill(route,units.get(p.pci_id)||{exists:false,revision:0});
 if(action==='save-school-pci-unit'){
   if(role!=='editor')return fulfill(route,{error:'Sin permiso de edición'},403);
   const prev=units.get(p.pci_id);
   if(b.expected_revision!==(prev?.revision||0))return fulfill(route,{error:'Revisión anterior'},409);
   const revision=b.expected_revision+1;
   units.set(p.pci_id,{exists:true,revision,base_version:b.base_version,document:b.document});
   return fulfill(route,{ok:true,revision,updated_at:new Date().toISOString()});
 }
 unexpected.push(action);
 return fulfill(route,{error:'Acción no simulada: '+action},404);
}
async function pageFor(role){
 const p=await browser.newPage({viewport:{width:1366,height:900}});
 p.on('pageerror',e=>pageErrors.push(e.message));
 await p.route('**/*',mockRoute);
 if(role==='school_admin')await p.addInitScript(([id,name])=>sessionStorage.setItem('pci_school_admin_session',
   JSON.stringify({token:'referente-test',role:'school_admin',school_id:id,name})),[schoolId,school.name]);
 return p;
}
const portal=origin+'/pci-orientaciones.html?school='+schoolId;
async function ready(page,id){
 await page.waitForURL(u=>u.searchParams.get('pci')===id);
 await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
 await page.locator('#offer.active').waitFor({timeout:60000});
 assert.equal(page.frames().length,1,'Constructor nativo, sin iframe');
 assert.equal(await page.evaluate(()=>PCIAplicacionV2.contexto.pci.pci_id),id);
}
try{
 const editor=await pageFor('editor');
 await editor.goto(origin+'/index.html',{waitUntil:'domcontentloaded'});
 await editor.locator('#schoolSearch').fill('Prueba');
 await editor.locator('#schoolResults button').first().waitFor({timeout:15000});
 await editor.locator('#schoolResults button').first().click();
 await editor.locator('#schoolCode').fill('PCI-TEST');
 await editor.locator('#firstName').fill('Equipo');
 await editor.locator('#lastName').fill('Prueba');
 await editor.locator('#email').fill('demo@escuela.example');
 await editor.locator('#schoolSubmit').click();
 await editor.waitForURL('**/pci-orientaciones.html?school=1235&nuevo=1',{timeout:20000});
 await editor.locator('#schoolPciCards .school-start-card').waitFor({timeout:25000});
 assert.equal(await editor.locator('#btnAddPci').isDisabled(),true,'La clave PCI no declara oferta');
 assert.equal(await editor.locator('#formCreatePci').isHidden(),true);
 assert.equal(created,0);

 const dir=await pageFor('school_admin');
 habilitada=false;
 await dir.goto(portal+'&nuevo=1&from=panel-escuela',{waitUntil:'domcontentloaded'});
 await dir.locator('#schoolPciCards .school-start-card').waitFor({timeout:25000});
 assert.equal(await dir.locator('#btnAddPci').isDisabled(),true,'La actualización retenida impide altas');
 assert.equal(await dir.locator('#formCreatePci').isHidden(),true);
 habilitada=true;
 await dir.reload({waitUntil:'domcontentloaded'});
 await dir.locator('#formCreatePci:not([hidden])').waitFor({timeout:25000});
 assert.equal(await dir.locator('#btnAddPci').isEnabled(),true,'DIR puede declarar oferta habilitada');
 await dir.selectOption('#pciModel','comun');
 await dir.selectOption('#orientation','economia_administracion');
 await dir.selectOption('#pciShift','manana');
 await dir.locator('#formCreatePci button[type="submit"]').click();
 await ready(dir,pciId);
 assert.equal(await dir.locator('#matrix .grid.levels .level').count(),5);
 assert.equal(await dir.evaluate(()=>PCIAplicacionV2.contexto.permissions.puedeEditar),false);
 assert.equal(await dir.locator('#pciV2RetrySave').count(),0,'DIR no guarda el desarrollo');
 assert.equal(created,1);
 assert.deepEqual([lastCreate.school_id,lastCreate.model,lastCreate.shift_id,lastCreate.orientation_id],
   [schoolId,'comun','manana','economia_administracion']);
 assert.equal(units.size,0);

 await editor.goto(portal,{waitUntil:'domcontentloaded'});
 await editor.locator('#schoolPciCards a[href*="pci='+pciId+'"][href*="view=oferta"]').click();
 await ready(editor,pciId);
 assert.equal(await editor.evaluate(()=>PCIAplicacionV2.contexto.permissions.puedeEditar),true);
 assert.equal(await editor.locator('#matrix .grid.levels .level').count(),5);

 await dir.goto(portal+'&nuevo=1&from=panel-escuela',{waitUntil:'domcontentloaded'});
 await dir.locator('#schoolPciCards .school-offer-card').waitFor({timeout:25000});
 assert.equal(await dir.locator('#formCreatePci').isHidden(),true,'No abrir alta automática si ya existe un PCI');
 // Otra sesión DIR abre la escuela ANTES del alta: su lista queda desactualizada.
 const dir2=await pageFor('school_admin');
 await dir2.goto(portal+'&from=panel-escuela',{waitUntil:'domcontentloaded'});
 await dir2.locator('#schoolPciCards .school-offer-card').waitFor({timeout:25000});
 // Y una tercera, también desactualizada, que intentará OTRA división (otro nombre).
 const dir3=await pageFor('school_admin');
 await dir3.goto(portal+'&from=panel-escuela',{waitUntil:'domcontentloaded'});
 await dir3.locator('#schoolPciCards .school-offer-card').waitFor({timeout:25000});
 await dir.locator('#btnAddPci').click();
 await dir.selectOption('#pciModel','comun');
 await dir.selectOption('#orientation','comunicacion');
 await dir.selectOption('#pciShift','tarde');
 await dir.locator('#formCreatePci button[type="submit"]').click();
 await ready(dir,'10000000-0000-4000-8000-000000001236');
 assert.equal(created,2);
 // La sesión desactualizada intenta el mismo PCI: el servidor lo rechaza y el trabajo no se reparte.
 await dir2.locator('#btnAddPci').click();
 await dir2.selectOption('#pciModel','comun');
 await dir2.selectOption('#orientation','comunicacion');
 await dir2.selectOption('#pciShift','tarde');
 await dir2.locator('#formCreatePci button[type="submit"]').click();
 await dir2.waitForFunction(()=>/Ya existe un PCI/.test(document.body.innerText),null,{timeout:15000});
 assert.equal(duplicadosRechazados,1,'El servidor rechaza el PCI duplicado');
 assert.equal(created,2,'No se crea un segundo PCI igual');
 assert.equal(pcis.length,2);
 assert.equal(new URL(dir2.url()).searchParams.has('pci'),false,'La sesión rechazada no abre un PCI nuevo');
 // Con la lista al día, el propio formulario lo impide sin llamar al servidor.
 await dir2.reload({waitUntil:'domcontentloaded'});
 await dir2.locator('#schoolPciCards .school-offer-card').nth(1).waitFor({timeout:25000});
 await dir2.locator('#btnAddPci').click();
 await dir2.selectOption('#pciModel','comun');
 await dir2.selectOption('#orientation','comunicacion');
 await dir2.selectOption('#pciShift','tarde');
 await dir2.locator('#formCreatePci button[type="submit"]').click();
 await dir2.waitForFunction(()=>/Ya existe un PCI con ese nombre/.test(document.body.innerText),null,{timeout:15000});
 assert.equal(duplicadosRechazados,1,'Con la lista al día no llega al servidor');
 assert.equal(created,2);
 // Divisiones distintas del mismo turno (1A / 1B): otro nombre, con confirmación explícita.
 const titulo=await dir2.locator('#pciTitleInput').inputValue();
 await dir2.fill('#pciTitleInput',titulo+' · 1B');
 let aviso='';
 dir2.once('dialog',d=>{aviso=d.message();d.dismiss();});
 await dir2.locator('#formCreatePci button[type="submit"]').click();
 await dir2.waitForTimeout(800);
 assert.match(aviso,/Ya existe un PCI de esta orientación en este turno.*otra división/s,'Se pide confirmación');
 assert.equal(created,2,'Si no se confirma, no se crea');
 dir2.once('dialog',d=>d.accept());
 await dir2.locator('#formCreatePci button[type="submit"]').click();
 await dir2.waitForURL(u=>u.searchParams.has('pci'),{timeout:20000});
 assert.equal(created,3,'Con confirmación se crea el PCI de la otra división');
 assert.equal(lastCreate.title,titulo+' · 1B');
 assert.deepEqual(pcis.filter(p=>p.orientation_id==='comunicacion'&&p.shift_id==='tarde').map(p=>p.title),[titulo,titulo+' · 1B'],'Dos divisiones, dos PCI independientes');
 // Lista desactualizada (no ve la división existente): el servidor exige la confirmación igualmente.
 // (Auditoría cruzada de 9c7a36a, hallazgo 8.)
 await dir3.locator('#btnAddPci').click();
 await dir3.selectOption('#pciModel','comun');
 await dir3.selectOption('#orientation','comunicacion');
 await dir3.selectOption('#pciShift','tarde');
 await dir3.fill('#pciTitleInput',titulo+' · 1C');
 let aviso3='';
 dir3.once('dialog',d=>{aviso3=d.message();d.dismiss();});
 await dir3.locator('#formCreatePci button[type="submit"]').click();
 await dir3.waitForFunction(()=>/Creación cancelada/.test(document.body.innerText),null,{timeout:15000});
 assert.equal(divisionSinConfirmar,1,'El servidor rechazó el alta sin confirmación');
 assert.equal(lastCreate.title,titulo+' · 1B','No se creó la división sin confirmar');
 assert.equal(created,3);
 assert.match(aviso3,/otra división/,'Se pide confirmación con la respuesta del servidor');
 assert.match(aviso3,new RegExp(titulo.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')),'El aviso nombra los PCI existentes');
 dir3.once('dialog',d=>d.accept());
 await dir3.locator('#formCreatePci button[type="submit"]').click();
 await dir3.waitForURL(u=>u.searchParams.has('pci'),{timeout:20000});
 assert.equal(created,4,'Con confirmación se crea la división desde la sesión desactualizada');
 assert.equal(lastCreate.confirmar_division,true);
 assert.equal(pcis[0].pci_id,pciId);
 assert.equal(JSON.stringify(oldData),originalSnapshot);
 assert.equal(saveLegacy,0);
 assert.deepEqual(pageErrors,[]);
 assert.deepEqual(unexpected,[]);
 console.log('E2E primer ingreso nativo: PCI solo edita; DIR declara con habilitación; dos PCI aislados; histórico intacto.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
