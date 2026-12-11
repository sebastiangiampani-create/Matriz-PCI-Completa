/**
 * Portal nativo V2: escenarios de integración con la aplicación real.
 * Los documentos son sintéticos y toda conexión ajena al servidor local
 * queda bloqueada o simulada. No se contacta Supabase.
 */
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,relative,sep,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';

// Arrastre nativo de Chromium con origen y destino visibles a la vez, como lo hace
// una persona: dragTo puede desplazar la página después de presionar el mouse y el
// navegador cancela el arrastre sin disparar dragstart.
export async function arrastreNativo(page,origen,destino,{x=8,y=8}={}){
 await destino.scrollIntoViewIfNeeded();
 await origen.scrollIntoViewIfNeeded();
 const a=await origen.boundingBox(),b=await destino.boundingBox(),vp=page.viewportSize();
 assert.ok(a&&b,'Origen y destino del arrastre deben estar visibles');
 for(const [n,r] of [['origen',a],['destino',b]])
  assert.ok(r.y>=0&&r.y+Math.min(y,r.height)<=vp.height&&r.x>=0&&r.x<=vp.width,'El '+n+' del arrastre quedó fuera de la vista');
 await page.evaluate(()=>{window.__arrastresNativos=0;document.addEventListener('dragstart',()=>{window.__arrastresNativos++},{capture:true,once:true})});
 await page.mouse.move(a.x+a.width/2,a.y+a.height/2);
 await page.mouse.down();
 await page.mouse.move(a.x+a.width/2+12,a.y+a.height/2+6,{steps:4});
 await page.mouse.move(b.x+x,b.y+y,{steps:12});
 await page.mouse.up();
 assert.equal(await page.evaluate(()=>window.__arrastresNativos),1,'Chromium debe iniciar un arrastre nativo');
}
const root=process.cwd();
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
 '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.txt':'text/plain'};
