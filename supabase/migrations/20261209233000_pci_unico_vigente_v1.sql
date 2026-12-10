-- Un PCI vigente por escuela, modalidad, orientación (o especialidad técnica), turno y nombre.
-- Evita repartir el trabajo de una escuela entre dos PCI iguales creados por error,
-- y admite divisiones o comisiones distintas del mismo turno (1A, 1B) con otro nombre.
--
-- NO APLICAR sin autorización expresa (auditoría PR #84). Preparada en la rama
-- fix/hallazgos-auditoria-pr84-20261209; no se ejecutó en ningún entorno.
-- Verificación de solo lectura en producción (2026-12-09): 0 grupos duplicados.
--
-- En Técnica, orientation_id es 'tecnica_' + sha256(lower(btrim(especialidad))),
-- por lo que la especialidad queda incluida en la clave. Los PCI archivados no
-- cuentan: archivar uno permite volver a crearlo. No modifica ni borra filas.
--
-- Clave del nombre: se colapsa todo espacio blanco ([[:space:]]) y LUEGO se recortan
-- los extremos; idéntica a src/aplicacion-v2/clave-pci.mjs (verificada contra
-- producción con lectura de solo consulta, 2026-12-09).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pci_workspace.pcis
    WHERE status <> 'archivado'
    GROUP BY school_id, model, orientation_id, shift_id, lower(btrim(regexp_replace(title, '[[:space:]]+', ' ', 'g')))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Hay PCI duplicados vigentes: revisarlos con la escuela antes de aplicar esta migración. No se modificó nada.';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS pcis_unico_vigente_v1
  ON pci_workspace.pcis (school_id, model, orientation_id, shift_id, (lower(btrim(regexp_replace(title, '[[:space:]]+', ' ', 'g')))))
  WHERE status <> 'archivado';

COMMENT ON INDEX pci_workspace.pcis_unico_vigente_v1 IS
  'Un PCI vigente por escuela, modalidad, orientación/especialidad, turno y nombre (auditoría PR #84).';
