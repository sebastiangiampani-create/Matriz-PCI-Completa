// Arrastre táctil en iPhone/iPad (emulados): desde la bolsa hasta un espacio fuera de
// la pantalla, con autodesplazamiento. Ejecutar:
//   DISPOSITIVO=iphone node tests/constructor-movil-browser.mjs
import assert from 'node:assert/strict';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const res=[];
export async function verificarModelo(p){
 const {page,cdp,origin,SCHOOL}=globalThis.__ctx;
 // El PCI anterior puede estar navegando (guardar y volver): esperar y reintentar.
 const url=origin+'/pci-orientaciones.html?school='+SCHOOL.school_id+'&pci='+p.pci_id+'&view=oferta';
 for(let i=0;;i++){try{await page.goto(url,{waitUntil:'domcontentloaded'});break}
  catch(e){if(i>=3||!/ERR_ABORTED|interrupted/.test(e.message))throw e;await sleep(1500)}}
 await page.waitForFunction(()=>document.body.dataset.pciV2Ready==='true',null,{timeout:60000});
 await sleep(3500);
 const st=()=>page.evaluate(()=>{const s=PCIAplicacionV2.snapshot();return s.maps[s.active].placements});
 // Materia del mapa en la fila más baja posible, quitada y vuelta a ubicar desde la bolsa.
 const cand=await page.evaluate(()=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active],fila=k=>k.replace(/-[cn]\d+$/,'');
  const cands=[];for(const [slot,ids] of Object.entries(m.placements))for(const id of ids){const el=document.querySelector('#matrix .drop[data-slot="'+slot+'"] [data-map-id="'+id+'"] [data-rm]');
   const donde=Object.keys(m.placements).filter(k=>m.placements[k].includes(id));if(el&&donde.every(k=>fila(k)===fila(slot))&&byId(id)?.year===1)cands.push({slot,id,y:el.getBoundingClientRect().top+scrollY})}
  cands.sort((a,b)=>b.y-a.y);return cands[0]||null});
 let c2=cand;
 if(cand){
  await page.locator('#matrix .drop[data-slot="'+cand.slot+'"] [data-map-id="'+cand.id+'"] [data-rm]').first().tap();
  await page.waitForFunction(c=>{const s=PCIAplicacionV2.snapshot();return !(s.maps[s.active].placements[c.slot]||[]).includes(c.id)},cand,{timeout:8000});
 }else{
  c2=await page.evaluate(()=>{const s=PCIAplicacionV2.snapshot(),m=s.maps[s.active],usados=new Set(Object.values(m.placements).flat());
   const slots=[...document.querySelectorAll('#matrix .drop[data-slot]')].map(n=>({s:n.dataset.slot,y:n.getBoundingClientRect().top+scrollY})).sort((a,b)=>b.y-a.y);
   for(const {s} of slots){if(s.startsWith('otros'))continue;for(const sub of subjects())if(sub.year===1&&!usados.has(sub.id)&&document.querySelector('#bagContent [data-sub="'+sub.id+'"]')){try{if(validTarget(s,sub)[0])return {slot:s,id:sub.id}}catch{}}}return null});
  assert.ok(c2,'Materia candidata');
 }
 const cand_=c2;
 await sleep(800);
 const yb=page.locator('#offer [data-bag-year="1"]').first();if(await yb.count())await yb.tap().catch(()=>{});await sleep(600);
 // Ubicar la materia de la bolsa en el centro de la pantalla.
 const asa=page.locator('#bagContent [data-sub="'+cand_.id+'"] .drag-handle').first();
 await asa.evaluate(e=>{e.scrollIntoView({block:'center'})});await sleep(400);
 const a=await asa.boundingBox();assert.ok(a,'Asa visible');
 const vh=page.viewportSize().height,x0=a.x+a.width/2,y0=a.y+a.height/2;
 const destinoY=()=>page.evaluate(s=>{const r=document.querySelector('#matrix .drop[data-slot="'+s+'"]').getBoundingClientRect();return {top:r.top,bottom:r.bottom,x:r.left+Math.min(20,r.width/2)}},cand_.slot);
 const d0=await destinoY();
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y:y0}]});
 for(let i=1;i<=8;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0,y:y0+(vh-10-y0)*i/8}]});
 let d,ok=false;for(let i=0;i<150;i++){await sleep(80);d=await destinoY();if(d.top>vh*0.3&&d.bottom<vh*0.8){ok=true;break}
  if(d.top<vh*0.3){break}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0,y:vh-10-(i%2)}]})}
 const scrolled=ok;
 await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0,y:vh/2}]});await sleep(200);d=await destinoY();
 const px=d.x,py=Math.max(d.top+12,Math.min(d.bottom-8,d.top+20));
 for(let i=1;i<=6;i++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x0+(px-x0)*i/6,y:vh/2+(py-vh/2)*i/6}]});
 await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 const ubicada=await page.waitForFunction(c=>{const s=PCIAplicacionV2.snapshot();return (s.maps[s.active].placements[c.slot]||[]).includes(c.id)},cand_,{timeout:6000}).then(()=>true,()=>false);
 const toast=await page.evaluate(()=>[...document.querySelectorAll('.toast,#toast')].map(e=>e.textContent.trim()).filter(Boolean).pop()||'');
 res.push({modelo:p.model,slot:cand_.slot,distanciaInicial:Math.round(d0.top-y0),autodesplazo:scrolled,ubicada,toast:ubicada?'':toast});
 console.log('MOVIL',JSON.stringify(res[res.length-1]));
 assert.ok(scrolled,'La página se desplaza durante el arrastre táctil ('+p.model+')');
 assert.ok(ubicada,'La materia queda ubicada en el destino ('+p.model+')');
}
