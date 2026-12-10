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


-- PR84: toda unidad confirmada tiene su primera revisión en la misma
-- transacción. El índice segmentado aporta metadatos, pero no condiciona
-- la recuperación. Cursor estable por id de la primera revisión.
CREATE OR REPLACE FUNCTION public.pci_collab_list_conflict_backups_v1(
  p_school_id integer, p_orientation_id text, p_process_id text,
  p_base_version text, p_cursor bigint, p_limit integer
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
  WITH backups AS (
    SELECT h.id AS ordinal, substr(h.unit_id,length('resguardo-conflicto-v1/')+1) AS backup_id,
      h.updated_at AS fecha, h.updated_by AS actor
    FROM pci_collaboration.unit_history h
    JOIN pci_collaboration.units u USING (school_id,orientation_id,process_id,component,unit_kind,unit_id)
    WHERE h.school_id=p_school_id AND h.orientation_id=p_orientation_id AND h.process_id=p_process_id
      AND h.component='oferta' AND h.unit_kind='map' AND h.revision=1
      AND h.base_version=p_base_version AND u.base_version=p_base_version
      AND h.unit_id ~ '^resguardo-conflicto-v1/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ), pagina AS (
    SELECT * FROM backups WHERE coalesce(p_cursor,0)=0 OR ordinal<p_cursor
    ORDER BY ordinal DESC LIMIT greatest(1,least(coalesce(p_limit,20),100))
  ), metadata AS (
    SELECT e->>'backup_id' AS backup_id,e->'revision_base' AS revision_base
    FROM pci_collaboration.units u
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(u.document->'resguardos')='array' THEN u.document->'resguardos' ELSE '[]'::jsonb END) e
    WHERE u.school_id=p_school_id AND u.orientation_id=p_orientation_id AND u.process_id=p_process_id
      AND u.component='oferta' AND u.unit_kind='map' AND u.base_version=p_base_version
      AND u.unit_id ~ '^resguardo-conflicto-v1/indice(/[0-9]+)?$'
  )
  SELECT jsonb_build_object(
    'total',(SELECT count(*) FROM backups),
    'resguardos',coalesce(jsonb_agg(jsonb_build_object(
      'backup_id',p.backup_id,'fecha',p.fecha,'actor',p.actor,
      'revision_base',(SELECT m.revision_base FROM metadata m WHERE m.backup_id=p.backup_id LIMIT 1)
    ) ORDER BY p.ordinal DESC),'[]'::jsonb),
    'siguiente',CASE WHEN (SELECT min(ordinal) FROM backups)<min(p.ordinal) THEN min(p.ordinal) ELSE NULL END
  ) FROM pagina p;
$$;
REVOKE ALL ON FUNCTION public.pci_collab_list_conflict_backups_v1(integer,text,text,text,bigint,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pci_collab_list_conflict_backups_v1(integer,text,text,text,bigint,integer) TO service_role;

-- Alta confirmada en la misma transacción, serializada por oferta escolar.
-- Reutiliza la RPC de alta existente; conserva snapshots y contratos.
CREATE OR REPLACE FUNCTION public.pci_workspace_create_pci_confirmed_v1(
  p_school_id integer,p_orientation_id text,p_title text,p_actor text,
  p_model text,p_shift_id text,p_specialty_name text,p_confirmar_division boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE
  v_orientation text;
  v_duplicate uuid;
  v_siblings jsonb;
BEGIN
  v_orientation := CASE WHEN p_model='tecnica' THEN
    'tecnica_' || substr(encode(pg_catalog.sha256(pg_catalog.convert_to(lower(btrim(p_specialty_name)),'UTF8')),'hex'),1,16)
    ELSE p_orientation_id END;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(jsonb_build_array(p_school_id,p_model,v_orientation,p_shift_id)::text,0));
  SELECT pci_id INTO v_duplicate FROM pci_workspace.pcis
    WHERE school_id=p_school_id AND model=p_model AND orientation_id=v_orientation AND shift_id=p_shift_id
      AND status<>'archivado'
      AND lower(btrim(regexp_replace(title,'[[:space:]]+',' ','g')))=lower(btrim(regexp_replace(p_title,'[[:space:]]+',' ','g')))
    LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('ok',false,'code','PCI_DUPLICADO','pci_id',v_duplicate,
    'error','Ya existe un PCI con ese nombre para esa modalidad, orientación y turno.'); END IF;
  IF p_confirmar_division IS DISTINCT FROM true THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('pci_id',pci_id,'title',title)),'[]'::jsonb) INTO v_siblings
    FROM pci_workspace.pcis WHERE school_id=p_school_id AND model=p_model AND orientation_id=v_orientation AND shift_id=p_shift_id AND status<>'archivado';
    IF jsonb_array_length(v_siblings)>0 THEN
      RETURN jsonb_build_object('ok',false,'code','PCI_DIVISION_REQUIERE_CONFIRMACION','existentes',v_siblings,
        'error','Ya existe un PCI de esta orientación en este turno. Confirmá que se trata de otra división o comisión.');
    END IF;
  END IF;
  RETURN public.pci_workspace_create_pci_v2(p_school_id,p_orientation_id,p_title,p_actor,p_model,p_shift_id,p_specialty_name);
END;
$$;
REVOKE ALL ON FUNCTION public.pci_workspace_create_pci_confirmed_v1(integer,text,text,text,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pci_workspace_create_pci_confirmed_v1(integer,text,text,text,text,text,text,boolean) TO service_role;
