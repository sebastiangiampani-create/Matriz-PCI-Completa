import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.117.3';

// API multi-PCI independiente de pci-access. Solamente crea registros nuevos y
// guarda unidades curriculares aisladas; NUNCA actualiza pci_proposals.data.
// Reutiliza la misma firma de sesion institucional ya verificada en pci-access.
const cors={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'authorization,x-client-info,apikey,content-type',
 'Access-Control-Allow-Methods':'POST,OPTIONS',
 'Content-Type':'application/json',
 'Cache-Control':'no-store',
};
const endpoint=Deno.env.get('SUPABASE_URL');
const secret=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if(!endpoint||!secret)throw Error('Faltan credenciales de servicio del proyecto.');
const db=createClient(endpoint,secret,{auth:{persistSession:false,autoRefreshToken:false}});
const encoder=new TextEncoder(),decoder=new TextDecoder();
// Control de altas por escuela (pilotos): DESACTIVADO salvo PCI_RELEASE_ENFORCED='1'.
// Decisión de Sebastián (2026-12-10): la conducción de cada escuela (clave DIR) crea sus PCI;
// no se requiere habilitación central. Los duplicados siguen bloqueados (índice y RPC).
const RELEASE_ENFORCED=Deno.env.get('PCI_RELEASE_ENFORCED')==='1';
const ALLOWED_MODELS=['comun','tecnica','ba15'];
const ALLOWED_SHIFTS=['manana','tarde','vespertino','noche'];
// Clave canónica de PCI: copia literal de src/aplicacion-v2/clave-pci.mjs (verificada por prueba).
// CLAVE-PCI-INICIO
const ESPACIOS_PG=/(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+/g;
const recortarTituloPci=x=>String(x??'').replace(/^(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+|(?:[^\S\uFEFF]|[\u001C-\u001F\u0085])+$/g,'');
const recortarEspecialidadPci=x=>String(x??'').replace(/^ +| +$/g,'');
const nombrePci=x=>String(x??'').replace(ESPACIOS_PG,' ').replace(/^ +| +$/g,'').toLowerCase();
const especialidadPci=x=>recortarEspecialidadPci(x).toLowerCase();
const ofertaPci=x=>[x.model,x.model==='tecnica'?especialidadPci(x.specialty_name):String(x.orientation_id||''),x.shift_id].join('|');
const clavePci=x=>ofertaPci(x)+'|'+nombrePci(x.title);
// CLAVE-PCI-FIN
const validSchool=id=>Number.isSafeInteger(Number(id))&&Number(id)>=1001;
const validUuid=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:cors});
const err=(message,status=400)=>json({error:message},status);
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v);
const clean=(v,max=180)=>String(v??'').trim().slice(0,max);
const fromUrlBase64=part=>{
 const normalized=part.replace(/-/g,'+').replace(/_/g,'/');
 const binary=atob(normalized+'='.repeat((4-normalized.length%4)%4));
 return Uint8Array.from(binary,c=>c.charCodeAt(0));
};
let verificationKey;
async function verifySessionToken(token){
 if(typeof token!=='string'||token.length>10000)return null;
 const [body,signature,...rest]=token.split('.');
 if(!body||!signature||rest.length)return null;
 try{
  if(!verificationKey)verificationKey=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const good=await crypto.subtle.verify('HMAC',verificationKey,fromUrlBase64(signature),encoder.encode(body));
  if(!good)return null;
  const session=JSON.parse(decoder.decode(fromUrlBase64(body)));
  if(!object(session)||!Number.isSafeInteger(session.exp)||session.exp<Date.now()
     ||!['admin','user','editor','school_admin'].includes(session.role))return null;
  // Tokens de usuarios internos deben contrastarse con permisos y adscripciones actuales.
  if(session.role==='user'){
   if(!session.user_id)return null;
   const {data,error}=await db.from('pci_users').select('is_active,permissions,all_schools,profile_key,username,first_name,last_name,email').eq('id',session.user_id).maybeSingle();
   if(error||!data||!data.is_active)return null;
   const links=await db.from('pci_user_schools').select('school_id').eq('user_id',session.user_id);
   if(links.error)return null;
   return {...session,permissions:Array.isArray(data.permissions)?data.permissions:[],
      all_schools:!!data.all_schools,school_ids:(links.data||[]).map(x=>Number(x.school_id)),
      profile_key:data.profile_key,username:data.username,
      identity:{first_name:data.first_name,last_name:data.last_name,email:data.email}};
  }
  return session;
 }catch{return null}
}
function isScoped(s,sid){
 if(s.role==='admin')return true;
 if(s.role==='user')return !!s.all_schools||(s.school_ids||[]).map(Number).includes(sid);
 return Number(s.school_id)===sid;
}
function canRead(s){
 return s.role==='admin'||s.role==='editor'||s.role==='school_admin'
   ||(s.role==='user'&&(s.permissions||[]).some(x=>x==='pci.view'||x==='pci.edit'));
}
function canEdit(s){
 return s.role==='admin'||s.role==='editor'
   ||(s.role==='user'&&(s.permissions||[]).includes('pci.edit'));
}
function canDeclareOrientations(s){
 // Solo la conducción de la escuela (DIR) y la administración institucional
 // pueden dar de alta orientaciones, modalidades y turnos o asignar históricos.
 // La clave PCI permite editar contenidos, pero NO crear/modificar oferta.
 return s.role==='admin'||s.role==='school_admin'||
   (s.role==='user'&&(s.permissions||[]).includes('institutional.view')&&
      (s.permissions||[]).includes('keys.manage'));
}
function actor(s){
 const id=s.identity||{};
 return clean([id.first_name,id.last_name].filter(Boolean).join(' ')||id.email||s.username||s.user||s.role,160);
}
async function rpc(name,args){
 const {data,error}=await db.rpc(name,args);
 if(error)throw Error('Error de base de datos ('+(error.code||'RPC')+'): '+clean(error.message,220));
 return data;
}
async function authorizedPci(s,body,requireEdit=false){
 const sid=Number(body.school_id),pci_id=body.pci_id;
 if(!validSchool(sid)||!validUuid(pci_id)||!isScoped(s,sid)||!(requireEdit?canEdit(s):canRead(s)))
  throw Error('Sin permiso de acceso a este PCI.');
 const p=await rpc('pci_workspace_get_pci_v1',{p_school_id:sid,p_pci_id:pci_id});
 if(!p||Number(p.school_id)!==sid||p.pci_id!==pci_id)
  throw Error('No se encontró el PCI en la escuela autorizada.');
 return p;
}
function allowedUnit(p,body){
 const component=body.component,kind=body.unit_kind,base=body.base_version;
 const existing={
  comun:[['fg','area','fg-sec-aprende-v2/1'],['oferta','map','oferta-pci-orientacion-v1'],['fo','space','fo-sec-aprende-v2/1']],
  tecnica:[['oferta','map','oferta-tecnica-v1'],['fo','space','fo-tecnica-v1']],
  ba15:[['oferta','map','oferta-ba15-constructor-v1']]
 };
 const v2={
  comun:['mapa-original-v2-v1','v2-original-embedded-v1'],
  tecnica:['mapa-v2-familia-tecnica-v1','v2-familia-tecnica-20261120/1'],
  ba15:['mapa-v2-familia-ba15-v1','v2-familia-ba15-20261120/1']
 }[p.model];
 // Los resguardos de conflictos tienen su propia ruta: la genérica no los lee ni los escribe.
 const reservado=typeof body.unit_id==='string'&&body.unit_id.toLowerCase().startsWith('resguardo-conflicto-');
 const validId=typeof body.unit_id==='string'&&body.unit_id.length>0&&body.unit_id.length<=240&&!reservado;
 return validId&&(
  (existing[p.model]||[]).some(x=>x[0]===component&&x[1]===kind&&x[2]===base)||
  (component==='oferta'&&kind==='map'&&v2&&body.unit_id===v2[0]&&base===v2[1])
 );
}
function documentIsScoped(p,body){
 const d=body.document;
 if(!object(d))return false;
 // Sobre completo del motor V2 por PCI. No se admite un documento
 // ajeno, ni mezclas de orientaciones/turnos, ni modificación de la identidad.
 const v2Versions={
  comun:'v2-original-embedded-v1',
  tecnica:'v2-familia-tecnica-20261120/1',
  ba15:'v2-familia-ba15-20261120/1'
 };
 if(body.component==='oferta'&&body.unit_kind==='map'&&
    body.base_version===v2Versions[p.model]){
  const v=d.v2;
  return d.schema===body.base_version&&d.model===p.model
   &&Number(d.schoolId)===Number(p.school_id)
   &&d.pciId===p.pci_id&&d.orientationId===p.orientation_id
   &&d.shiftId===p.shift_id&&d.processId===p.process_id
   &&d.legacySha256===p.legacy_sha256
   &&object(v)&&typeof v.active==='string'&&v.active.length>0&&v.active.length<=150
   &&Array.isArray(v.selected)&&v.selected.length===1&&v.selected[0]===v.active
   &&object(v.maps)&&Object.keys(v.maps).length>0&&Object.keys(v.maps).length<=80&&object(v.maps[v.active])
   &&(!v.maps[v.active].placements||object(v.maps[v.active].placements))
   &&(!v.institutional||object(v.institutional));
 }
 // Mantener compatibilidad 1:1 con los documentos anteriores.
 if(p.model==='ba15'){
  return body.component==='oferta'&&d.schema==='ba15-constructor-v1'
   &&Number(d.schoolId)===Number(p.school_id)&&d.pciId===p.pci_id
   &&d.orientationId===p.orientation_id&&d.shiftId===p.shift_id
   &&Array.isArray(d.niveles)&&d.niveles.length===4
   &&d.niveles.every((level,i)=>level?.nivel===i+1&&Array.isArray(level.espacios));
 }
 return Number(d.school_id)===Number(p.school_id)&&d.pci_id===p.pci_id
   &&d.orientation_id===p.orientation_id&&d.original_sha256===p.legacy_sha256
   &&(p.model!=='tecnica'||(d.model==='tecnica'&&d.process_id===p.process_id));
}

