-- Juntar leads juntava as etiquetas, os serviços, os campos personalizados e a
-- nota afixada dos duplicados, mas não as redes sociais: a página de Facebook
-- ou de Instagram do duplicado desaparecia com ele. É pena, porque é muitas
-- vezes por essa página que os dois leads foram dados como duplicados.
--
-- A definição é a que está em produção (20261205001500), só com as redes
-- sociais juntadas como as etiquetas: as do principal primeiro, depois as dos
-- duplicados, sem repetir a mesma página (a chave é a do vnd_website_key:
-- "instagram.com/padaria" é a mesma com www., com barra no fim ou em
-- maiúsculas) e no máximo dez, como manda a tabela.

create or replace function public.merge_leads(
  p_primary_id uuid,
  p_duplicate_ids uuid[],
  p_values jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_primary public.leads;
  v_numbers integer[];
  v_found integer;
  v_values jsonb;
  v_dup_services text[];
  v_dup_tags text[];
  v_dup_custom jsonb;
  v_dup_pinned text;
  v_dup_social text[];
begin
  -- Sem duplicados = juntar dados de um registo novo (rascunho) ao lead existente.
  p_duplicate_ids := coalesce(p_duplicate_ids, '{}');
  if p_primary_id = any(p_duplicate_ids) then
    raise exception using errcode = '22023', message = 'O lead principal não pode estar na lista de duplicados.';
  end if;

  select * into v_primary from public.leads where id = p_primary_id for update;
  if not found or not public.vnd_can_write(v_primary.workspace_id) then
    raise exception using errcode = 'P0002', message = 'Lead principal não encontrado.';
  end if;

  select count(*), array_agg(l.number order by l.number)
    into v_found, v_numbers
    from public.leads l
   where l.id = any(p_duplicate_ids) and l.workspace_id = v_primary.workspace_id;
  if v_found <> cardinality(p_duplicate_ids) then
    raise exception using errcode = 'P0002', message = 'Um ou mais leads a juntar não foram encontrados.';
  end if;

  -- Só campos editáveis podem ser escolhidos.
  v_values := coalesce(p_values, '{}'::jsonb) - array[
    'id', 'workspace_id', 'number', 'created_at', 'created_by', 'updated_at', 'status_changed_at',
    'anonymized_at', 'company_name_normalized', 'website_key', 'email_normalized', 'email_domain',
    'search_text', 'kanban_position'
  ];
  v_primary := jsonb_populate_record(v_primary, v_values);

  select array_agg(distinct s) into v_dup_services
    from public.leads l, unnest(l.services) s
   where l.id = any(p_duplicate_ids);
  select array_agg(distinct t) into v_dup_tags
    from public.leads l, unnest(l.tags) t
   where l.id = any(p_duplicate_ids);
  -- Redes sociais dos duplicados, pela ordem em que aparecem.
  select array_agg(u order by l.number, t.ord) into v_dup_social
    from public.leads l, unnest(l.social_links) with ordinality as t(u, ord)
   where l.id = any(p_duplicate_ids);
  -- Campos personalizados e nota afixada dos duplicados (os do principal ganham).
  select jsonb_object_agg(e.key, e.value) into v_dup_custom
    from public.leads l, jsonb_each(l.custom) e
   where l.id = any(p_duplicate_ids);
  select string_agg(l.pinned_note, ' · ' order by l.number) into v_dup_pinned
    from public.leads l
   where l.id = any(p_duplicate_ids) and l.pinned_note is not null;

  -- Move tudo o que pertence aos duplicados antes de os apagar (o resto seria
  -- apagado em cascata: pagamentos, reuniões, horas, entregas, contratos…).
  update public.lead_activities set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.proposals set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.site_audits set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.lead_tasks set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.lead_payments set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.lead_meetings set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.project_revisions set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.project_time_entries set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.project_deliverables set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.project_expenses set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.lead_contracts set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.email_tracking set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.lead_accesses set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.ai_visibility_checks set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.client_renewals set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.client_requests set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.deliverable_pins set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.automation_rule_runs set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.notifications set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  update public.pomodoro_timers set lead_id = p_primary_id where lead_id = any(p_duplicate_ids);
  -- Colaboradores: os que ainda não estão no principal (o mesmo email só uma vez).
  update public.project_collaborators c set lead_id = p_primary_id
   where c.lead_id = any(p_duplicate_ids)
     and not exists (select 1 from public.project_collaborators p where p.lead_id = p_primary_id and p.email = c.email);
  -- Um por lead (projeto, briefing, kit da marca, kit GEO, sequência): passa o do
  -- duplicado só se o principal ainda não tiver.
  if not exists (select 1 from public.lead_projects where lead_id = p_primary_id) then
    update public.lead_projects set lead_id = p_primary_id
     where lead_id = (select lead_id from public.lead_projects where lead_id = any(p_duplicate_ids) order by updated_at desc limit 1);
  end if;
  if not exists (select 1 from public.project_briefings where lead_id = p_primary_id) then
    update public.project_briefings set lead_id = p_primary_id
     where id = (select id from public.project_briefings where lead_id = any(p_duplicate_ids) order by created_at desc limit 1);
  end if;
  -- O testemunho: fica o do lead principal; senão, o mais recente (de preferência já recebido).
  if not exists (select 1 from public.testimonials where lead_id = p_primary_id) then
    update public.testimonials set lead_id = p_primary_id
     where id = (select id from public.testimonials where lead_id = any(p_duplicate_ids)
                 order by (status = 'recebido') desc, created_at desc limit 1);
  end if;
  if not exists (select 1 from public.lead_brand_kits where lead_id = p_primary_id) then
    update public.lead_brand_kits set lead_id = p_primary_id
     where lead_id = (select lead_id from public.lead_brand_kits where lead_id = any(p_duplicate_ids) limit 1);
  end if;
  if not exists (select 1 from public.lead_geo where lead_id = p_primary_id) then
    update public.lead_geo set lead_id = p_primary_id
     where lead_id = (select lead_id from public.lead_geo where lead_id = any(p_duplicate_ids) order by updated_at desc limit 1);
  end if;
  if not exists (select 1 from public.lead_sequence_state where lead_id = p_primary_id) then
    update public.lead_sequence_state set lead_id = p_primary_id
     where lead_id = (select lead_id from public.lead_sequence_state where lead_id = any(p_duplicate_ids) order by updated_at desc limit 1);
  end if;
  -- A vigilância do site é uma por lead (duas rebentavam a ficha): passa a do
  -- duplicado só se o principal ainda não tiver.
  if not exists (select 1 from public.site_monitors where lead_id = p_primary_id) then
    update public.site_monitors set lead_id = p_primary_id
     where id = (select id from public.site_monitors where lead_id = any(p_duplicate_ids) order by updated_at desc limit 1);
  end if;
  -- A comparação com os concorrentes é a última que se fez: ou a do principal,
  -- ou a do duplicado inteira — nunca as duas misturadas.
  if not exists (select 1 from public.lead_competitor_sites where lead_id = p_primary_id) then
    update public.lead_competitor_sites set lead_id = p_primary_id
     where lead_id = (select lead_id from public.lead_competitor_sites where lead_id = any(p_duplicate_ids)
                      order by checked_at desc limit 1);
  end if;
  -- Outros projetos do mesmo cliente passam a apontar para o principal.
  update public.leads set client_of = p_primary_id where client_of = any(p_duplicate_ids) and id <> p_primary_id;
  if v_primary.client_of = any(p_duplicate_ids) then
    v_primary.client_of := null;
  end if;
  delete from public.leads where id = any(p_duplicate_ids);

  -- A junção já fica registada como "merged": sem um "Lead editado" repetido.
  perform set_config('vnd.skip_update_log', '1', true);
  update public.leads set
    company_name = v_primary.company_name,
    sector_id = v_primary.sector_id,
    website = v_primary.website,
    city = v_primary.city,
    address = v_primary.address,
    latitude = v_primary.latitude,
    longitude = v_primary.longitude,
    problems = v_primary.problems,
    pagespeed = v_primary.pagespeed,
    mobile = v_primary.mobile,
    email = v_primary.email,
    phone = v_primary.phone,
    contact_name = v_primary.contact_name,
    status = v_primary.status,
    channel = v_primary.channel,
    first_contact_on = v_primary.first_contact_on,
    last_follow_up_on = v_primary.last_follow_up_on,
    next_action_text = v_primary.next_action_text,
    next_action_on = v_primary.next_action_on,
    estimated_value = v_primary.estimated_value,
    notes = v_primary.notes,
    approach_angle = v_primary.approach_angle,
    source_url = v_primary.source_url,
    suggested_on = v_primary.suggested_on,
    email_subject = v_primary.email_subject,
    email_body = v_primary.email_body,
    project_title = v_primary.project_title,
    assigned_to = v_primary.assigned_to,
    client_of = v_primary.client_of,
    pinned_note = coalesce(v_primary.pinned_note, left(v_dup_pinned, 200)),
    custom = coalesce(v_dup_custom, '{}'::jsonb) || v_primary.custom,
    -- Etiquetas: as escolhidas, mais as dos duplicados.
    tags = (
      select coalesce(array_agg(distinct t order by t), '{}')
        from unnest(v_primary.tags || coalesce(v_dup_tags, '{}')) t
    )[1:10],
    -- Redes sociais: as do principal, mais as dos duplicados, sem repetir a
    -- mesma página (www., barra no fim ou maiúsculas dão a mesma chave).
    social_links = (
      select coalesce(array_agg(s.u order by s.ord), '{}')
        from (
          select distinct on (coalesce(public.vnd_website_key(t.u), lower(t.u))) t.u, t.ord
            from unnest(v_primary.social_links || coalesce(v_dup_social, '{}')) with ordinality as t(u, ord)
           order by coalesce(public.vnd_website_key(t.u), lower(t.u)), t.ord
        ) s
    )[1:10],
    -- Serviços: os escolhidos, mais os dos duplicados (nada se perde).
    services = (
      select coalesce(array_agg(distinct s order by s), '{}')
        from unnest(v_primary.services || coalesce(v_dup_services, '{}')) s
    )
  where id = p_primary_id;
  perform set_config('vnd.skip_update_log', '', true);

  insert into public.lead_activities (workspace_id, lead_id, type, payload, actor_user_id, actor_token_id)
  values (
    v_primary.workspace_id, p_primary_id, 'merged',
    jsonb_build_object(
      'merged_numbers', coalesce(to_jsonb(v_numbers), '[]'::jsonb),
      'fields', coalesce((select jsonb_agg(k order by k) from jsonb_object_keys(v_values) k), '[]'::jsonb)
    ),
    public.vnd_actor_user_id(),
    public.vnd_actor_token_id()
  );

  return p_primary_id;
end
$$;
