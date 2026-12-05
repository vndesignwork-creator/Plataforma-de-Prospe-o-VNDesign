-- Anonimizar um lead (RGPD) ainda deixava para trás texto escrito à mão sobre
-- a empresa e as pessoas dela:
--   * na ficha: a nota afixada, os campos personalizados, as redes sociais
--     (que ficavam também na pesquisa, pelo gatilho leads_social), o nome do
--     projeto e as etiquetas;
--   * no projeto: o manual do site, o caso de estudo e o endereço do site;
--   * a descrição de cada pagamento, as notas das horas e os títulos e
--     endereços das entregas.
--
-- A função fica igual à que está em produção, com estas limpezas a mais, e no
-- fim a migração limpa também os leads que já foram anonimizados antes.
-- Os números (pagamentos, horas, despesas) ficam: são precisos para a
-- contabilidade. Os contratos assinados também, por obrigação legal.

create or replace function public.anonymize_lead(
  p_lead_id uuid,
  p_add_to_do_not_contact boolean default false,
  p_reason text default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_lead public.leads;
  v_label text;
begin
  select * into v_lead from public.leads where id = p_lead_id for update;
  if not found or not public.vnd_can_write(v_lead.workspace_id) then
    raise exception using errcode = 'P0002', message = 'Lead não encontrado.';
  end if;
  if v_lead.anonymized_at is not null then
    return p_lead_id;
  end if;
  v_label := 'Lead anonimizado #' || v_lead.number;

  if p_add_to_do_not_contact then
    insert into public.do_not_contact (workspace_id, company_name, website, email, reason, created_by)
    values (v_lead.workspace_id, v_lead.company_name, v_lead.website, v_lead.email,
            coalesce(p_reason, 'Pedido de remoção (RGPD)'), auth.uid());
  end if;

  -- A nota afixada, os campos personalizados, as redes sociais, o nome do
  -- projeto e as etiquetas são texto escrito à mão: podem identificar a
  -- empresa e as pessoas dela tanto como o nome.
  update public.leads set
    company_name = v_label,
    website = null, address = null, latitude = null, longitude = null,
    geocode_status = null, geocoded_at = null,
    problems = null, email = null, phone = null, contact_name = null,
    next_action_text = null, next_action_on = null,
    notes = null, approach_angle = null, source_url = null,
    email_subject = null, email_body = null,
    pinned_note = null, custom = '{}'::jsonb, social_links = '{}',
    project_title = null, tags = '{}',
    anonymized_at = now()
  where id = p_lead_id;

  -- Notas e textos guardados na atividade também podem conter dados pessoais:
  -- dos detalhes ficam só os campos técnicos (estados, datas, números, totais).
  delete from public.lead_activities where lead_id = p_lead_id and type = 'note';
  update public.lead_activities a set
    body = null,
    payload = coalesce((
      select jsonb_object_agg(k, v) from jsonb_each(a.payload) as e(k, v)
       where k = any (array['from', 'to', 'on', 'fields', 'source', 'job_id', 'proposal_id', 'code', 'total',
                            'status', 'kind', 'tone', 'model', 'audit_id', 'pagespeed', 'issues', 'part',
                            'merged_numbers', 'added_to_do_not_contact'])
    ), '{}'::jsonb)
  where a.lead_id = p_lead_id;

  -- Propostas: ficam os valores (estatísticas), sai o texto escrito para a empresa.
  update public.proposals set title = 'Proposta anonimizada', intro = null, notes = null
   where lead_id = p_lead_id;
  -- As análises de site identificam a empresa (endereço, título, descrição).
  delete from public.site_audits where lead_id = p_lead_id;
  perform public.vnd_scrub_import_jobs(v_lead.workspace_id, p_lead_id, v_label);

  -- O que o cliente escreveu, o que o identifica e os acessos ao sistema dele.
  delete from public.lead_accesses where lead_id = p_lead_id;
  delete from public.testimonials where lead_id = p_lead_id;
  delete from public.deliverable_pins where lead_id = p_lead_id;
  delete from public.project_briefings where lead_id = p_lead_id;
  delete from public.lead_brand_kits where lead_id = p_lead_id;
  delete from public.lead_geo where lead_id = p_lead_id;
  delete from public.site_monitors where lead_id = p_lead_id;
  delete from public.ai_visibility_checks where lead_id = p_lead_id;
  delete from public.lead_competitor_sites where lead_id = p_lead_id;
  delete from public.notifications where lead_id = p_lead_id;

  -- Onde os números têm de ficar (contabilidade, estatísticas), sai só o texto.
  update public.client_requests set title = 'Pedido anonimizado', note = null, client_note = null, files = '[]'::jsonb
   where lead_id = p_lead_id;
  update public.project_revisions set description = 'Revisão anonimizada'
   where lead_id = p_lead_id;
  update public.client_renewals set title = 'Renovação anonimizada', notes = null
   where lead_id = p_lead_id;
  update public.email_tracking set subject = '', links = '[]'::jsonb
   where lead_id = p_lead_id;
  -- O manual do site, o caso de estudo e o endereço do site do cliente.
  update public.lead_projects set
    share_token = null, manual_notes = null, case_study = null,
    launch_url = null, launch_checks = '{}'::jsonb, launch_checked_at = null
   where lead_id = p_lead_id;
  update public.lead_payments set description = 'Pagamento anonimizado', method = null
   where lead_id = p_lead_id;
  update public.project_time_entries set notes = null where lead_id = p_lead_id;
  update public.project_deliverables set title = 'Entrega anonimizada', url = null
   where lead_id = p_lead_id;

  insert into public.lead_activities (workspace_id, lead_id, type, payload, actor_user_id, actor_token_id)
  values (v_lead.workspace_id, p_lead_id, 'anonymized',
          jsonb_build_object('added_to_do_not_contact', p_add_to_do_not_contact),
          public.vnd_actor_user_id(), public.vnd_actor_token_id());

  return p_lead_id;
end
$$;

-- Os leads anonimizados antes desta correção: limpar o que tinha ficado.
do $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(id), '{}') into v_ids from public.leads where anonymized_at is not null;
  if cardinality(v_ids) = 0 then
    return;
  end if;
  -- Sem registo de alteração na linha do tempo (é uma correção, não uma edição).
  perform set_config('vnd.skip_update_log', '1', true);
  update public.leads set
    pinned_note = null, custom = '{}'::jsonb, social_links = '{}',
    project_title = null, tags = '{}'
   where id = any (v_ids)
     and (pinned_note is not null or custom <> '{}'::jsonb or cardinality(social_links) > 0
          or project_title is not null or cardinality(tags) > 0);
  perform set_config('vnd.skip_update_log', '', true);

  update public.lead_projects set
    manual_notes = null, case_study = null, launch_url = null,
    launch_checks = '{}'::jsonb, launch_checked_at = null
   where lead_id = any (v_ids);
  update public.lead_payments set description = 'Pagamento anonimizado', method = null
   where lead_id = any (v_ids) and description <> 'Pagamento anonimizado';
  update public.project_time_entries set notes = null where lead_id = any (v_ids) and notes is not null;
  update public.project_deliverables set title = 'Entrega anonimizada', url = null
   where lead_id = any (v_ids) and (title <> 'Entrega anonimizada' or url is not null);
end
$$;
