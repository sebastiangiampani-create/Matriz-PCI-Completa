/**
 * Un PCI vigente por escuela, modalidad, orientación (o especialidad) y turno.
 * Contrato de la Edge Function y de la migración preparada (sin aplicar).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ts = readFileSync(new URL('../supabase/functions/pci-multipci/index.ts', import.meta.url), 'utf8');
const alta = ts.slice(ts.indexOf("if(action==='create-school-pci')"), ts.indexOf("return json(newPci,201);"));

test('Edge Function: rechaza duplicados vigentes antes de crear y ante altas simultáneas', () => {
  assert.ok(alta.length > 0);
  assert.match(alta, /listPcisForLinks\(sid\)/, 'consulta los PCI de la escuela');
  assert.match(alta, /status!=='archivado'/, 'los archivados no cuentan');
  assert.match(alta, /clavePci\(x\)===nueva/, 'clave canónica compartida con el cliente (clave-pci.mjs)');
  assert.match(alta, /PCI_DIVISION_REQUIERE_CONFIRMACION/, 'otra división exige confirmación en el servidor');
  assert.match(alta, /code:'PCI_DUPLICADO'/);
  assert.match(alta, /,409\)/, 'responde 409');
  assert.match(alta, /23505/, 'la violación del índice único también se informa como duplicado');
  assert.ok(alta.indexOf('existente') < alta.indexOf("rpc('pci_workspace_create_pci_confirmed_v1'"), 'el control ocurre antes del alta');
});

test('Migración: índice único parcial, con verificación previa y sin modificar filas', () => {
  const nombre = readdirSync(new URL('../supabase/migrations/', import.meta.url)).find(f => f.endsWith('_pci_unico_vigente_v1.sql'));
  assert.ok(nombre, 'migración preparada');
  const sql = readFileSync(new URL('../supabase/migrations/' + nombre, import.meta.url), 'utf8');
  assert.ok(sql.includes("ON pci_workspace.pcis (school_id, model, orientation_id, shift_id, (lower(btrim(regexp_replace(title, '[[:space:]]+', ' ', 'g')))))"), 'incluye el nombre canónico (igual a clave-pci.mjs)');
  assert.match(sql, /WHERE status <> 'archivado';/);
  assert.match(sql, /RAISE EXCEPTION 'Hay PCI duplicados vigentes/, 'aborta si existieran duplicados');
  assert.doesNotMatch(sql, /\b(DELETE|UPDATE|DROP|TRUNCATE|ALTER TABLE)\b/i, 'no modifica ni borra datos');
  assert.match(sql, /NO APLICAR sin autorización/);
});
