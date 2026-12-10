// Prueba SQL real de la migración preparada, SOLO en una base local descartable.
// No usa credenciales institucionales y no permite host remoto ni una base común.
import pg from 'pg';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const cfg={host:process.env.PGHOST||'127.0.0.1',port:Number(process.env.PGPORT||54329),
 user:process.env.PGUSER||'postgres',database:process.env.PGDB||'pci_auditoria_pr84',password:process.env.PGPASSWORD};
if(!['127.0.0.1','localhost','::1'].includes(cfg.host)||cfg.database!=='pci_auditoria_pr84')
 throw Error('Solo base local descartable pci_auditoria_pr84.');
const c=new pg.Client(cfg),a=new pg.Client(cfg),b=new pg.Client(cfg);
await c.connect();await a.connect();await b.connect();
const q=(s,p)=>c.query(s,p), migrate=readFileSync(new URL('../supabase/migrations/20261209233000_pci_unico_vigente_v1.sql',import.meta.url),'utf8');
try{
 assert.equal((await q("select current_database() db")).rows[0].db,'pci_auditoria_pr84');
 assert.equal((await q("select count(*)::int n from pg_namespace where nspname in ('pci_workspace','pci_collaboration')")).rows[0].n,0,
  'La base de prueba debe estar vacía; nunca se borra un esquema existente');
 await q(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
 END $$;
 CREATE SCHEMA pci_workspace;CREATE SCHEMA pci_collaboration;
 CREATE TABLE pci_workspace.pcis(pci_id uuid primary key default gen_random_uuid(),school_id int not null,
 orientation_id text not null,process_id text not null default gen_random_uuid()::text,title text not null,model text not null,
 shift_id text not null,specialty_name text,status text not null default 'borrador' check(status in ('borrador','en_revision','publicado','archivado')));
 CREATE TABLE pci_collaboration.units(school_id int not null,orientation_id text not null,process_id text not null,
 component text not null,unit_kind text not null,unit_id text not null,base_version text not null,revision bigint not null,
 document jsonb not null,updated_by text not null,updated_at timestamptz not null default clock_timestamp(),
 primary key(school_id,orientation_id,process_id,component,unit_kind,unit_id));
 CREATE TABLE pci_collaboration.unit_history(LIKE pci_collaboration.units INCLUDING DEFAULTS,
 id bigint generated always as identity primary key,
 unique(school_id,orientation_id,process_id,component,unit_kind,unit_id,revision));
 CREATE FUNCTION public.pci_workspace_create_pci_v2(p_school_id int,p_orientation_id text,p_title text,p_actor text,p_model text,p_shift_id text,p_specialty_name text)
 RETURNS jsonb LANGUAGE sql VOLATILE AS $$
  WITH p AS (INSERT INTO pci_workspace.pcis(school_id,orientation_id,title,model,shift_id,specialty_name)
    VALUES(p_school_id,CASE WHEN p_model='tecnica' THEN 'tecnica_'||substr(encode(sha256(convert_to(lower(btrim(p_specialty_name)),'UTF8')),'hex'),1,16) ELSE p_orientation_id END,
    btrim(p_title),p_model,p_shift_id,p_specialty_name) RETURNING *) SELECT to_jsonb(p)||jsonb_build_object('ok',true) FROM p;
 $$;`);
 const alta=(db,t,o='economia_administracion',sh='manana',st='borrador')=>db.query(
  "insert into pci_workspace.pcis(school_id,orientation_id,title,model,shift_id,status) values(1001,$1,$2,'comun',$3,$4)",[o,t,sh,st]);
 await alta(c,'Economía · Mañana');await alta(c,'economía  ·  mañana');
 await assert.rejects(()=>q(migrate),/Hay PCI duplicados vigentes/);
 assert.equal((await q("select count(*)::int n from pg_indexes where indexname='pcis_unico_vigente_v1'")).rows[0].n,0);
 assert.equal((await q("select count(*)::int n from pci_workspace.pcis")).rows[0].n,2);
 // Solo filas sintéticas de la base descartable.
 await q('delete from pci_workspace.pcis');
 await q(migrate);
 assert.equal((await q("select count(*)::int n from pg_indexes where indexname='pcis_unico_vigente_v1'")).rows[0].n,1);
 await alta(c,'Economía · Mañana');
 await assert.rejects(()=>alta(c,'  ECONOMÍA\t·   Mañana '),{code:'23505'});
 await alta(c,'Economía · Mañana · 1B');
 await alta(c,'Economía · Mañana','economia_administracion','tarde');
 await alta(c,'Economía · Mañana','turismo');
 await q("update pci_workspace.pcis set status='archivado' where title='Economía · Mañana · 1B'");
 await alta(c,'Economía · Mañana · 1B');
 const permisos=await q(`select
  has_function_privilege('anon','public.pci_collab_list_conflict_backups_v1(integer,text,text,text,bigint,integer)','execute') anon_list,
  has_function_privilege('authenticated','public.pci_workspace_create_pci_confirmed_v1(integer,text,text,text,text,text,text,boolean)','execute') auth_create,
  has_function_privilege('service_role','public.pci_collab_list_conflict_backups_v1(integer,text,text,text,bigint,integer)','execute') sr_list,
  has_function_privilege('service_role','public.pci_workspace_create_pci_confirmed_v1(integer,text,text,text,text,text,text,boolean)','execute') sr_create`);
 assert.deepEqual(permisos.rows[0],{anon_list:false,auth_create:false,sr_list:true,sr_create:true});
 const crear=async(db,t,confirmar=false,model='comun',specialty=null)=>{
  const r=await db.query("select public.pci_workspace_create_pci_confirmed_v1(1001,'turismo',$1,'prueba',$2,'noche',$3,$4) dato",[t,model,specialty,confirmar]);
  return r.rows[0].dato;
 };
 // Dos solicitudes ven inicialmente una oferta vacía. El bloqueo debe impedir
 // crear la segunda división sin confirmación, incluso con nombres distintos.
 await a.query('begin');await b.query('begin');
 assert.equal((await crear(a,'Turismo · 1A')).ok,true);
 const pb=crear(b,'Turismo · 1B');
 await new Promise(r=>setTimeout(r,200));
 await a.query('commit');
 const segunda=await pb;await b.query('commit');
 assert.equal(segunda.code,'PCI_DIVISION_REQUIERE_CONFIRMACION');
 assert.equal((await crear(c,'Turismo · 1B',true)).ok,true);
 assert.equal((await crear(c,'  turismo · 1b  ',true)).code,'PCI_DUPLICADO');
 assert.equal((await crear(c,'Técnica 1A',false,'tecnica','Computación')).ok,true);
 assert.equal((await crear(c,'Técnica 1B',false,'tecnica','COMPUTACIÓN')).code,'PCI_DIVISION_REQUIERE_CONFIRMACION');
 assert.equal((await crear(c,'Técnica 1B',true,'tecnica','Computación')).ok,true);
 // Concurrencia real del índice para llamadas legadas sobre el mismo nombre.
 await a.query('begin');await b.query('begin');
 await alta(a,'Turismo · duplicado','turismo','vespertino');
 const pd=alta(b,'turismo  · duplicado','turismo','vespertino').then(()=>null,e=>e.code);
 await new Promise(r=>setTimeout(r,200));await a.query('commit');
 assert.equal(await pd,'23505');await b.query('rollback');
 const version='v2-original-embedded-v1',ids=[];
 const seed=async(proc='p1',school=1001,id=randomUUID(),revision=1)=>{
  const unit='resguardo-conflicto-v1/'+id;
  await q(`WITH u AS (
   INSERT INTO pci_collaboration.units(school_id,orientation_id,process_id,component,unit_kind,unit_id,base_version,revision,document,updated_by)
   VALUES($1,'turismo',$2,'oferta','map',$3,$4,$5,'{}','prueba')
   ON CONFLICT(school_id,orientation_id,process_id,component,unit_kind,unit_id)
   DO UPDATE SET revision=excluded.revision RETURNING *
  ) INSERT INTO pci_collaboration.unit_history(school_id,orientation_id,process_id,component,unit_kind,unit_id,base_version,revision,document,updated_by,updated_at)
    SELECT school_id,orientation_id,process_id,component,unit_kind,unit_id,base_version,revision,document,updated_by,updated_at FROM u`,[school,proc,unit,version,revision]);
  return id;
 };
 for(let i=0;i<1001;i++)ids.push(await seed());
 await seed('otro');await seed('p1',1002);await seed('p1',1001,ids[0],2);
 // No hay un índice de resguardos: las 1001 unidades reales deben ser visibles.
 const listar=async(cursor=0,limit=100)=>(await q("select public.pci_collab_list_conflict_backups_v1(1001,'turismo','p1',$1,$2,$3) dato",[version,cursor,limit])).rows[0].dato;
 const primera=await listar();
 assert.equal(primera.total,1001);assert.equal(primera.resguardos[0].backup_id,ids.at(-1));
 const nuevo=await seed();let cursor=primera.siguiente;
 const vistos=primera.resguardos.map(x=>x.backup_id);
 while(cursor!==null){const p=await listar(cursor);vistos.push(...p.resguardos.map(x=>x.backup_id));cursor=p.siguiente;}
 assert.deepEqual(vistos,[...ids].reverse(),'cursor estable y sin entradas de otro PCI o escuela');
 const lista=await listar();assert.equal(lista.total,1002);assert.equal(lista.resguardos[0].backup_id,nuevo);
 console.log('POSTGRES AISLADO OK: índice parcial, duplicados, divisiones, permisos de nuevas RPC, concurrencia, 1001 resguardos sin índice y paginación estable');
}finally{await Promise.allSettled([a.query('rollback'),b.query('rollback')]);await Promise.allSettled([a.end(),b.end(),c.end()]);}
