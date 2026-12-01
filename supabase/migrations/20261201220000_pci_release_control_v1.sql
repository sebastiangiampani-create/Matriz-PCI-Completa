-- Control selectivo de altas V2. Aditivo: no modifica datos curriculares ni accesos existentes.
-- La Edge Function debe verificar la sesión de administrador antes de cambiar el estado.
create table pci_workspace.release_control_v1 (
 school_id integer primary key check (school_id >= 1001),
 mode text not null check (mode in ('held','pilot')),
 revision bigint not null default 1 check (revision > 0),
 source_hash text not null,
 reviewed_at timestamptz not null default now(),
 actor text not null,
 note text not null
);
create table pci_workspace.release_events_v1 (
 id bigint generated always as identity primary key,
 school_id integer not null,
 previous_mode text not null,
 next_mode text not null,
 revision bigint not null,
 source_hash text not null,
 actor text not null,
 note text not null,
 created_at timestamptz not null default now()
);
alter table pci_workspace.release_control_v1 enable row level security;
alter table pci_workspace.release_events_v1 enable row level security;
revoke all on pci_workspace.release_control_v1,pci_workspace.release_events_v1 from public,anon,authenticated;
grant select,insert,update on pci_workspace.release_control_v1 to service_role;
grant select,insert on pci_workspace.release_events_v1 to service_role;
grant usage,select on sequence pci_workspace.release_events_v1_id_seq to service_role;

-- Conservar pilotos que ya tienen PCI V2. No enrolar escuelas nuevas.
insert into pci_workspace.release_control_v1(school_id,mode,source_hash,actor,note)
select p.school_id,case when exists(select 1 from pci_workspace.pcis n where n.school_id=p.school_id) then 'pilot' else 'held' end,
 md5(p.data::text),'resguardo-liberacion','Inventario inicial; no constituye certificación curricular.'
from public.pci_proposals p where p.school_id>=1001;