/**
 * Asignación de trabajo histórico por escuela, usando la unidad de articulación
 * V1 ya soportada por Supabase. Una sola revisión transaccional relaciona
 * TODOS los PCI de la escuela. No modifica el documento FG histórico.
 */
const LEGACY_LINK_UNIT={
 p_orientation_id:'_general',p_process_id:'vinculos-historicos-v1',
 p_component:'articulacion',p_unit_kind:'link',p_unit_id:'asignacion-trabajo-anterior'
};
const LEGACY_LINK_SCHEMA='pci-vinculos-historicos-v1';
function historicalGroupRows(original){
 const out=[],seen=new Set();
 const areas=original?.areas;
 if(!object(areas))return out;
 for(const [area,section] of Object.entries(areas)){
  for(const group of Array.isArray(section?.groups)?section.groups:[]){
   const id=String(group?.id??'').trim();
   if(!area||!id||id.length>160||area.length>160)continue;
   const key=JSON.stringify([area,id]);
   if(seen.has(key))continue;
   seen.add(key);
   const items=Array.isArray(group.items)?group.items:[];
   const plans=Array.isArray(group.plansBimestrales)?group.plansBimestrales:[];
   // Match the conservative client inventory: nonempty custom contents and
   // development without catalog IDs are historical work as well.
   const hasText=['synopsis','summary','objective','objectives','context','problemContext','practice','practiceAxis']
     .some(k=>String(group?.[k]??'').trim().length>0);
   const hasPlan=(group.plansBimestrales!==undefined&&!Array.isArray(group.plansBimestrales))||
     plans.some(p=>!object(p)||String(p?.synopsis??'').trim().length>0||
       String(p?.objectives??'').trim().length>0||(p.autoName===false&&String(p.name??'').trim().length>0)||
       Array.isArray(p?.contentIds)&&p.contentIds.length>0||
       Object.values(p?.stages||{}).some(st=>typeof st==='string'?!!st.trim():
         object(st)&&Object.values(st).some(v=>String(v??'').trim().length>0)));
   const hasOwnContents=(Array.isArray(group.customItems)&&group.customItems.length>0)||
     (Array.isArray(group.contentIds)&&group.contentIds.length>0);
   out.push({area,id,name:clean(group.name||group.label||id,160),
    contents:items.length,plans:plans.length,hasWork:items.length>0||hasOwnContents||hasText||hasPlan});
  }
 }
 return out;
}
async function schoolLegacySource(sid){
 const {data,error}=await db.from('pci_proposals')
  .select('data,updated_at').eq('school_id',sid).maybeSingle();
 if(error)throw error;
 if(!data||!object(data.data))throw Error('La fuente histórica de esta escuela no está disponible.');
 return data;
}
async function fetchLegacyLinks(sid){
 return rpc('pci_collab_get_unit_v1',{p_school_id:sid,...LEGACY_LINK_UNIT});
}
async function listPcisForLinks(sid){
 const result=await rpc('pci_workspace_list_pcis_v1',{p_school_id:sid});
 return Array.isArray(result)?result:[];
}
function validateLegacyAssignment(input,sourceRows,pcis,sid,updated){
 if(!object(input)||input.schema!==LEGACY_LINK_SCHEMA||
    Number(input.school_id)!==sid||String(input.source_updated_at||'')!==String(updated)||
    !Array.isArray(input.assignments)||input.assignments.length>4000)
   throw Error('Versión o origen de asignación histórica incompatibles. Actualizá antes de guardar.');
 const valid=new Set(sourceRows.map(r=>JSON.stringify([r.area,r.id])));
 const pciMap=new Map(pcis.map(p=>[p.pci_id,p]));
 const seen=new Set(),entries=[];
 for(const item of input.assignments){
  if(!object(item))throw Error('Vínculo inválido.');
  const area=clean(item.area,161),id=clean(item.id,161);
  if(!area||!id||area.length>160||id.length>160)throw Error('Área o agrupamiento inválido.');
  const key=JSON.stringify([area,id]);
  if(seen.has(key)||!valid.has(key))throw Error('Agrupamiento duplicado o inexistente en el documento original.');
  seen.add(key);
  const kind=String(item.kind||''),mode=String(item.mode||'');
  if(!['general','orientada','tecnica'].includes(kind)||!['all','selected'].includes(mode))
    throw Error('Tipo de vínculo histórico inválido.');
  const ids=item.pci_ids;
  if(!Array.isArray(ids)||ids.length>pcis.length||
     ids.some(id=>typeof id!=='string'||!validUuid(id))||
     new Set(ids).size!==ids.length||ids.some(id=>!pciMap.has(id)))
    throw Error('Existe un PCI ajeno a la escuela o repetido.');
  if(mode==='all'&&(kind!=='general'||ids.length))
    throw Error('Solo la FG compartida puede asignarse a todos los PCI.');
  const targets=ids.map(id=>pciMap.get(id));
  if(kind==='orientada'){
   if(targets.some(p=>!['comun','ba15'].includes(p.model))||
      new Set(targets.map(p=>p.model+':'+p.orientation_id)).size>1)
     throw Error('El trabajo orientado debe pertenecer a una misma orientación y modelo, aunque tenga varios turnos.');
  }
  if(kind==='tecnica'){
   if(targets.some(p=>p.model!=='tecnica')||
      new Set(targets.map(p=>p.orientation_id)).size>1)
     throw Error('El trabajo técnico debe pertenecer a una misma especialidad, aunque tenga varios turnos.');
  }
  entries.push({area,id,kind,mode,pci_ids:ids});
 }
 return {schema:LEGACY_LINK_SCHEMA,school_id:sid,source_updated_at:String(updated),assignments:entries};
}

Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return err('Solo POST.',405);
 try{
  if(Number(req.headers.get('content-length')||0)>1400000)return err('Solicitud demasiado grande.',413);
  let body;
  try{body=await req.json()}catch{return err('JSON inválido.')}
  if(!object(body))return err('Solicitud inválida.');
  const action=String(body.action||'');
  if(action==='health')return json({ok:true,service:'pci-multipci',mode:'additive',legacy_writes:false,release_control:1,release_enforced:RELEASE_ENFORCED});
  const s=await verifySessionToken(body.token);
  if(!s)return err('Sesión inválida o vencida.',401);
  if(action==='session-info'){
   return json({role:s.role,username:s.username||s.user||'',
      profile_key:s.profile_key||'',permissions:s.role==='admin'?['pci.view','pci.edit','institutional.view']:(s.permissions||[]),
      all_schools:s.role==='admin'?true:!!s.all_schools,school_ids:s.school_ids||[],identity:s.identity||null,superadmin:s.role==='admin'});
  }
  // Inventario y habilitación de pilotos: únicamente superadministración.
  // No devolver claves ni documentos curriculares completos.
  if(action==='release-inventory'){
   if(s.role!=='admin')return err('Solo administración.',403);
   const schools=await rpc('pci_release_inventory_v1',{});
   if(!Array.isArray(schools))return err('Inventario de actualización no disponible.',503);
   return json({schools,enforced:RELEASE_ENFORCED});
  }
  if(action==='release-set-pilot'){
   if(s.role!=='admin')return err('Solo administración.',403);
   const sid=Number(body.school_id),mode=String(body.mode||''),revision=Number(body.expected_revision);
   const hash=String(body.source_hash||''),note=clean(body.note,500);
   if(!validSchool(sid)||!['held','pilot'].includes(mode)||!Number.isSafeInteger(revision)||revision<0||
      !/^[a-f0-9]{32}$/.test(hash)||note.length<5)return err('Revisión o justificación inválida.',400);
   const inventory=await rpc('pci_release_inventory_v1',{});
   const row=Array.isArray(inventory)?inventory.find(r=>Number(r.school_id)===sid):null;
   if(!row)return err('Escuela no encontrada.',404);
   // Un piloto sin PCI previo solo puede activarse si no hay trabajo detectable.
   // Ante cualquier trabajo previo (incluidas plantillas), exigir otra etapa de
   // homologación. Los pilotos existentes pueden conservar/reanudar sus PCI.
   if(mode==='pilot'&&Number(row.pcis)===0&&
      ['contents','custom_contents','plans','text_groups'].some(k=>row[k]===null||row[k]===''||!Number.isSafeInteger(Number(row[k]))||Number(row[k])!==0))
    return err('Hay trabajo histórico pendiente de validación. No se habilitó la escuela.',409);
   if(row.source_hash!==hash||Number(row.revision)!==revision)
    return err('El origen o la revisión cambió. Actualizá el inventario.',409);
   const result=await rpc('pci_release_set_pilot_v1',{
     p_school_id:sid,p_mode:mode,p_expected_revision:revision,p_source_hash:hash,
     p_actor:actor(s),p_note:note
   });
   if(result?.ok!==true)return json(result||{ok:false,error:'No se confirmó la actualización.'},409);
   return json(result);
  }
  if(action==='list-schools'){
   if(!canRead(s)||!['admin','user'].includes(s.role))return err('Sin permiso.',403);
   const response=await db.from('pci_proposals').select('school_id,data').gte('school_id',1001).order('school_id');
   if(response.error)throw response.error;
   return json({schools:(response.data||[]).filter(row=>isScoped(s,Number(row.school_id)))
    .map(row=>({school_id:row.school_id,name:row.data?.schoolName||'Escuela '+row.school_id,cue:row.data?._meta?.cue||'',model:row.data?.profile==='tecnica'?'tecnica':'comun'}))});
  }
  if(action==='list-school-offer-summary'){
   // El panel general distingue la matriz histórica (pci_proposals.data.profile)
   // de los PCI activos en pci_workspace.pcis. Solo lectura, una consulta.
   const permitted=s.role==='admin'||s.role==='user'&&
     Array.isArray(s.permissions)&&s.permissions.includes('dashboard.view');
   if(!permitted)return err('Sin permiso para consultar el panel general.',403);
   const list=await rpc('pci_workspace_portfolio_summary_v1',{});
   if(!Array.isArray(list))return err('El inventario de PCI no está disponible.',503);
   const authorized=list.filter(row=>validSchool(Number(row.school_id))&&
     isScoped(s,Number(row.school_id)));
   return json({schools:authorized});
  }
  if(action==='create-school-v2'){
   if(s.role!=='admin')return err('Solo administración.',403);
   const name=clean(body.name,150),cue=clean(body.cue,35).toUpperCase(),email=clean(body.email,180),year=Number(body.year);
   if(name.length<3||!/^[A-Z0-9./_-]{3,35}$/.test(cue)||!Number.isSafeInteger(year)||year<2020||year>2100)return err('Datos de escuela incompletos.');
   for(let attempt=0;attempt<4;attempt++){
    const code='PCI-'+String(crypto.getRandomValues(new Uint32Array(1))[0]%10000).padStart(4,'0');
    const primary='DIR-'+crypto.randomUUID().replace(/-/g,'').slice(0,8).toUpperCase();
    const {data,error}=await db.rpc('pci_workspace_create_school_v1',{
     p_name:name,p_cue:cue,p_email:email,p_year:year,p_edit_code:code,p_primary_code:primary,p_actor:actor(s)});
    if(!error)return json({...data,edit_code:code,primary_code:primary});
    if(error.code!=='23505')throw error;
   }
   return err('No se pudo asignar una clave única. No se creó ninguna escuela.',409);
  }
  const sid=Number(body.school_id);
  if(!validSchool(sid)||!isScoped(s,sid)||!canRead(s))return err('Escuela fuera del alcance autorizado.',403);
  if(action==='release-status'){
   const status=await rpc('pci_release_status_v1',{p_school_id:sid});
   if(!object(status)||Number(status.school_id)!==sid)return err('Estado de actualización no disponible.',503);
   // Sólo controla altas nuevas, nunca la lectura ni el guardado de PCI existentes.
   return json({school_id:sid,enforced:RELEASE_ENFORCED,mode:status.mode,
      source_changed:status.source_changed!==false,can_create:!RELEASE_ENFORCED||status.mode==='pilot'&&status.source_changed===false});
  }
  if(action==='get-school-reconciliation-source'){
   // Mismo alcance de escuela y PCI que el documento histórico congelado.
   // Exclusivamente lectura: no se altera snapshot, vínculos, claves ni matriz.
   const p=await authorizedPci(s,body);
   const [source,saved,pcis]=await Promise.all([schoolLegacySource(sid),fetchLegacyLinks(sid),listPcisForLinks(sid)]);
   if(saved?.exists&&(saved.document?.schema!==LEGACY_LINK_SCHEMA||Number(saved.document?.school_id)!==sid))
     return err('Vínculos históricos incompatibles: revisión necesaria.',409);
   if(!pcis.some(x=>x.pci_id===p.pci_id))return err('No se confirmó el destino de la conciliación.',409);
   return json({school_id:sid,pci_id:p.pci_id,source_updated_at:String(source.updated_at),
      legacy_state:{profile:source.data.profile??null,areas:source.data.areas??{}},
      links:saved?.exists?saved.document:null,links_revision:Number(saved?.revision)||0,
      pcis:pcis.map(x=>({pci_id:x.pci_id,model:x.model,orientation_id:x.orientation_id,shift_id:x.shift_id,status:x.status}))});
  }
  if(action==='get-school-legacy-links'){
   const [source,saved]=await Promise.all([schoolLegacySource(sid),fetchLegacyLinks(sid)]);
   if(saved?.exists&&
      (saved?.document?.schema!==LEGACY_LINK_SCHEMA||Number(saved.document.school_id)!==sid))
     return err('Existe una asignación histórica incompatible; revisión manual necesaria.',409);
   return json({source_updated_at:source.updated_at,
     source_model:source.data?.profile==='tecnica'?'tecnica':'comun',
     rows:historicalGroupRows(source.data),
     revision:Number(saved?.revision)||0,
     document:saved?.exists?saved.document:null,
     exists:!!saved?.exists
   });
  }
  if(action==='save-school-legacy-links'){
   if(!canDeclareOrientations(s))return err('Sin permiso para asignar trabajo anterior a los PCI.',403);
   const source=await schoolLegacySource(sid);
   if(String(body.document?.source_updated_at||'')!==String(source.updated_at))
     return err('El documento histórico fue actualizado mientras asignabas. No se guardó nada: actualizá la escuela y conciliá los cambios.',409);
   const pcis=await listPcisForLinks(sid);
   const document=validateLegacyAssignment(body.document,historicalGroupRows(source.data),pcis,sid,source.updated_at);
   if(encoder.encode(JSON.stringify(document)).byteLength>300000)return err('Asignación demasiado extensa.',413);
   const expected=Number(body.expected_revision);
   if(!Number.isSafeInteger(expected)||expected<0)return err('Revisión esperada inválida.');
   const result=await rpc('pci_collab_save_unit_v1',{
     p_school_id:sid,...LEGACY_LINK_UNIT,
     p_base_version:'pci-articulacion-fg-fo/1',
     p_expected_revision:expected,p_document:document,p_actor:actor(s)
   });
   if(result?.code==='stale_revision'||result?.status===409)return json(result,409);
   if(result?.ok!==true)return err('Supabase no confirmó el vínculo histórico.',409);
   return json({...result,linked_groups:document.assignments.length});
  }
  if(action==='list-school-pcis'){
   const list=await rpc('pci_workspace_list_pcis_v1',{p_school_id:sid});
   return json({pcis:Array.isArray(list)?list:[]});
  }
  if(action==='create-school-pci'){
   if(!canDeclareOrientations(s))return err('Sin permiso para declarar orientaciones.',403);
   if(RELEASE_ENFORCED){
    const status=await rpc('pci_release_status_v1',{p_school_id:sid});
    if(!object(status)||Number(status.school_id)!==sid||status.mode!=='pilot'||status.source_changed!==false)
     return err('La creación de nuevos PCI de esta escuela está pendiente de revisión de actualización.',409);
   }
   const model=String(body.model||''),shift=String(body.shift_id||''),title=recortarTituloPci(body.title);
   if(!ALLOWED_MODELS.includes(model)||!ALLOWED_SHIFTS.includes(shift)||title.length<3||title.length>150)return err('Modelo, turno o título inválido.');
   const orientation=model==='tecnica'?'':String(body.orientation_id||'');
   const specialty=model==='tecnica'?recortarEspecialidadPci(body.specialty_name):null;
   if(model==='tecnica'&&(!specialty||specialty.length<3||specialty.length>150))return err('Seleccioná una especialidad.');
   if(model!=='tecnica'&&!/^[a-z][a-z0-9_]{2,79}$/.test(orientation))return err('Orientación inválida.');
   // Entre los no archivados, no se admite otro PCI con igual modalidad, orientación
   // (o especialidad técnica), turno y nombre: evita repartir el trabajo entre dos PCI
   // iguales creados por error. Sí se admiten divisiones distintas (1A, 1B) con otro nombre.
   // El índice único pcis_unico_vigente_v1 cubre además las altas simultáneas.
   const nueva=clavePci({model,orientation_id:orientation,specialty_name:specialty,shift_id:shift,title});
   const vigentes=(await listPcisForLinks(sid)).filter(x=>x.status!=='archivado');
   const existente=vigentes.find(x=>clavePci(x)===nueva);
   if(existente)return json({error:'Ya existe un PCI con ese nombre para esa modalidad, orientación y turno. Abrí el existente o usá otro nombre (por ejemplo, la división).',
     code:'PCI_DUPLICADO',pci_id:existente.pci_id},409);
   // Otra división del mismo turno (otro nombre): exige confirmación explícita, también con listas desactualizadas.
   const oferta=ofertaPci({model,orientation_id:orientation,specialty_name:specialty,shift_id:shift});
   const hermanos=vigentes.filter(x=>ofertaPci(x)===oferta);
   // Compatibilidad durante el cambio de versión: la página anterior (sin protocolo_alta)
   // no sabe pedir la confirmación; para ella se conserva el comportamiento previo. Los
   // duplicados siguen bloqueados igual (comprobación previa, RPC e índice único).
   const confirmada=body.protocolo_alta===2?body.confirmar_division===true:true;
   if(hermanos.length&&!confirmada)
    return json({error:'Ya existe un PCI de esta orientación en este turno. Confirmá que se trata de otra división o comisión.',
      code:'PCI_DIVISION_REQUIERE_CONFIRMACION',existentes:hermanos.map(x=>({pci_id:x.pci_id,title:x.title}))},409);
   let newPci;
   try{
    newPci=await rpc('pci_workspace_create_pci_confirmed_v1',{
     p_school_id:sid,p_orientation_id:orientation,p_title:title,p_actor:actor(s),
     p_model:model,p_shift_id:shift,p_specialty_name:specialty,p_confirmar_division:confirmada});
   }catch(error){
    if(/\(23505\)/.test(String(error?.message||'')))
     return json({error:'Ya existe un PCI con ese nombre para esa modalidad, orientación y turno. Abrí el existente o usá otro nombre (por ejemplo, la división).',code:'PCI_DUPLICADO'},409);
    throw error;
   }
   if(newPci?.ok===false&&['PCI_DUPLICADO','PCI_DIVISION_REQUIERE_CONFIRMACION'].includes(newPci.code))return json(newPci,409);
   return json(newPci,201);
  }
  if(action==='get-school-pci'){
   const p=await authorizedPci(s,body);
   return json({pci:p});
  }
  // Resguardo en servidor de cambios en conflicto (409). Se guarda como una
  // unidad propia del mismo PCI (oferta/map, unit_id 'resguardo-conflicto-v1/…'):
  // nunca pisa la unidad vigente, conserva historial y es recuperable desde
  // cualquier computadora. Mismo alcance y permisos que el guardado normal.
  // El índice es segmentado (1000 por segmento, sin descartar entradas) y se
  // repara de forma idempotente en cada guardado, reintento o pedido explícito.
  if(['save-school-pci-conflict-backup','list-school-pci-conflict-backups','get-school-pci-conflict-backup','index-school-pci-conflict-backup'].includes(action)){
   const saving=action==='save-school-pci-conflict-backup'||action==='index-school-pci-conflict-backup';
   const p=await authorizedPci(s,body,saving);
   const v2Base={comun:'v2-original-embedded-v1',tecnica:'v2-familia-tecnica-20261120/1',ba15:'v2-familia-ba15-20261120/1'}[p.model];
   if(!v2Base)return err('Modalidad sin resguardo disponible.',400);
   const unidad=unit_id=>({p_school_id:sid,p_orientation_id:p.orientation_id,p_process_id:p.process_id,
     p_component:'oferta',p_unit_kind:'map',p_unit_id:unit_id});
   const SEGMENTO=1000,segId=n=>'resguardo-conflicto-v1/indice/'+n;
   const canon=v=>JSON.stringify(v,(k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(c=>[c,x[c]])):x);
   const leerIndice=async()=>{
    const segmentos=[];
    for(let n=1;n<=10000;n++){
     const r=await rpc('pci_collab_get_unit_v1',unidad(segId(n)));
     if(!r?.exists){segmentos.push({n,revision:0,lista:[]});break;}
     const lista=Array.isArray(r.document?.resguardos)?r.document.resguardos:[];
     segmentos.push({n,revision:Number(r.revision)||0,lista});
     if(lista.length<SEGMENTO)break;
    }
    return segmentos;
   };
   const todos=segmentos=>segmentos.flatMap(x=>x.lista);
   const idValido=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
   if(action==='list-school-pci-conflict-backups'){
    // Fuente autoritativa: historial de unidades reales, independiente del índice auxiliar.
     const cursor=Math.max(0,Number.isSafeInteger(Number(body.cursor))?Number(body.cursor):0);
     const limite=Math.min(100,Math.max(1,Number.isSafeInteger(Number(body.limit))?Number(body.limit):20));
     const pagina=await rpc('pci_collab_list_conflict_backups_v1',{p_school_id:sid,p_orientation_id:p.orientation_id,
       p_process_id:p.process_id,p_base_version:v2Base,p_cursor:cursor,p_limit:limite});
     return json({school_id:sid,pci_id:p.pci_id,...pagina});
    }
    if(!idValido(body.backup_id))return err('Identificador de resguardo inválido.');
   const backupId=body.backup_id.toLowerCase(),unitId='resguardo-conflicto-v1/'+backupId;
   const registrar=async(revisionBase)=>{
     try {
    const entrada={backup_id:backupId,fecha:new Date().toISOString(),actor:actor(s),
      revision_base:Number.isSafeInteger(Number(revisionBase))?Number(revisionBase):null};
    for(let intento=0;intento<6;intento++){
     const segmentos=await leerIndice();
     if(todos(segmentos).some(x=>x?.backup_id===backupId))return true;
     let destino=segmentos[segmentos.length-1];
     if(destino.lista.length>=SEGMENTO)destino={n:destino.n+1,revision:0,lista:[]};
     const r=await rpc('pci_collab_save_unit_v1',{...unidad(segId(destino.n)),p_base_version:v2Base,p_expected_revision:destino.revision,
       p_document:{schema:'pci-resguardo-conflicto-indice/2',pci_id:p.pci_id,segmento:destino.n,resguardos:[...destino.lista,entrada]},p_actor:actor(s)});
     if(r?.ok===true)return true;
    }
    return false;
     } catch { return false; } // Metadata auxiliar: nunca invalida el documento confirmado.
    };
    const actual=await rpc('pci_collab_get_unit_v1',unidad(unitId));
   if(action==='get-school-pci-conflict-backup'){
    if(!actual?.exists)return err('Resguardo inexistente.',404);
    return json({school_id:sid,pci_id:p.pci_id,backup_id:backupId,revision:Number(actual.revision),
      updated_at:actual.updated_at??null,document:actual.document});
   }
   if(action==='index-school-pci-conflict-backup'){
    // Reparación explícita e idempotente: solo indexa un resguardo existente.
    if(!actual?.exists)return err('Resguardo inexistente.',404);
    const indexado=await registrar(body.base_revision);
    return json({ok:indexado,backup_id:backupId,indexado},indexado?200:503);
   }
   if(!['borrador','en_revision'].includes(p.status))return err('PCI cerrado para edición.',403);
   const scoped={...body,component:'oferta',unit_kind:'map',base_version:v2Base};
   if(!documentIsScoped(p,scoped))return err('Documento ajeno o estructura incompatible.',400);
   if(encoder.encode(JSON.stringify(body.document)).byteLength>950000)return err('Documento curricular demasiado grande.',413);
   const expected=Number(body.expected_revision);
   if(!Number.isSafeInteger(expected)||expected<0)return err('Revisión esperada inválida.');
   const vigente=actual?.exists?Number(actual.revision)||0:0;
   if(expected!==vigente){
    // Reintento tras una respuesta perdida: mismo documento ya confirmado → éxito idempotente.
    if(actual?.exists&&expected===vigente-1&&canon(actual.document)===canon(body.document)){
     const indexado=await registrar(body.base_revision);
     return json({ok:true,revision:vigente,backup_id:backupId,repetido:true,indexado,localizable:true});
    }
    if(actual?.exists)await registrar(body.base_revision);
    return json({ok:false,status:409,code:'stale_revision',current_revision:vigente,backup_id:backupId},409);
   }
   const result=await rpc('pci_collab_save_unit_v1',{...unidad(unitId),p_base_version:v2Base,
     p_expected_revision:expected,p_document:body.document,p_actor:actor(s)});
   if(result?.status===409||result?.code==='stale_revision')return json(result,409);
   if(result?.ok!==true)return err('El servidor no confirmó el resguardo.',409);
   // El documento ya está a salvo; el índice se repara aquí o en el próximo intento.
   const indexado=await registrar(body.base_revision);
   return json({...result,backup_id:backupId,indexado,localizable:true});
  }
  if(action==='get-school-pci-unit'||action==='save-school-pci-unit'){
   const saving=action==='save-school-pci-unit';
   const p=await authorizedPci(s,body,saving);
   if(!allowedUnit(p,body))return err('Unidad y modalidad incompatibles.',400);
   const base={
    p_school_id:sid,p_orientation_id:p.orientation_id,p_process_id:p.process_id,
    p_component:body.component,p_unit_kind:body.unit_kind,p_unit_id:body.unit_id
   };
   if(!saving){
    const data=await rpc('pci_collab_get_unit_v1',base);
    if(data?.exists&&data?.base_version!==body.base_version)return err('Versión curricular diferente: no se cargó el documento.',409);
    return json(data);
   }
   if(!['borrador','en_revision'].includes(p.status))return err('PCI cerrado para edición.',403);
   if(!documentIsScoped(p,body))return err('Documento ajeno o estructura incompatible.',400);
   const document=body.document;
   if(encoder.encode(JSON.stringify(document)).byteLength>950000)return err('Documento curricular demasiado grande.',413);
   const expected=Number(body.expected_revision);
   if(!Number.isSafeInteger(expected)||expected<0)return err('Revisión esperada inválida.');
   const result=await rpc('pci_collab_save_unit_v1',{
      ...base,p_base_version:body.base_version,p_expected_revision:expected,
      p_document:document,p_actor:actor(s)
   });
   if(result?.status===409||result?.code==='stale_revision')return json(result,409);
   if(result?.ok!==true)return err('El servidor no confirmó el guardado.',409);
   return json(result);
  }
  return err('Acción no disponible en este servicio.',404);
 }catch(error){
  console.error('pci-multipci error',error?.message||error);
  const message=String(error?.message||'No se pudo completar la operación.');
  const permission=message.includes('permiso')||message.includes('autorizado')||message.includes('ajeno');
  return err(permission?'Sin permiso para esta operación.':'La operación no se completó. Revisá los datos y reintentá.',permission?403:500);
 }
});