const SCHOOL={school_id:1885,name:'Escuela simulada · Portal nativo',cue:'SIM-1885',model:'comun'};
const TOKEN='portal-nativo-simulado';
const SOURCE={profile:'comun',areas:{},schoolName:SCHOOL.name};
const SOURCE_SHA=createHash('sha256').update(JSON.stringify(SOURCE)).digest('hex');
const id=n=>'18851885-0000-4000-8000-00000000000'+n;
const meta=(n,model,orientation_id,shift_id,title,specialty_name=null)=>({
 pci_id:id(n),school_id:SCHOOL.school_id,model,orientation_id,shift_id,title,specialty_name,
 process_id:'portal-sim-'+n,status:'borrador',legacy_sha256:SOURCE_SHA,legacy_state:structuredClone(SOURCE)
});
const MEDIA=meta(1,'comun','comunicacion','manana','Comunicación · Mañana');
const OTHER=meta(2,'comun','turismo','tarde','Turismo · Tarde');
const TECH=meta(3,'tecnica','tecnica_computacion','tarde','Computación · Tarde','Computación');
const BA=meta(4,'ba15','economia_administracion','noche','Economía y Administración · Noche');
const infoFor=escenario=>({role:escenario==='multipci'?'admin':'editor',school_id:SCHOOL.school_id,name:SCHOOL.name,cue:SCHOOL.cue,model:SCHOOL.model,permissions:['pci.view','pci.edit'],all_schools:escenario==='multipci',school_ids:[SCHOOL.school_id],identity:{}});
const levels={comun:5,tecnica:6,ba15:4};
const unitFor=p=>['oferta','map',p.model==='comun'?'mapa-original-v2-v1':'mapa-v2-familia-'+p.model+'-v1'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export async function probarPortalNativo(escenario){
 assert.ok(['media','familia','multipci'].includes(escenario));
 const pcis=structuredClone(escenario==='media'?[MEDIA,OTHER]:escenario==='familia'?[MEDIA,TECH,BA]:[MEDIA]);
 const info=infoFor(escenario);
 const unidades=new Map(),writes=[],unexpected=[],pageErrors=[];
 const out=resolve('test-artifacts','portal-nativo-'+escenario);
 await mkdir(out,{recursive:true});
 const server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost'),file=resolve(root,'.'+decodeURIComponent(url.pathname));
   const rel=relative(root,file);
   if(rel==='..'||rel.startsWith('..'+sep))throw Error('Ruta fuera del repositorio');
   const bytes=await readFile(file);
   res.writeHead(200,{'Content-Type':MIME[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
   res.end(bytes);
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const home=origin+'/pci-orientaciones.html?school='+SCHOOL.school_id;
 let browser;
 try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN});
  const ctx=await browser.newContext({viewport:{width:1440,height:980}});
  await ctx.addInitScript(s=>sessionStorage.setItem('pci_access_session',JSON.stringify(s)),{...info,token:TOKEN});
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===origin)return route.continue();
   if(['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname))
    return route.fulfill({status:200,contentType:'text/css',body:''});
   if(!/supabase\.co$/.test(url.hostname))return route.abort('blockedbyclient');
   const send=(value,status=200)=>route.fulfill({status,contentType:'application/json',
    headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'},
    body:JSON.stringify(value)});
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'}});
   const b=req.postDataJSON()||{};
   if(url.pathname.endsWith('/pci-modelos-publicos'))return send({modelos:[]});
   if(url.pathname.endsWith('/pci-access')&&b.action==='public-catalog')return send({schools:[SCHOOL]});
   if(b.token!==TOKEN)return send({error:'Sesión no autorizada en simulación'},401);
   if(b.action==='session-info')return send(info);
   if(b.action==='list-schools')return send({schools:[SCHOOL]});
   if(Number(b.school_id)!==SCHOOL.school_id)return send({error:'Escuela ajena'},403);
   switch(b.action){
    case 'list-school-pci-conflict-backups':return send({school_id:SCHOOL.school_id,pci_id:b.pci_id,resguardos:[]});
    case 'release-status':return send({school_id:SCHOOL.school_id,enforced:false,mode:'pilot',can_create:true,source_changed:false});
    case 'list-school-pcis':return send({pcis:pcis.map(({legacy_state,...p})=>p)});
    case 'list-school-offer-summary':return send({schools:[]});
    case 'get-school-legacy-links':return send({exists:false,revision:0,document:null,rows:[],source_model:'comun',source_updated_at:'2026-11-21T12:00:00Z'});
    case 'create-school-pci':{
     if(escenario!=='multipci'||pcis.length!==1||b.model!=='ba15'||b.orientation_id!==BA.orientation_id||b.shift_id!==BA.shift_id)
      return send({error:'Alta inesperada'},400);
     const p={...structuredClone(BA),title:b.title};
     pcis.push(p);return send(p,201);
    }
   }
   const p=pcis.find(x=>x.pci_id===b.pci_id);
   if(!p){unexpected.push(b.action);return send({error:'PCI inexistente'},404);}
   if(b.action==='get-school-pci')return send({pci:p});
   if(['get-school-pci-unit','save-school-pci-unit'].includes(b.action)){
    if(JSON.stringify([b.component,b.unit_kind,b.unit_id])!==JSON.stringify(unitFor(p)))
      return send({error:'Unidad y modalidad incompatibles.'},400);
    const prev=unidades.get(p.pci_id);
    if(b.action==='get-school-pci-unit')return send(prev||{exists:false,revision:0});
    if(b.expected_revision!==(prev?.revision||0))return send({error:'Revisión anterior'},409);
    if(b.document?.pciId!==p.pci_id||b.document?.model!==p.model||b.document?.schoolId!==SCHOOL.school_id)
      return send({error:'Documento ajeno'},400);
    const revision=b.expected_revision+1;
    unidades.set(p.pci_id,{exists:true,revision,base_version:b.base_version,document:structuredClone(b.document)});
    writes.push({pci:p.pci_id,revision,unit:b.unit_id});
    return send({ok:true,revision,updated_at:new Date().toISOString()});
   }
   unexpected.push(b.action);return send({error:'Acción no simulada'},404);
  });
  const page=await ctx.newPage();
  page.on('pageerror',e=>pageErrors.push(e.message));
  const listo=async p=>{
   await page.waitForURL(u=>u.searchParams.get('pci')===p.pci_id);
   await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
   await page.locator('#offer.active').waitFor({timeout:60000});
   assert.equal(page.frames().length,1,'No se debe abrir un iframe');
   assert.equal(await page.evaluate(()=>PCIAplicacionV2.contexto.pci.pci_id),p.pci_id);
   assert.equal(await page.evaluate(()=>PCIAplicacionV2.contexto.permissions.puedeEditar),true,'Clave de edición habilitada');
   assert.equal(await page.locator('#matrix .grid.levels .level').count(),levels[p.model]);
   assert.equal(await page.locator('#matrix .term').count(),levels[p.model]*2+1);
  };
  const inicio=async ()=>{
   await page.goto(home,{waitUntil:'domcontentloaded'});
   await page.locator('#schoolPciCards .school-offer-card').first().waitFor({timeout:30000});
   assert.equal(await page.locator('#schoolPciCards .school-offer-card').count(),pcis.length);
  };
  const abrir=async p=>{
   await page.locator('#schoolPciCards a[href*="pci='+p.pci_id+'"][href*="view=oferta"]').click();
   await listo(p);
  };
  const volver=async ()=>{
   await page.locator('#pciV2BackSchool').click();
   await page.locator('#panel.active').waitFor({timeout:30000});
   await page.locator('#pciV2BackSchool').click();
   await page.waitForURL(u=>!u.searchParams.has('pci'));
   await page.locator('#schoolPciCards .school-offer-card').first().waitFor({timeout:30000});
  };
  const esperarGuardado=async(p,probe)=>{
   for(let n=0;n<200;n++){
    const doc=unidades.get(p.pci_id)?.document;
    if(doc?.v2?.maps?.[doc.v2.active]?.placements?.[probe.slot]?.includes(probe.subject))return;
    await sleep(150);
   }
   throw Error('No se confirmó el arrastre en el documento remoto simulado de '+p.title);
  };
  const arrastrar=async p=>{
   const probe=await page.evaluate(model=>{
    let from,target,slot,subject;
    if(model==='comun'){
     slot='matematica-n1';subject='fg-1-matematica';
     from=document.querySelector('#bagContent [data-sub="'+subject+'"]');
     target=document.querySelector('#matrix [data-slot="'+slot+'"]');
    }else{
     const subjects=window.__V2_MODAL.subjects,rows=V2ModalMap.rowDefs();
     from=[...document.querySelectorAll('#bagContent [data-sub]')].find(node=>{
      const s=subjects.find(item=>item.id===node.dataset.sub);return s&&s.year===1&&s.origin==='FG';
     });
     if(!from)throw Error('Bolsa FG vacía');
     const item=subjects.find(s=>s.id===from.dataset.sub);subject=item.id;
     const row=rows.find(r=>V2ModalMap.canAssign(r.k+(r.annual?'-n':'-c')+(r.annual?item.year:item.year*2-1),item)[0]);
     if(!row)throw Error('Sin espacio compatible');
     slot=row.k+(row.annual?'-n':'-c')+(row.annual?item.year:item.year*2-1);
     target=document.querySelector('#matrix [data-slot="'+slot+'"]');
    }
    if(!from||!target)throw Error('Origen o destino de arrastre ausente');
    return {slot,subject};
   },p.model);
   // Usar un arrastre real del navegador y exigir una transición de estado.
   // Una materia prearmada no puede hacer pasar una prueba sin movimiento.
   const celda=page.locator('#matrix .drop[data-slot="'+probe.slot+'"]').first();
   const tarjeta=()=>celda.locator('[data-map-id="'+probe.subject+'"]');
   if(await tarjeta().count()){
    await tarjeta().locator('[data-rm="'+probe.subject+'"]').click();
   }
   await tarjeta().waitFor({state:'detached',timeout:15000});
   const materia=page.locator('#bagContent [data-sub="'+probe.subject+'"]').first();
   assert.equal(await materia.getAttribute('draggable'),'true','La sesión de edición debe poder arrastrar');
   await arrastreNativo(page,materia,celda);
   await tarjeta().waitFor({timeout:15000});
   if(await page.locator('#pciV2RetrySave').isVisible())await page.locator('#pciV2RetrySave').click();
   await esperarGuardado(p,probe);
   await page.screenshot({path:resolve(out,p.model+'-'+p.pci_id+'.png'),fullPage:false});
   return probe;
  };
  const probarOtros=async p=>{
   const nombre='Materia institucional de prueba';
   await page.locator('#customName').fill(nombre);
   await page.locator('#customYear').selectOption('1');
   await page.locator('#addCustom').click();
   const materia=page.locator('#bagContent [data-sub]').filter({hasText:nombre});
   await materia.waitFor({timeout:15000});
   const subject=await materia.getAttribute('data-sub');
   assert.ok(subject?.startsWith('custom-'));
   const nuevo=page.locator('#matrix .drop[data-slot="otrosCreate-c1"]');
   await arrastreNativo(page,materia,nuevo);
   const buscar=async()=>page.evaluate(id=>{
    const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];
    return Object.keys(m.placements).find(k=>/^otherSpace_.+-c1$/.test(k)&&m.placements[k].includes(id))||null;
   },subject);
   await page.waitForFunction(id=>document.querySelector('#matrix .drop[data-slot^="otherSpace_"][data-slot$="-c1"] [data-map-id="'+id+'"]'),subject,{timeout:15000});
   const origen=await buscar();assert.ok(origen,'El arrastre crea un agrupamiento real');
   await esperarGuardado(p,{slot:origen,subject});
   const ficha=page.locator('#matrix .drop[data-slot="'+origen+'"] [data-map-id="'+subject+'"]');
   await arrastreNativo(page,ficha,nuevo);
   await page.waitForFunction(({id,old})=>{
    const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];
    return Object.keys(m.placements).some(k=>k!==old&&/^otherSpace_.+-c1$/.test(k)&&m.placements[k].includes(id))&&!m.placements[old]?.includes(id);
   },{id:subject,old:origen},{timeout:15000});
   const slot=await buscar();assert.ok(slot&&slot!==origen,'Traslado nativo entre agrupamientos');
   await esperarGuardado(p,{slot,subject});
   if(p.model!=='comun'){
    const visible=await page.evaluate(k=>PCIPhase2V28.groups().some(g=>g.id===k&&g.area==='Otros formatos pedagógicos'),slot);
    assert.equal(visible,true,'El grupo tiene destino visible de Desarrollo Curricular');
   }
   const doc=unidades.get(p.pci_id).document.v2,m=doc.maps[doc.active];
   assert.equal(Boolean(m.placements[slot.replace(/-c1$/,'-c2')]?.includes(subject)),p.model!=='ba15','Conservar la duración de la modalidad');
   assert.ok(!m.placements[origen]?.includes(subject),'No duplicar la materia al trasladar');
   return {slot,subject};
  };
  await inicio();
  for(const sel of ['#historicalPciLink','#homeHistoricalPciLink'])
   assert.equal(await page.locator(sel).evaluate(el=>el.tagName),'BUTTON',sel+' es el botón vigente de descarga');
  // La descarga histórica entrega el resguardo, no abre el editor antiguo.
  // En la portada el botón visible es #homeHistoricalPciLink (el otro vive en el panel lateral).
  const download=page.waitForEvent('download');
  await page.locator('#homeHistoricalPciLink').click();
  const file=await download;
  assert.equal(writes.length,0,'Descargar la FG anterior no escribe');
  const data=JSON.parse(await readFile(await file.path(),'utf8'));
  assert.equal(data.school_id,SCHOOL.school_id);
  assert.deepEqual(data.original_state,SOURCE);
  const tested=[];
  const targets=escenario==='media'?[MEDIA,OTHER]:escenario==='familia'?[TECH,BA]:[MEDIA];
  for(const p of targets){
   const previous=structuredClone([...unidades.entries()].filter(([k])=>k!==p.pci_id));
   await abrir(p);const probe=await arrastrar(p);
   const institucional=escenario!=='multipci'?await probarOtros(p):null;
   if(escenario==='media'&&p===OTHER){
    const propio=await page.evaluate(()=>PCIAplicacionV2.snapshot());
    assert.deepEqual(Object.keys(propio.maps),[propio.active],'Cada PCI de Media trae solo su propio mapa');
   }
   await sleep(1500);const mapasAntes=JSON.stringify(unidades.get(p.pci_id).document.v2.maps);
   await volver();await sleep(1500);
   // Hallazgo residual: en Técnica y BA +15 el paso por el panel puede guardar
   // contenedores institucionales vacíos; esa escritura no altera el mapa.
   assert.equal(JSON.stringify(unidades.get(p.pci_id).document.v2.maps),mapasAntes,'Volver a la escuela no altera el mapa');
   const saved=unidades.get(p.pci_id);assert.ok(saved.revision>=1);
   const revisionAntes=saved.revision;
   await abrir(p);
   await page.locator('#matrix [data-slot="'+probe.slot+'"] [data-map-id="'+probe.subject+'"]').waitFor({timeout:20000});
   if(institucional)await page.locator('#matrix [data-slot="'+institucional.slot+'"] [data-map-id="'+institucional.subject+'"]').waitFor({timeout:20000});
   await sleep(1500);
   assert.equal(unidades.get(p.pci_id).revision,revisionAntes,'Reabrir un PCI no crea revisión');
   assert.deepEqual([...unidades.entries()].filter(([k])=>k!==p.pci_id),previous,'Otro PCI fue alterado');
   tested.push({p,probe});await volver();
  }
  if(escenario==='multipci'){
   const mediaBefore=structuredClone(unidades.get(MEDIA.pci_id));
   await page.locator('#btnAddPci').click();
   await page.selectOption('#pciModel','ba15');
   await page.selectOption('#orientation',BA.orientation_id);
   await page.selectOption('#pciShift',BA.shift_id);
   await page.locator('#formCreatePci button[type=submit]').click();
   await listo(BA);const probe=await arrastrar(BA);
   await volver();assert.equal(pcis.length,2);
   assert.deepEqual(unidades.get(MEDIA.pci_id),mediaBefore);
   await abrir(BA);
   await page.locator('#matrix [data-slot="'+probe.slot+'"] [data-map-id="'+probe.subject+'"]').waitFor({timeout:20000});
   await volver();
   // El PCI recién creado también abre su Desarrollo curricular desde la tarjeta.
   await page.locator('#schoolPciCards a[href*="pci='+BA.pci_id+'"][href*="view=desarrollo"]').click();
   await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
   await page.locator('#v28home').waitFor({state:'visible',timeout:30000});
   assert.equal(page.frames().length,1);
   assert.deepEqual(unidades.get(MEDIA.pci_id),mediaBefore,'Operar BA +15 no altera Media');
   await volver();
  }
  assert.deepEqual(pcis.map(p=>p.legacy_state),pcis.map(()=>SOURCE));
  assert.ok(writes.length>=targets.length);
  assert.deepEqual(unexpected,[],'Operaciones remotas inesperadas');
  assert.deepEqual(pageErrors,[],'Errores JavaScript');
  console.log('PORTAL NATIVO OK · '+escenario+' · '+JSON.stringify(writes));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
}
