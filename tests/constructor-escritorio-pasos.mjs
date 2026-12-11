// Pasos de la verificación integral del Constructor en escritorio (mouse y pantalla táctil).
// Ejecutar: DISPOSITIVO=escritorio PASOS=tests/constructor-escritorio-pasos.mjs node tests/constructor-movil-browser.mjs
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// Punto visible del elemento que no queda tapado (encabezados fijos, avisos):
// es donde una persona presionaría o soltaría.
async function puntoLibre(loc,n,opcional=false){
 const p=await loc.evaluate(el=>{const r=el.getBoundingClientRect();
  for(const fy of [.5,.3,.7,.15,.85])for(const fx of [.5,.25,.75,.1,.9]){
   const x=r.left+r.width*fx,y=r.top+r.height*fy;if(x<0||y<0||x>innerWidth||y>innerHeight)continue;
   const h=document.elementFromPoint(x,y);if(h&&(h===el||el.contains(h)))return {x,y}}
  return null});
 if(!p&&opcional)return null;
 if(!p){const d=await loc.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return JSON.stringify({slot:el.dataset.slot,r:[r.left,r.top,r.width,r.height].map(Math.round),vw:innerWidth,vh:innerHeight,hit:(document.elementFromPoint(x,y)?.outerHTML||'').slice(0,160),model:window.__V2_MODAL?.model||'comun'})});assert.fail('El '+n+' del arrastre no tiene un punto visible libre '+d)}return p;
}
// Esperar a que el mapa y la bolsa terminen de redibujarse (300 ms sin cambios).
async function quieto(page){
 await page.evaluate(()=>new Promise(res=>{let t=setTimeout(fin,300);const mo=new MutationObserver(()=>{clearTimeout(t);t=setTimeout(fin,300)});
  mo.observe(document.querySelector('#offer'),{childList:true,subtree:true,attributes:true});function fin(){mo.disconnect();res()}
  setTimeout(fin,4000)}));
}
// Como una persona, empezar el arrastre lejos de los bordes de la ventana: allí
// Chromium autodesplaza la página. Se desplaza la ventana sin perder el destino.
async function alejarDeBordes(page,origen,destino){
 const vh=page.viewportSize().height,m=110;
 for(let i=0;i<3;i++){
  const a=await origen.boundingBox(),b=await destino.boundingBox();if(!a||!b)return;
  const ya=a.y+a.height/2,yb=b.y+Math.min(14,b.height/2);
  if(ya>=m&&ya<=vh-m)return;
  let d=ya<m?ya-m:ya-(vh-m);
  d=Math.max(Math.min(d,yb-m),yb-(vh-m));
  if(Math.abs(d)<1)return;
  await page.evaluate(d=>scrollBy(0,d),d);await sleep(80);
 }
}
// Mouse: arrastre HTML5 nativo de Chromium. Exige que el navegador emita dragstart.
async function arrastrarMouse(page,origen,destino){
 await destino.evaluate(e=>e.scrollIntoView({block:'center',inline:'center'}));await origen.scrollIntoViewIfNeeded();
 await alejarDeBordes(page,origen,destino);
 await quieto(page);
 // Se presiona el asa de arrastre: dentro de la tarjeta puede haber botones (p. ej.
 // «Editar nombre EDI») donde el navegador no inicia el arrastre.
 const asaMouse=origen.locator('.drag-handle, .map-grip').first();
 const pa=await puntoLibre(await asaMouse.count()&&await asaMouse.isVisible()?asaMouse:origen,'origen');
 const esperado=await origen.evaluate(e=>e.dataset.sub||e.dataset.mapId);
 await page.evaluate(()=>{window.__dragstart=0;window.__arrastrado=null;document.addEventListener('dragstart',e=>{window.__dragstart++;const n=e.target.closest?.('[data-sub],[data-map-id]');window.__arrastrado=n?.dataset.sub||n?.dataset.mapId||null},{capture:true,once:true})});
 await page.mouse.move(pa.x,pa.y);await page.mouse.down();
 await page.mouse.move(pa.x+12,pa.y+6,{steps:4});
 // Como una persona: se apunta al destino que se ve en pantalla. Si el navegador
 // desplaza la página al iniciar el arrastre (autodesplazamiento), se corrige el rumbo.
 let pb=await puntoLibre(destino,'destino');
 await page.mouse.move(pb.x,pb.y,{steps:10});
 for(let i=0;i<6;i++){await sleep(120);const q=await puntoLibre(destino,'destino',true);if(!q||Math.abs(q.x-pb.x)<2&&Math.abs(q.y-pb.y)<2)break;pb=q;await page.mouse.move(pb.x,pb.y,{steps:3})}
 await page.mouse.up();
 assert.equal(await page.evaluate(()=>window.__dragstart),1,'Chromium inició el arrastre nativo');
 assert.equal(await page.evaluate(()=>window.__arrastrado),esperado,'Se arrastró la materia indicada');
}
// Pantalla táctil: eventos táctiles reales del navegador (CDP Input.dispatchTouchEvent).
async function arrastrarTactil(page,cdp,asa,destino){
 await destino.evaluate(e=>e.scrollIntoView({block:'center',inline:'center'}));await asa.scrollIntoViewIfNeeded();
 await alejarDeBordes(page,asa,destino);
 await quieto(page);
 const {x:x0,y:y0}=await puntoLibre(asa,'asa'),{x:x1,y:y1}=await puntoLibre(destino,'destino');
 await page.evaluate(()=>{window.__touch=0;document.addEventListener('pointerdown',e=>{if(e.pointerType==='touch')window.__touch++},{capture:true,once:true})});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y:y0}]});
 for(let i=1;i<=12;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+(x1-x0)*i/12,y:y0+(y1-y0)*i/12}]});
 let fin={x:x1,y:y1};
 for(let i=0;i<6;i++){await sleep(120);const q=await puntoLibre(destino,'destino',true);if(!q||Math.abs(q.x-fin.x)<2&&Math.abs(q.y-fin.y)<2)break;fin=q;await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[fin]})}
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 assert.equal(await page.evaluate(()=>window.__touch),1,'El navegador entregó un puntero táctil');
}