create function public.pci_release_status_v1(p_school_id integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('school_id',p.school_id,'mode',coalesce(c.mode,'held'),
 'revision',coalesce(c.revision,0),'source_hash',md5(p.data::text),
 'reviewed_hash',c.source_hash,'source_changed',c.source_hash is distinct from md5(p.data::text),
 'has_pci',exists(select 1 from pci_workspace.pcis n where n.school_id=p.school_id),
 'reviewed_at',c.reviewed_at,'note',c.note)
 from public.pci_proposals p left join pci_workspace.release_control_v1 c using(school_id)
 where p.school_id=p_school_id and p.school_id>=1001;
$$;

-- Inventario de preflight: incluir todo texto, contenido propio y planes, aunque sean plantillas.
-- No confundir inventario con una homologación o una validación pedagógica.
create function public.pci_release_inventory_v1()
returns jsonb language sql stable security invoker set search_path='' as $$
 with inventory as (
 select p.school_id,coalesce(p.data->>'schoolName','Escuela '||p.school_id) as name,
 case when p.data->>'profile'='tecnica' then 'tecnica' else 'comun' end as source_model,
 md5(p.data::text) source_hash,
 coalesce(c.mode,'held') mode,coalesce(c.revision,0) revision,
 c.source_hash is distinct from md5(p.data::text) source_changed,c.reviewed_at,c.note,
 count(g.value) as groups,
 coalesce(sum(case when jsonb_typeof(g.value->'items')='array' then jsonb_array_length(g.value->'items') else 0 end),0) as contents,
 coalesce(sum(case when jsonb_typeof(g.value->'customItems')='array' then jsonb_array_length(g.value->'customItems') else 0 end),0) as custom_contents,
 coalesce(sum(case when jsonb_typeof(g.value->'plansBimestrales')='array' then jsonb_array_length(g.value->'plansBimestrales') else 0 end),0) as plans,
 count(g.value) filter(where exists(select 1 from jsonb_each_text(case when jsonb_typeof(g.value)='object' then g.value else '{}'::jsonb end) t
 where t.key in ('objective','objectives','synopsis','summary','context','problemContext','practice','practiceAxis') and nullif(btrim(t.value),'') is not null)) as text_groups,
 (select count(*) from pci_workspace.pcis n where n.school_id=p.school_id) as pcis
 from public.pci_proposals p left join pci_workspace.release_control_v1 c using(school_id)
 left join lateral jsonb_each(case when jsonb_typeof(p.data->'areas')='object' then p.data->'areas' else '{}'::jsonb end) a on true
 left join lateral jsonb_array_elements(case when jsonb_typeof(a.value->'groups')='array' then a.value->'groups' else '[]'::jsonb end) g on true
 where p.school_id>=1001
 group by p.school_id,p.data,c.mode,c.revision,c.source_hash,c.reviewed_at,c.note
 )
 select coalesce(jsonb_agg(to_jsonb(i) order by i.school_id),'[]'::jsonb) from inventory i;
$$;

create function public.pci_release_source_v1(p_school_id integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('school_id',school_id,'source_hash',md5(data::text),
 'source_updated_at',updated_at,'legacy_state',data) from public.pci_proposals
 where school_id=p_school_id and school_id>=1001;
$$;

-- Solo piloto o pausa de altas. La aprobación final requiere otra versión,
-- pruebas integrales y una decisión explícita. Ninguna acción masiva.
create function public.pci_release_set_pilot_v1(p_school_id integer,p_mode text,p_expected_revision bigint,
 p_source_hash text,p_actor text,p_note text)
returns jsonb language plpgsql security invoker set search_path='' as $$
 declare current_hash text; current_mode text; current_revision bigint; next_revision bigint;
 begin
 if p_mode not in ('held','pilot') or p_mode is null or p_expected_revision is null or p_expected_revision<0
 or p_actor is null or length(btrim(p_actor)) not between 1 and 160
 or p_note is null or length(btrim(p_note)) not between 5 and 500
 then return jsonb_build_object('ok',false,'code','invalid_request'); end if;
 -- Lock the school row first: source revision and state transition form one transaction.
 select md5(data::text) into current_hash from public.pci_proposals where school_id=p_school_id and school_id>=1001 for update;
 if current_hash is null then return jsonb_build_object('ok',false,'code','unknown_school'); end if;
 select mode,revision into current_mode,current_revision from pci_workspace.release_control_v1 where school_id=p_school_id for update;
 current_mode:=coalesce(current_mode,'held'); current_revision:=coalesce(current_revision,0);
 if current_revision<>p_expected_revision or current_hash is distinct from p_source_hash then
 return jsonb_build_object('ok',false,'code','stale_review','revision',current_revision); end if;
 next_revision:=current_revision+1;
 insert into pci_workspace.release_control_v1(school_id,mode,revision,source_hash,reviewed_at,actor,note)
 values(p_school_id,p_mode,next_revision,current_hash,now(),btrim(p_actor),btrim(p_note))
 on conflict(school_id) do update set mode=excluded.mode,revision=excluded.revision,source_hash=excluded.source_hash,
 reviewed_at=excluded.reviewed_at,actor=excluded.actor,note=excluded.note;
 insert into pci_workspace.release_events_v1(school_id,previous_mode,next_mode,revision,source_hash,actor,note)
 values(p_school_id,current_mode,p_mode,next_revision,current_hash,btrim(p_actor),btrim(p_note));
 return jsonb_build_object('ok',true,'school_id',p_school_id,'mode',p_mode,'revision',next_revision);
 end;
$$;

revoke all on function public.pci_release_status_v1(integer),public.pci_release_inventory_v1(),public.pci_release_source_v1(integer),public.pci_release_set_pilot_v1(integer,text,bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.pci_release_status_v1(integer),public.pci_release_inventory_v1(),public.pci_release_source_v1(integer),public.pci_release_set_pilot_v1(integer,text,bigint,text,text,text) to service_role;
notify pgrst,'reload schema';
