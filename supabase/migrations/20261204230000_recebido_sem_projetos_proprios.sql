-- O "recebido" das estatísticas e das metas somava todos os pagamentos do
-- workspace, incluindo os dos projetos próprios — que estão fora de tudo o
-- resto (funil, contabilidade, rentabilidade). A meta de faturação do mês
-- subia com dinheiro que não é de clientes.
--
-- A definição é a que está em produção (20261201140000), só com o filtro a
-- mais no "received" e, pela mesma razão, no "meetings".

CREATE OR REPLACE FUNCTION public.stats_period_unchecked(p_workspace_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Do início de p_from ao fim de p_to, na hora de Lisboa.
  with bounds as (
    select (p_from::timestamp at time zone 'Europe/Lisbon') as t0,
           ((p_to + 1)::timestamp at time zone 'Europe/Lisbon') as t1
  ),
  main as (
    -- Só os registos principais (um projeto novo de um cliente que volta não é um lead novo).
    select l.* from public.leads l
     where l.workspace_id = p_workspace_id and l.client_of is null and l.anonymized_at is null
       and l.internal = false
  ),
  moved as (
    -- Mudanças de estado no período (cada lead conta uma vez por estado).
    select distinct a.payload ->> 'to' as status, a.lead_id
      from public.lead_activities a
      join main m on m.id = a.lead_id
      cross join bounds b
     where a.workspace_id = p_workspace_id and a.type = 'status_changed'
       and a.created_at >= b.t0 and a.created_at < b.t1
  ),
  won as (
    select lead_id from moved where status = 'cliente'
    union
    -- Criado já como Cliente no período (sem mudanças de estado), menos os que vêm de
    -- uma importação (clientes antigos de uma folha não são clientes ganhos agora).
    select m.id from main m cross join bounds b
     where m.status = 'cliente' and m.created_at >= b.t0 and m.created_at < b.t1
       and not exists (select 1 from public.lead_activities a
                        where a.lead_id = m.id and (a.type = 'status_changed'
                              or (a.type = 'created' and a.payload ->> 'source' = 'import')))
  )
  select jsonb_build_object(
    'new_leads', (select count(*) from main m, bounds b where m.created_at >= b.t0 and m.created_at < b.t1),
    'contacted', (select count(*) from main m where m.first_contact_on between p_from and p_to),
    'replied', (select count(*) from moved where status = 'respondeu'),
    'proposals', (select count(*) from moved where status = 'proposta_enviada'),
    'won', (select count(*) from won),
    'value_won', (select coalesce(sum(m.estimated_value), 0) from main m join won w on w.lead_id = m.id),
    'meetings', (select count(*) from public.lead_meetings mt
                  join public.leads ml on ml.workspace_id = mt.workspace_id and ml.id = mt.lead_id
                  cross join bounds b
                  where mt.workspace_id = p_workspace_id and mt.canceled_at is null
                    and ml.internal = false
                    and mt.created_at >= b.t0 and mt.created_at < b.t1),
    'received', (select coalesce(sum(p.amount), 0) from public.lead_payments p
                  join public.leads pl on pl.workspace_id = p.workspace_id and pl.id = p.lead_id
                  where p.workspace_id = p_workspace_id and p.paid_on between p_from and p_to
                    and pl.internal = false)
  )
$function$;