// Arrastre principal con mouse (la pantalla táctil se prueba en los pasos específicos
// y en constructor-movil-pasos.mjs con iPhone e iPad emulados).
const arrastrar=(page,cdp,origen,destino)=>arrastrarMouse(page,origen,destino);
const snap=page=>page.evaluate(()=>{const s=PCIAplicacionV2.snapshot();return structuredClone(s.maps[s.active])});
const ubicado=(m,id)=>Object.entries(m.placements||{}).filter(([,v])=>v.includes(id)).map(([k])=>k);

export async function verificarModelo(p){
 const {page,cdp,origin,SCHOOL,unidades,out,resumen}=globalThis.__ctx;
 const r={modelo:p.model,pci:p.title,bolsaMouse:[],traslados:[],tactil:[],otros:[],bloqueos:[]};
 const abrir=async()=>{
  await page.goto(origin+'/pci-orientaciones.html?school='+SCHOOL.school_id+'&pci='+p.pci_id+'&view=oferta',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
  await page.locator('#offer.active').waitFor({timeout:60000});
  assert.equal(await page.evaluate(()=>PCIAplicacionV2.contexto.permissions.puedeEditar),true,'Clave PCI con edición');
 };
 // El documento remoto coincide con el estado en pantalla.
 const guardado=async(etiqueta)=>{
  for(let n=0;n<240;n++){
   const local=await snap(page),doc=unidades.get(p.pci_id)?.document,rem=doc?.v2?.maps?.[doc.v2.active];
   if(rem&&JSON.stringify(rem.placements)===JSON.stringify(local.placements)&&JSON.stringify(rem.otherSpaces||[])===JSON.stringify(local.otherSpaces||[])
     &&JSON.stringify(rem.phase2V28||null)===JSON.stringify(local.phase2V28||null))return rem;
   if(n%40===39&&await page.locator('#pciV2RetrySave').isVisible().catch(()=>false))await page.locator('#pciV2RetrySave').click();
   await sleep(150);
  }
  throw Error('Guardado no confirmado: '+etiqueta);
 };
 const verBolsa=async year=>{
  const b=page.locator('#bagContent [data-bag-year="'+year+'"], #offer [data-bag-year="'+year+'"]').first();
  if(await b.count()&&!(await b.evaluate(e=>e.classList.contains('active'))))await b.click();
 };
 const toast=()=>page.evaluate(()=>[...document.querySelectorAll('.toast,#toast')].map(e=>e.textContent.trim()).filter(Boolean).pop()||'');

 await abrir();
 // Trabajo anterior en Fase 2: desarrollo en agrupamientos con materias.
 const sembrar=async(ya)=>{
  const ids=await page.evaluate(ya=>{
   const P=window.PCIPhase2V28,gs=P.groups().filter(g=>g.subjectIds.length&&!ya.includes(g.id)).slice(0,3-ya.length);
   for(const g of gs){g.data.name='Desarrollo previo · '+g.id;g.data.synopsis='Sinopsis conservada '+g.id;
    const pool=(P.getPool?.(g.area)||[]).slice(0,2).map(c=>c.id);g.data.contents=[...new Set([...(g.data.contents||[]),...pool])]}
   if(gs.length)P.save();return gs.map(g=>g.id);
  },ya);
  if(ids.length)await guardado('desarrollo previo');
  return [...ya,...ids];
 };
 let sembrados=await sembrar([]);
 let previo=structuredClone((await snap(page)).phase2V28?.groups||{});
 // 1) Bolsa → celda con mouse, una vez por fila del mapa (FG, FO, FCT, TE, talleres, laboratorios, integración, prácticas).
 const filas=await page.evaluate(()=>[...new Set([...document.querySelectorAll('#matrix .drop[data-slot]')].map(n=>n.dataset.slot.replace(/-[cn]\d+$/,'')))].filter(k=>k!=='otrosCreate'&&!k.startsWith('otherSpace_')));
 for(const fila of filas){
  const cand=await page.evaluate(fila=>{
   const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];
   for(const slot of Object.keys(m.placements).filter(k=>k.replace(/-[cn]\d+$/,'')===fila))
    for(const id of m.placements[slot]){const sub=byId(id);
     if(sub&&Object.keys(m.placements).filter(k=>m.placements[k].includes(id)).every(k=>k.replace(/-[cn]\d+$/,'')===fila))return {slot,id,year:sub.year,name:sub.name}}
   return null;
  },fila);
  if(!cand){
   // Fila vacía: una materia de la bolsa, aún sin ubicar, que la regla admita en esa fila.
   const libre=await page.evaluate(fila=>{
    const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active],usados=new Set(Object.values(m.placements).flat());
    const slots=[...document.querySelectorAll('#matrix .drop[data-slot]')].map(n=>n.dataset.slot).filter(k=>k.replace(/-[cn]\d+$/,'')===fila);
    for(const sub of subjects())if(!usados.has(sub.id))for(const slot of slots){try{if(validTarget(slot,sub)[0])return {slot,id:sub.id,year:sub.year,name:sub.name}}catch{}}
    return null;
   },fila);
   if(!libre){r.bloqueos.push(fila+': ninguna materia de la bolsa es compatible');continue}
   await verBolsa(libre.year);
   const o=page.locator('#bagContent [data-sub="'+libre.id+'"]').first();await o.waitFor({timeout:10000});
   await arrastrar(page,cdp,o,page.locator('#matrix .drop[data-slot="'+libre.slot+'"]').first());
   await page.waitForFunction(({slot,id})=>{const s=PCIAplicacionV2.snapshot();return (s.maps[s.active].placements[slot]||[]).includes(id)},libre,{timeout:10000})
    .catch(async()=>{throw Error('Arrastre desde la bolsa sin efecto en '+libre.slot+' ('+libre.name+'): '+await toast())});
   r.bolsaMouse.push(fila+'*');continue;
  }
  // Quitar con el botón × y volver a ubicar desde la bolsa con arrastre real.
  const card=page.locator('#matrix .drop[data-slot="'+cand.slot+'"] [data-map-id="'+cand.id+'"]').first();
  if(!await card.locator('[data-rm]').count()){
   r.fijos=(r.fijos||[]).concat(fila+' ('+cand.name+'): '+(await card.evaluate(e=>e.outerHTML.slice(0,160))));continue}
  const nd=globalThis.__ctx.dialogos.length;
  await card.locator('[data-rm]').first().click();
  const quitado=await page.waitForFunction(({slot,id})=>{const s=PCIAplicacionV2.snapshot();return !(s.maps[s.active].placements[slot]||[]).includes(id)},cand,{timeout:5000}).then(()=>true,()=>false);
  if(!quitado){r.protegidos=(r.protegidos||[]).concat(fila+' ('+cand.name+'): '+(globalThis.__ctx.dialogos.slice(nd).join(' | ')||await toast()));continue}
  await verBolsa(cand.year);
  const origen=page.locator('#bagContent [data-sub="'+cand.id+'"]').first();
  await origen.waitFor({timeout:10000});
  await arrastrar(page,cdp,origen,page.locator('#matrix .drop[data-slot="'+cand.slot+'"]').first());
  await page.waitForFunction(({slot,id})=>{const s=PCIAplicacionV2.snapshot();return (s.maps[s.active].placements[slot]||[]).includes(id)},cand,{timeout:10000})
   .catch(async()=>{throw Error('Arrastre desde la bolsa sin efecto en '+cand.slot+' ('+cand.name+'): '+await toast())});
  r.bolsaMouse.push(fila);
 }
 await guardado('bolsa');
 {const g=(await snap(page)).phase2V28?.groups||{};for(const gid of sembrados)assert.deepEqual(g[gid],previo[gid],'Quitar y volver a ubicar conserva el desarrollo de '+gid)}
 sembrados=await sembrar(sembrados);assert.ok(sembrados.length>=3,'Hay desarrollo previo para verificar su conservación');
 previo=structuredClone((await snap(page)).phase2V28.groups);

 // 2) Traslado entre agrupamientos con mouse: primera combinación que las reglas admiten.
 const traslado=async(tactil)=>{
  const opciones=await page.evaluate(()=>{
   const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active],slots=[...document.querySelectorAll('#matrix .drop[data-slot]')].map(n=>n.dataset.slot);
   const term=x=>Number((x.match(/-c(\d+)$/)||[])[1]||0),out=[];
   for(const [from,ids] of Object.entries(m.placements))for(const id of ids){const sub=byId(id);if(!sub||!term(from))continue;
    for(const to of slots){if(to===from||!term(to)||to.startsWith('otrosCreate')||to.startsWith('otherSpace_'))continue;
     if((m.placements[to]||[]).includes(id))continue;
     const ea=document.querySelector('#matrix .drop[data-slot="'+from+'"]'),eb=document.querySelector('#matrix .drop[data-slot="'+to+'"]');
     if(!ea||!eb||Math.abs(ea.getBoundingClientRect().top-eb.getBoundingClientRect().top)>300)continue;
     try{if(validTarget(to,sub)[0])out.push({from,to,id,name:sub.name})}catch{}}}
   return out.slice(0,25);
  });
  for(const o of opciones){
   await sleep(400);
   const vigente=await page.evaluate(o=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];return (m.placements[o.from]||[]).includes(o.id)&&!(m.placements[o.to]||[]).includes(o.id)&&validTarget(o.to,byId(o.id))[0]},o);
   if(!vigente)continue;
   const card=page.locator('#matrix .drop[data-slot="'+o.from+'"] [data-map-id="'+o.id+'"]').first();
   if(!await card.count()||await card.getAttribute('draggable')!=='true')continue;
   const destino=page.locator('#matrix .drop[data-slot="'+o.to+'"]').first();
   if(tactil)await arrastrarTactil(page,cdp,card.locator('.map-grip').first(),destino);
   else await arrastrar(page,cdp,card,destino);
   const ok=await page.waitForFunction(o=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];return (m.placements[o.to]||[]).includes(o.id)&&!(m.placements[o.from]||[]).includes(o.id)},o,{timeout:6000}).then(()=>true,()=>false);
   if(ok)return o;
   const est=await page.evaluate(o=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];return Object.entries(m.placements).filter(([k,v])=>v.includes(o.id)).map(([k])=>k).join(',')},o);
   r.bloqueos.push((tactil?'táctil ':'')+o.name+' '+o.from+'→'+o.to+': '+await toast()+' · queda en '+est);
  }
  return null;
 };
 const t1=await traslado(false);assert.ok(t1,'Al menos un traslado entre agrupamientos con mouse: '+JSON.stringify(r.bloqueos.slice(-12)));r.traslados.push(t1.from+'→'+t1.to);
 await guardado('traslado mouse');
 const t2=await traslado(true);assert.ok(t2,'Al menos un traslado entre agrupamientos con pantalla táctil: '+JSON.stringify(r.bloqueos.slice(-12)));r.tactil.push('traslado '+t2.from+'→'+t2.to);
 await guardado('traslado táctil');

 // 3) Bolsa → celda con pantalla táctil.
 {
  const cand=await page.evaluate(()=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];
   const fila=k=>k.replace(/-[cn]\d+$/,''),donde=id=>Object.keys(m.placements).filter(k=>m.placements[k].includes(id));
   for(const slot of Object.keys(m.placements).filter(k=>/-c1$/.test(k)&&!k.startsWith('otherSpace_')))for(const id of m.placements[slot])
    if(donde(id).every(k=>fila(k)===fila(slot)))return {slot,id};return null});
  assert.ok(cand,'Materia de C1 para la prueba táctil');
  await page.locator('#matrix .drop[data-slot="'+cand.slot+'"] [data-map-id="'+cand.id+'"] [data-rm]').first().click();
  await page.waitForFunction(({slot,id})=>{const s=PCIAplicacionV2.snapshot();return !(s.maps[s.active].placements[slot]||[]).includes(id)},cand);
  await sleep(300);
  await verBolsa(1);
  const asa=page.locator('#bagContent [data-sub="'+cand.id+'"] .drag-handle').first();
  assert.ok(await asa.count(),'La bolsa ofrece asa táctil');
  await arrastrarTactil(page,cdp,asa,page.locator('#matrix .drop[data-slot="'+cand.slot+'"]').first());
  await page.waitForFunction(({slot,id})=>{const s=PCIAplicacionV2.snapshot();return (s.maps[s.active].placements[slot]||[]).includes(id)},cand,{timeout:10000})
   .catch(async()=>{throw Error('Arrastre táctil desde la bolsa sin efecto: '+await toast())});
  r.tactil.push('bolsa '+cand.slot);await guardado('bolsa táctil');
 }

 // 4) Otros formatos: EDI, Tutoría y materia agregada crean espacio propio; traslado entre espacios.
 {
  for(const nombre of ['Materia agregada integral','Segunda materia agregada integral']){
   await page.locator('#customName').fill(nombre);
   await page.locator('#customYear').selectOption('1');
   await page.locator('#addCustom').click();
   await page.locator('#bagContent [data-sub^="custom-"]').filter({hasText:nombre}).first().waitFor({timeout:10000});
  }
  await verBolsa(1);
  const flex=await page.evaluate(()=>[...document.querySelectorAll('#bagContent [data-sub]')].map(n=>n.dataset.sub).filter(id=>/custom|definicion-institucional|tutoria|-edi|edi-/.test(id)&&byId(id)?.year===1));
  assert.ok(flex.some(id=>id.startsWith('custom-')),'La materia agregada aparece en la bolsa');
  for(const fid of flex){
   const m0=await snap(page);
   for(const slot of ubicado(m0,fid)){
    const c=page.locator('#matrix .drop[data-slot="'+slot+'"] [data-map-id="'+fid+'"] [data-rm]').first();
    if(await c.count()){await c.click();await page.waitForFunction(({slot,fid})=>{const s=PCIAplicacionV2.snapshot();return !(s.maps[s.active].placements[slot]||[]).includes(fid)},{slot,fid})}
   }
   const antes=new Set(((await snap(page)).otherSpaces||[]).map(g=>g.id));
   await arrastrar(page,cdp,page.locator('#bagContent [data-sub="'+fid+'"]').first(),page.locator('#matrix .drop[data-slot="otrosCreate-c1"]').first());
   const creado=await page.waitForFunction(({fid,antes})=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active];
    const g=(m.otherSpaces||[]).find(g=>!antes.includes(g.id));return g&&(m.placements['otherSpace_'+g.id+'-c1']||[]).includes(fid)?g.id:null},{fid,antes:[...antes]},{timeout:8000}).then(h=>h.jsonValue(),()=>null);
   if(!creado){r.bloqueos.push('Otros formatos '+fid+': '+await toast());continue}
   r.otros.push(fid);
  }
  assert.ok(r.otros.some(id=>id.startsWith('custom-')),'La materia agregada crea un espacio de Otros formatos');
  await guardado('otros formatos');
  // Traslado de una materia de Otros formatos al otro espacio (integración).
  if(r.otros.length>=2){
   const [a,b]=r.otros,m=await snap(page),sa=ubicado(m,a).find(k=>k.startsWith('otherSpace_')),sb=ubicado(m,b).find(k=>k.startsWith('otherSpace_'));
   await arrastrar(page,cdp,page.locator('#matrix .drop[data-slot="'+sa+'"] [data-map-id="'+a+'"]').first(),page.locator('#matrix .drop[data-slot="'+sb+'"]').first());
   const ok=await page.waitForFunction(({a,sb})=>{const s=PCIAplicacionV2.snapshot();return (s.maps[s.active].placements[sb]||[]).includes(a)},{a,sb},{timeout:8000}).then(()=>true,()=>false);
   assert.ok(ok,'Integrar dos materias en un mismo espacio de Otros formatos: '+await toast());
   r.otros.push('integración '+a+'→'+sb);
   await guardado('integración otros formatos');
  }
 }

 // 5) Correspondencia Constructor ↔ Desarrollo Curricular.
 const corr=await page.evaluate(()=>{
  const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active],gs=window.PCIPhase2V28.groups();
  const enGrupos=new Set(gs.flatMap(g=>g.subjectIds.map(id=>g.id.replace(/-[cn]\d+$/,'')+'|'+id)));
  const faltan=[];
  for(const [slot,ids] of Object.entries(m.placements))for(const id of ids){
   if(!ids.length||!byId(id))continue;
   if(!enGrupos.has(slot.replace(/-[cn]\d+$/,'')+'|'+id))faltan.push(slot+':'+id);
  }
  const otros=gs.filter(g=>g.id.startsWith('otherSpace_')).map(g=>g.area);
  return {faltan,otros,grupos:gs.length};
 });
 assert.deepEqual(corr.faltan,[],'Toda materia del mapa tiene su agrupamiento en Desarrollo Curricular');
 assert.ok(corr.otros.length>0,'Los espacios de Otros formatos llegan a Desarrollo Curricular');
 r.desarrollo={grupos:corr.grupos,otrosFormatos:corr.otros.length};

 // 6) Conservación del desarrollo previo.
 const ahora=(await snap(page)).phase2V28.groups;
 for(const gid of sembrados)assert.deepEqual(ahora[gid],previo[gid],'Se conserva el desarrollo de '+gid);
 for(const [gid,g] of Object.entries(previo))if(g&&Object.keys(g).some(k=>k!=='contents'||g.contents.length))
  assert.deepEqual(ahora[gid],g,'Desarrollo intacto en '+gid);

 // 7) Guardado, recarga y persistencia sin nueva revisión.
 const final=await guardado('final');const revision=unidades.get(p.pci_id).revision;
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
 await sleep(3000);
 const recargado=await snap(page);
 assert.deepEqual(recargado.placements,final.placements,'La recarga conserva el mapa');
 assert.deepEqual(recargado.otherSpaces||[],final.otherSpaces||[],'La recarga conserva Otros formatos');
 assert.deepEqual(recargado.phase2V28,final.phase2V28,'La recarga conserva Desarrollo Curricular');
 assert.equal(unidades.get(p.pci_id).revision,revision,'Recargar no crea revisión');
 // Fase 2 visible tras recargar: abrir un área sembrada.
 await page.evaluate(()=>window.screen('proposal'));
 const area=await page.evaluate(ids=>{const P=window.PCIPhase2V28;return ids.map(g=>P.gb(g)?.area).find(Boolean)||P.groups()[0]?.area},sembrados);
 await page.locator('#v28home [data-area="'+area+'"]').first().click();
 await page.locator('#v28board:not([hidden])').waitFor({timeout:20000});
 await sleep(2500);
 assert.equal(await page.locator('#v28board').evaluate(e=>e.hidden),false,'El área abierta sigue abierta');
 await page.screenshot({path:resolve(out,p.model+'-desarrollo.png')});
 r.sembrados=await page.evaluate(ids=>ids.map(id=>{const g=window.PCIPhase2V28.groups().find(x=>x.id===id);return {id,visible:!!g,materias:g?.subjectIds.length||0}}),sembrados);
 r.revision=revision;resumen.push(r);
}
