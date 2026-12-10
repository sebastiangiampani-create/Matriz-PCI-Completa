import test from 'node:test';
import assert from 'node:assert/strict';
import { needsReview, canPilot } from '../src/release-admin.mjs';
import { readFileSync } from 'node:fs';
const blank={contents:0,custom_contents:0,plans:0,text_groups:0,pcis:0};
test('A new school without detected work may become a pilot',()=>{
 assert.equal(needsReview(blank),false); assert.equal(canPilot(blank),true);
});
for(const field of ['contents','custom_contents','plans','text_groups']){
 test('Historical '+field+' blocks a new pilot',()=>{
  const row={...blank,[field]:1}; assert.equal(needsReview(row),true); assert.equal(canPilot(row),false);
 });
}
test('Existing PCI can resume without overwriting historical work',()=>{
 assert.equal(canPilot({...blank,contents:42,pcis:1}),true);
});
test('Unknown numeric counts do not authorize a new pilot',()=>{
 assert.equal(canPilot({...blank,contents:undefined}),false);
});
// Decisión de Sebastián (2026-12-10): la conducción crea sus PCI; el control por escuela es opcional (='1').
test('New creation gate is opt-in and follows existing permission check',()=>{
 const source=readFileSync(new URL('../supabase/functions/pci-multipci/index.ts',import.meta.url),'utf8');
 assert.match(source,/Deno\.env\.get\('PCI_RELEASE_ENFORCED'\)==='1'/);
 const create=source.slice(source.indexOf("if(action==='create-school-pci')"),source.indexOf("if(action==='get-school-pci')"));
 assert.ok(create.indexOf('canDeclareOrientations(s)')>=0);
 assert.ok(create.indexOf('canDeclareOrientations(s)')<create.indexOf('if(RELEASE_ENFORCED)'));
 assert.match(create,/status\.mode!=='pilot'/);
 assert.match(create,/status\.source_changed!==false/);
});
test('Inventory and pilot decisions require superadministration',()=>{
 const source=readFileSync(new URL('../supabase/functions/pci-multipci/index.ts',import.meta.url),'utf8');
 assert.match(source,/if\(action==='release-inventory'\)\{\s*if\(s\.role!=='admin'\)/);
 assert.match(source,/if\(action==='release-set-pilot'\)\{\s*if\(s\.role!=='admin'\)/);
});
