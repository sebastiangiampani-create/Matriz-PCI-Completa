// Prueba manual contra un PostgreSQL local AISLADO (nunca producción): aplica la migración
// 20261209233000_pci_unico_vigente_v1 sobre un esquema de prueba y verifica aborto con duplicados,
// unicidad por nombre canónico, divisiones/turnos/orientaciones distintos y altas simultáneas.
// Uso: PGHOST=127.0.0.1 PGPORT=54329 PGDB=icu_prueba node scripts/validar-indice-pci-postgres.mjs
import pg from 'pg';
import { readFileSync } from 'node:fs';
const cfg = { host: process.env.PGHOST || '127.0.0.1', port: Number(process.env.PGPORT || 54329), user: process.env.PGUSER || 'postgres', database: process.env.PGDB || 'postgres' };
if (/supabase\.co|pooler/.test(cfg.host)) throw new Error('Solo PostgreSQL local aislado.');
const MIGRACION = new URL('../supabase/migrations/20261209233000_pci_unico_vigente_v1.sql', import.meta.url);
const c = new pg.Client(cfg); await c.connect();
const q = (s, p) => c.query(s, p);
await q(`drop schema if exists pci_workspace cascade; create schema pci_workspace;
create table pci_workspace.pcis(pci_id uuid primary key default gen_random_uuid(), school_id int not null, orientation_id text not null, process_id text not null default gen_random_uuid()::text,
  title text not null, model text not null, shift_id text not null, status text not null default 'borrador' check (status in ('borrador','en_revision','publicado','archivado')));`);
const alta = (cli, t, o = 'economia_administracion', sh = 'manana', st = 'borrador') => cli.query(`insert into pci_workspace.pcis(school_id,orientation_id,title,model,shift_id,status) values (1001,$1,$2,'comun',$3,$4)`, [o, t, sh, st]);
const res = {};
// 1. Con duplicados existentes la migración aborta sin modificar nada.
await alta(c, 'Economía · Mañana'); await alta(c, 'economía  ·  mañana');
try { await q(readFileSync(MIGRACION, 'utf8')); res.abortaConDuplicados = false; } catch (e) { res.abortaConDuplicados = /Hay PCI duplicados vigentes/.test(e.message); }
res.sinIndiceTrasAbortar = (await q(`select count(*)::int n from pg_indexes where indexname='pcis_unico_vigente_v1'`)).rows[0].n === 0;
res.filasIntactas = (await q(`select count(*)::int n from pci_workspace.pcis`)).rows[0].n === 2;
await q(`delete from pci_workspace.pcis`);
// 2. Sin duplicados se aplica.
await q(readFileSync(MIGRACION, 'utf8'));
res.indiceCreado = (await q(`select count(*)::int n from pg_indexes where indexname='pcis_unico_vigente_v1'`)).rows[0].n === 1;
const intento = async (t, ...r) => { try { await alta(c, t, ...r); return 'creado'; } catch (e) { return e.code; } };
res.primero = await intento('Economía · Mañana');
res.mismoNombreOtraForma = await intento('  ECONOMÍA\t·   Mañana ');
res.otraDivision = await intento('Economía · Mañana · 1B');
res.otroTurno = await intento('Economía · Mañana', 'economia_administracion', 'tarde');
res.otraOrientacion = await intento('Economía · Mañana', 'turismo');
await q(`update pci_workspace.pcis set status='archivado' where title='Economía · Mañana · 1B'`);
res.recrearArchivado = await intento('Economía · Mañana · 1B');
// 2b. Espacios no ASCII: misma decisión que la clave JS del cliente y la Edge.
res.nbsp = await intento('Economía\u00a0·\u00a0Mañana');
res.u0085 = await intento('Economía\u0085·\u0085Mañana');
res.u001c = await intento('Economía\u001c·\u001cMañana');
res.feffDistinto = await intento('\ufeffEconomía · Mañana');
// 3. Concurrencia real: dos conexiones en transacciones simultáneas con el mismo PCI.
const a = new pg.Client(cfg), b = new pg.Client(cfg); await a.connect(); await b.connect();
await a.query('begin'); await b.query('begin');
await alta(a, 'Turismo · Noche', 'turismo', 'noche');
const pb = alta(b, 'turismo · noche', 'turismo', 'noche').then(() => 'creado', e => e.code); // queda esperando el bloqueo
await new Promise(r => setTimeout(r, 300));
await a.query('commit');
res.concurrenteSegunda = await pb; await b.query('rollback').catch(() => {});
res.concurrenteFilas = (await q(`select count(*)::int n from pci_workspace.pcis where orientation_id='turismo' and shift_id='noche'`)).rows[0].n;
await a.end(); await b.end(); await c.end();
console.log(JSON.stringify(res));
