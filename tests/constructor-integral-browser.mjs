// Verificación integral del Constructor curricular con entrada real del navegador.
// Media, Técnica y BA +15 con clave PCI: arrastre con mouse (HTML5 nativo de
// Chromium) y con pantalla táctil (Input.dispatchTouchEvent por CDP), traslados,
// Otros formatos, correspondencia con Desarrollo Curricular, guardado, recarga y
// conservación del desarrollo previo. No se disparan eventos de arrastre sintéticos.
// Ejecutar: CHROME_BIN=... node tests/constructor-integral-browser.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,relative,sep,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium} from 'playwright';

const root=process.cwd();
const MIME={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css',
 '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.woff2':'font/woff2','.txt':'text/plain'};
const SCHOOL={school_id:1990,name:'Escuela simulada · Constructor integral',cue:'SIM-1990',model:'comun'};
const TOKEN='constructor-integral-simulado';
const SOURCE={profile:'comun',areas:{},schoolName:SCHOOL.name};
const SOURCE_SHA=createHash('sha256').update(JSON.stringify(SOURCE)).digest('hex');
const id=n=>'19901990-0000-4000-8000-00000000000'+n;
const meta=(n,model,orientation_id,shift_id,title,specialty_name=null)=>({
 pci_id:id(n),school_id:SCHOOL.school_id,model,orientation_id,shift_id,title,specialty_name,
 process_id:'integral-'+n,status:'borrador',legacy_sha256:SOURCE_SHA,legacy_state:structuredClone(SOURCE)});
const PCIS=[meta(1,'comun','comunicacion','manana','Comunicación · Mañana'),
 meta(2,'tecnica','tecnica_computacion','tarde','Computación · Tarde','Computación'),
 meta(3,'ba15','economia_administracion','noche','Economía y Administración · Noche')];
const unitFor=p=>['oferta','map',p.model==='comun'?'mapa-original-v2-v1':'mapa-v2-familia-'+p.model+'-v1'];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const soloModelo=process.env.MODELO||'';

const unidades=new Map(),pageErrors=[];
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost'),file=resolve(root,'.'+decodeURIComponent(url.pathname));
  const rel=relative(root,file);if(rel==='..'||rel.startsWith('..'+sep))throw Error('fuera');
  const bytes=await readFile(file);
  res.writeHead(200,{'Content-Type':MIME[extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(bytes);
 }catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const info={role:'editor',school_id:SCHOOL.school_id,name:SCHOOL.name,cue:SCHOOL.cue,model:SCHOOL.model,
 permissions:['pci.view','pci.edit'],all_schools:false,school_ids:[SCHOOL.school_id],identity:{}};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined});
const out=resolve('test-artifacts','constructor-integral');await mkdir(out,{recursive:true});
const resumen=[];
try{
 const ctx=await browser.newContext({viewport:{width:1440,height:980},hasTouch:true});
 await ctx.addInitScript(s=>sessionStorage.setItem('pci_access_session',JSON.stringify(s)),{...info,token:TOKEN});
 await ctx.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin===origin)return route.continue();
  if(['fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname))return route.fulfill({status:200,contentType:'text/css',body:''});
  if(!/supabase\.co$/.test(url.hostname))return route.abort('blockedbyclient');
  const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'};
  const send=(v,status=200)=>route.fulfill({status,contentType:'application/json',headers:cors,body:JSON.stringify(v)});
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
  const b=req.postDataJSON()||{};
  if(url.pathname.endsWith('/pci-modelos-publicos'))return send({modelos:[]});
  if(url.pathname.endsWith('/pci-access')&&b.action==='public-catalog')return send({schools:[SCHOOL]});
  if(b.token!==TOKEN)return send({error:'no autorizado'},401);
  if(b.action==='session-info')return send(info);
  if(b.action==='list-schools')return send({schools:[SCHOOL]});
  if(Number(b.school_id)!==SCHOOL.school_id)return send({error:'ajena'},403);
  switch(b.action){
   case 'list-school-pci-conflict-backups':return send({school_id:SCHOOL.school_id,pci_id:b.pci_id,resguardos:[]});
   case 'release-status':return send({school_id:SCHOOL.school_id,enforced:false,mode:'pilot',can_create:true,source_changed:false});
   case 'list-school-pcis':return send({pcis:PCIS.map(({legacy_state,...p})=>p)});
   case 'list-school-offer-summary':return send({schools:[]});
   case 'get-school-legacy-links':return send({exists:false,revision:0,document:null,rows:[],source_model:'comun',source_updated_at:'2026-11-21T12:00:00Z'});
  }
  const p=PCIS.find(x=>x.pci_id===b.pci_id);if(!p)return send({error:'inexistente'},404);
  if(b.action==='get-school-pci')return send({pci:p});
  if(['get-school-pci-unit','save-school-pci-unit'].includes(b.action)){
   if(JSON.stringify([b.component,b.unit_kind,b.unit_id])!==JSON.stringify(unitFor(p)))return send({error:'unidad'},400);
   const prev=unidades.get(p.pci_id);
   if(b.action==='get-school-pci-unit')return send(prev||{exists:false,revision:0});
   if(b.expected_revision!==(prev?.revision||0))return send({error:'Revisión anterior'},409);
   const revision=b.expected_revision+1;
   unidades.set(p.pci_id,{exists:true,revision,base_version:b.base_version,document:structuredClone(b.document)});
   return send({ok:true,revision,updated_at:new Date().toISOString()});
  }
  return send({error:'no simulada'},404);
 });
 const page=await ctx.newPage();
 page.on('pageerror',e=>pageErrors.push(e.message));
 const cdp=await ctx.newCDPSession(page);
 globalThis.__ctx={page,cdp,origin,unidades,SCHOOL,PCIS,out,resumen};
 const {verificarModelo}=await import('./constructor-integral-pasos.mjs');
 for(const p of PCIS){if(soloModelo&&p.model!==soloModelo)continue;await verificarModelo(p)}
 assert.deepEqual(pageErrors,[],'Errores JavaScript');
 console.log(JSON.stringify(resumen,null,1));
 console.log('OK: Constructor curricular integral en '+resumen.length+' modalidades.');
}finally{await browser.close();server.close()}
