// Regresión del protocolo HTML5 Drag and Drop real del constructor modal.
// Usa los handlers del archivo de producción, no dispara artificialmente drop.
// Ejecutar: node tests/drag-drop-modalidad-browser.mjs (Playwright/Chromium).
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const source=readFileSync(new URL('../src/v2-familia/v19-mapa-modalidad.js',import.meta.url),'utf8');
const line=fragment=>{
  const rows=source.split('\n').filter(l=>l.includes(fragment));
  assert.equal(rows.length,1,fragment);return rows[0].trim();
};
const move=line("e.dataTransfer.effectAllowed='move';e.dataTransfer.setData");
const over=line('el.ondragover=e=>{if(!modalWritable())');
const drop=line('el.ondrop=e=>{e.preventDefault();e.stopPropagation();el.classList.remove');
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||undefined});
try{
 const page=await browser.newPage();
 await page.setContent('<style>.subject,.placed{display:inline-block;border:1px solid;padding:20px;margin:5px}.drop{width:220px;height:110px;border:2px solid;margin:10px}</style><div class="placed" draggable="true" data-map-id="m1" data-from="a">Materia ubicada</div><div class="subject" draggable="true" data-sub="m2">Bolsa</div><div class="drop" data-slot="b">Destino</div>');
 await page.evaluate(({move,over,drop})=>{
   window.resultados=[];
   const modalWritable=()=>true;
   const decodePayload=raw=>raw.startsWith('move:')?{kind:'move',from:raw.split(':')[1],id:raw.split(':')[2]}:{kind:'subject',id:raw.slice(8)};
   const moveModal=(from,to,id)=>resultados.push(['move',from,to,id]);
   const assignModal=(to,id)=>resultados.push(['copy',to,id]);
   let el=document.querySelector('.placed'),id=el.dataset.mapId,from=el.dataset.from;
   // Los closures del handler de traslado y destino son independientes.
   eval(move);
   document.querySelector('.subject').ondragstart=e=>{e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('text/plain','subject:m2')};
   {
     const el=document.querySelector('.drop');
     eval(over);
     eval(drop);
   }
 },{move,over,drop});
 await page.locator('.subject').dragTo(page.locator('.drop'));
 await page.locator('.placed').dragTo(page.locator('.drop'));
 assert.deepEqual(await page.evaluate(()=>window.resultados),[['copy','b','m2'],['move','a','b','m1']]);
 console.log('OK: arrastre nativo de bolsa y traslado entre celdas.');
}finally{await browser.close()}
