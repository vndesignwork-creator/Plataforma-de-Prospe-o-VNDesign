-- Anonimizar um lead (RGPD) só limpava a ficha, as notas, as propostas e as
-- análises de site. Num cliente com projeto ficavam para trás dados pessoais
-- em mais uma dúzia de tabelas — entre eles a ficha do Google Business (nome,
-- morada, telefone), as respostas do briefing, os testemunhos, os comentários
-- nas imagens e os acessos ao sistema do cliente.
--
-- Fica tudo igual ao que está em produção, com o apagamento a mais no fim.
-- Os contratos assinados NÃO se apagam: têm valor legal e a lei portuguesa
-- manda guardá-los (o RGPD prevê isso como obrigação legal).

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

  update public.leads set
    company_name = v_label,
    website = null, address = null, latitude = null, longitude = null,
    geocode_status = null, geocoded_at = null,
    problems = null, email = null, phone = null, contact_name = null,
    next_action_text = null, next_action_on = null,
    notes = null, approach_angle = null, source_url = null,
    email_subject = null, email_body = null,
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

  insert into public.lead_activities (workspace_id, lead_id, type, payload, actor_user_id, actor_token_id)
  values (v_lead.workspace_id, p_lead_id, 'anonymized',
          jsonb_build_object('added_to_do_not_contact', p_add_to_do_not_contact),
          public.vnd_actor_user_id(), public.vnd_actor_token_id());

  return p_lead_id;
end
$$;
