-- Projetos próprios (os meus sites, não de clientes): o mesmo registo de lead,
-- com acessos, renovações, vigilância do site e tarefas, mas fora do funil, das
-- estatísticas, da contabilidade e da prospeção.
alter table public.leads add column if not exists internal boolean not null default false;

comment on column public.leads.internal is
  'Projeto próprio: não é cliente nem lead. Fica fora do funil, das estatísticas, da contabilidade e da prospeção.';

-- Só os próprios são poucos: índice parcial para a lista "Os meus projetos".
create index if not exists leads_ws_internal_idx on public.leads (workspace_id, company_name) where internal;


-- As funções de números (estatísticas, funil, dashboard, contagens dos filtros) e a
-- deteção de duplicados passam a ignorar os projetos próprios: não são leads nem
-- clientes. Cada uma é a definição que está em produção, só com a linha a mais.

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
    'meetings', (select count(*) from public.lead_meetings mt, bounds b
                  where mt.workspace_id = p_workspace_id and mt.canceled_at is null
                    and mt.created_at >= b.t0 and mt.created_at < b.t1),
    'received', (select coalesce(sum(p.amount), 0) from public.lead_payments p
                  where p.workspace_id = p_workspace_id and p.paid_on between p_from and p_to)
  )
$function$;

CREATE OR REPLACE FUNCTION public.stats_by_origin_unchecked(p_workspace_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('origin', o.origin, 'leads', o.leads, 'clients', o.clients, 'value_won', o.value_won)
                            order by o.leads desc), '[]'::jsonb)
    from (
      select l.origin,
             count(*) as leads,
             count(*) filter (where l.status = 'cliente') as clients,
             coalesce(sum(l.estimated_value) filter (where l.status = 'cliente'), 0) as value_won
        from public.leads l
       where l.workspace_id = p_workspace_id and l.client_of is null and l.anonymized_at is null
         and l.internal = false
       group by l.origin
    ) o
$function$;

CREATE OR REPLACE FUNCTION public.stats_cohort_funnel(p_workspace_id uuid, p_from date)
 RETURNS TABLE(stage text, reached integer, avg_days numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with stages(stage, rank) as (
    values ('identificado', 0), ('contactado', 1), ('respondeu', 2), ('proposta_enviada', 4), ('cliente', 5)
  ),
  cohort as (
    select l.id, l.status::text as status, l.created_at
      from public.leads l
     where l.workspace_id = p_workspace_id
       and l.anonymized_at is null
       and l.client_of is null
       and l.internal = false
       and (l.created_at at time zone 'Europe/Lisbon')::date >= p_from
  ),
  -- A primeira vez em cada fase: "identificado" é a criação; as outras vêm da linha do tempo.
  hits as (
    select c.id, 'identificado'::text as stage, c.created_at as at from cohort c
    union all
    select a.lead_id, a.payload ->> 'to', min(a.created_at)
      from public.lead_activities a
      join cohort c on c.id = a.lead_id
     where a.type = 'status_changed'
     group by a.lead_id, a.payload ->> 'to'
    union all
    -- O estado atual (sem data quando não há registo, ex.: importado já como Cliente).
    select c.id, c.status, null::timestamptz from cohort c
  ),
  ranked as (
    select h.id, s.rank, min(h.at) as at
      from hits h
      join stages s on s.stage = h.stage
     group by h.id, s.rank
  ),
  furthest as (
    select r.id, max(r.rank) as rank from ranked r group by r.id
  ),
  -- Tempo desde a fase anterior a que o lead chegou (com data): fases saltadas não contam.
  steps as (
    select cur.rank,
           extract(epoch from (cur.at - (
             select prev.at from ranked prev
              where prev.id = cur.id and prev.rank < cur.rank and prev.at is not null
              order by prev.rank desc limit 1
           ))) / 86400.0 as days
      from ranked cur
     where cur.at is not null and cur.rank > 0
  )
  select s.stage,
         (select count(*) from furthest f where f.rank >= s.rank)::integer,
         (select round(avg(st.days)::numeric, 1) from steps st where st.rank = s.rank and st.days >= 0)
    from stages s
   order by s.rank
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_summary_unchecked(p_workspace_id uuid, p_weeks integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Só os registos principais: um projeto novo de um cliente que volta (client_of)
  -- não é um lead novo nem outro cliente; o valor dele soma ao valor ganho.
  -- Os anonimizados (RGPD) ficam de fora, como na lista de leads e nas outras estatísticas.
  with l as (
    select * from public.leads where workspace_id = p_workspace_id and client_of is null and anonymized_at is null
      and internal = false
  ),
  extra as (
    select coalesce(sum(estimated_value) filter (where status = 'cliente'), 0)::numeric as value
      from public.leads where workspace_id = p_workspace_id and client_of is not null and anonymized_at is null
  ),
  stage as (
    -- 0 identificado · 1 contactado · 2 respondeu · 4 proposta · 5 cliente
    select l.id,
           greatest(
             case l.status
               when 'identificado' then 0 when 'contactado' then 1 when 'respondeu' then 2
               when 'proposta_enviada' then 4 when 'cliente' then 5
               when 'sem_interesse' then 1 -- sem interesse implica ter havido contacto
               else 0 end,
             coalesce((
               select max(case a.payload ->> 'to'
                 when 'contactado' then 1 when 'respondeu' then 2
                 when 'proposta_enviada' then 4 when 'cliente' then 5 else 0 end)
               from public.lead_activities a
               where a.lead_id = l.id and a.type = 'status_changed'
             ), 0)
           ) as rank
      from l
  ),
  totals as (
    select count(*)::int as total,
           count(*) filter (where status in ('identificado','contactado','respondeu','proposta_enviada')
                              and archived_at is null)::int as active,
           count(*) filter (where status = 'cliente')::int as won,
           count(*) filter (where status = 'sem_interesse')::int as lost,
           count(*) filter (where status = 'em_pausa')::int as paused,
           -- Contactados: já houve contacto (data do 1.º contacto ou uma fase depois de "Identificado",
           -- também pela linha do tempo). "Em pausa" sem contacto não conta.
           count(*) filter (where first_contact_on is not null or st.rank >= 1)::int as contacted,
           count(*) filter (where archived_at is not null)::int as archived,
           coalesce(sum(estimated_value), 0)::numeric as value_total,
           coalesce(sum(estimated_value) filter (where status = 'cliente'), 0)::numeric + (select value from extra) as value_won,
           coalesce(sum(estimated_value) filter (where status in ('identificado','contactado','respondeu','proposta_enviada')
                                                   and archived_at is null), 0)::numeric as value_pipeline
      from l
      left join stage st on st.id = l.id
  ),
  weeks as (
    select generate_series(
             date_trunc('week', (now() at time zone 'Europe/Lisbon')::date - (p_weeks - 1) * 7),
             date_trunc('week', (now() at time zone 'Europe/Lisbon')::date),
             interval '1 week')::date as week_start
  )
  select jsonb_build_object(
    'totals', (select to_jsonb(t) || jsonb_build_object(
        'conversion_rate', case when t.total = 0 then 0 else round(t.won::numeric / t.total, 4) end,
        'conversion_rate_contacted', case when t.contacted = 0 then 0 else round(t.won::numeric / t.contacted, 4) end
      ) from totals t),
    'by_sector', coalesce((
      select jsonb_agg(x order by x.sort_order, x.name) from (
        select s.id, s.name, s.emoji, s.sort_order,
               count(l.id)::int as count, coalesce(sum(l.estimated_value), 0)::numeric as value
          from public.sectors s
          left join l on l.sector_id = s.id
         where s.workspace_id = p_workspace_id and (s.archived_at is null or l.id is not null)
         group by s.id
        union all
        select null, 'Sem setor', null, 9999, count(*)::int, coalesce(sum(estimated_value), 0)::numeric
          from l where l.sector_id is null
        having count(*) > 0
      ) x), '[]'::jsonb),
    'by_status', (
      select jsonb_agg(jsonb_build_object('status', s.status, 'count', coalesce(c.count, 0)) order by s.ord)
        from (select u.status, u.ord from unnest(enum_range(null::public.lead_status)) with ordinality u(status, ord)
               where u.status <> 'reuniao') s
        left join (select status, count(*)::int as count from l group by status) c on c.status = s.status),
    'by_service', (
      select coalesce(jsonb_agg(jsonb_build_object('service', s.service, 'count', s.count, 'won', s.won)
                                order by s.ord), '[]'::jsonb)
        from (
          -- Os serviços do workspace (Definições → Serviços), pela ordem definida;
          -- os escondidos só aparecem se ainda houver leads com eles.
          select sv.key as service,
                 row_number() over (order by sv.sort_order, sv.label) as ord,
                 count(l.id)::int as count,
                 count(l.id) filter (where l.status = 'cliente')::int as won
            from public.services sv
            left join l on sv.key = any(l.services)
           where sv.workspace_id = p_workspace_id
           group by sv.id
          having sv.archived_at is null or count(l.id) > 0
        ) s),
    'by_channel', (
      select jsonb_agg(jsonb_build_object('channel', s.channel, 'count', coalesce(c.count, 0)) order by s.ord)
        from (select channel, ord from unnest(enum_range(null::public.lead_channel)) with ordinality u(channel, ord)
              union all select null, 99) s
        left join (select channel, count(*)::int as count from l group by channel) c
          on c.channel is not distinct from s.channel),
    'funnel', (
      select jsonb_agg(jsonb_build_object('stage', f.stage, 'count',
               (select count(*) from stage where stage.rank >= f.rank)::int) order by f.rank)
        from (values (0, 'identificado'), (1, 'contactado'), (2, 'respondeu'),
                     (4, 'proposta_enviada'), (5, 'cliente')) f(rank, stage)),
    'weekly', (
      select jsonb_agg(jsonb_build_object('week_start', w.week_start, 'count', (
               select count(*) from l
                where coalesce(l.suggested_on, (l.created_at at time zone 'Europe/Lisbon')::date) >= w.week_start
                  and coalesce(l.suggested_on, (l.created_at at time zone 'Europe/Lisbon')::date) < w.week_start + 7
             )::int) order by w.week_start)
        from weeks w)
  )
$function$;

CREATE OR REPLACE FUNCTION public.lead_city_counts_unchecked(p_workspace_id uuid)
 RETURNS TABLE(city text, count integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select btrim(l.city) as city, count(*)::int as count
    from public.leads l
   where l.workspace_id = p_workspace_id and l.anonymized_at is null and l.internal = false and l.city is not null and btrim(l.city) <> ''
   group by btrim(l.city)
$function$;

CREATE OR REPLACE FUNCTION public.lead_tag_counts(p_workspace_id uuid)
 RETURNS TABLE(tag text, count bigint)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select t.tag, count(*)::bigint
    from public.leads l, unnest(l.tags) as t(tag)
   where l.workspace_id = p_workspace_id
     and l.anonymized_at is null
     and l.internal = false
   group by t.tag
   order by count(*) desc, t.tag
$function$;

CREATE OR REPLACE FUNCTION public.service_lead_counts(p_workspace_id uuid)
 RETURNS TABLE(key text, lead_count integer)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s, count(*)::int
    from public.leads l, unnest(l.services) s
   where l.workspace_id = p_workspace_id and l.internal = false
   group by s
$function$;

CREATE OR REPLACE FUNCTION public.search_lead_notes(p_workspace_id uuid, p_q text, p_limit integer DEFAULT 6)
 RETURNS TABLE(id uuid, type text, body text, created_at timestamp with time zone, lead_id uuid, lead_number integer, company_name text, project_title text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select a.id, a.type::text, a.body, a.created_at, l.id, l.number, l.company_name, l.project_title
    from public.lead_activities a
    join public.leads l on l.id = a.lead_id
   where a.workspace_id = p_workspace_id
     and a.type in ('note', 'call_logged', 'comment')
     and public.vnd_normalize_text(a.body) like '%' || replace(replace(replace(public.vnd_normalize_text(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
     and l.archived_at is null
     and l.anonymized_at is null
     and l.internal = false
   order by a.created_at desc
   limit least(greatest(coalesce(p_limit, 6), 1), 20)
$function$;

CREATE OR REPLACE FUNCTION public.find_lead_duplicates(p_workspace_id uuid, p_company_name text, p_website text DEFAULT NULL::text, p_email text DEFAULT NULL::text, p_exclude_id uuid DEFAULT NULL::uuid, p_similarity real DEFAULT 0.6, p_social_links text[] DEFAULT NULL::text[])
 RETURNS TABLE(lead_id uuid, number integer, company_name text, city text, status lead_status, website text, email text, reasons text[], strength text, score real)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with input as (
    select public.vnd_normalize_company(p_company_name) as name_n,
           public.vnd_website_key(p_website) as web_k,
           public.vnd_normalize_email(p_email) as email_n,
           public.vnd_email_business_domain(public.vnd_normalize_email(p_email)) as email_d,
           public.vnd_social_keys(p_social_links) as social_k
  ),
  candidates as (
    select l.*,
           i.name_n, i.web_k, i.email_n, i.email_d, i.social_k,
           case when i.name_n is null then 0
                else extensions.similarity(l.company_name_normalized, i.name_n) end as sim
      from public.leads l
      cross join input i
     where l.workspace_id = p_workspace_id
       and (p_exclude_id is null or l.id <> p_exclude_id)
       and l.anonymized_at is null
       -- Os projetos próprios não são leads: nunca são duplicados de ninguém.
       and l.internal = false
       and (
            (i.web_k is not null and l.website_key = i.web_k)
         or (i.email_n is not null and l.email_normalized = i.email_n)
         or (i.name_n is not null and l.company_name_normalized = i.name_n)
         or (i.email_d is not null and (l.website_key = i.email_d or l.email_domain = i.email_d))
         or (i.web_k is not null and l.email_domain = i.web_k)
         or (cardinality(i.social_k) > 0 and (l.social_keys && i.social_k or l.website_key = any(i.social_k)))
         or (i.web_k is not null and i.web_k = any(l.social_keys))
         or (i.name_n is not null and l.company_name_normalized operator(extensions.%) i.name_n)
       )
  ),
  scored as (
    select c.*,
           array_remove(array[
             case when c.web_k is not null and c.website_key = c.web_k then 'website' end,
             case when c.email_n is not null and c.email_normalized = c.email_n then 'email' end,
             case when c.name_n is not null and c.company_name_normalized = c.name_n then 'name' end,
             case when (c.email_d is not null and (c.website_key = c.email_d or c.email_domain = c.email_d))
                    or (c.web_k is not null and c.email_domain = c.web_k) then 'email_domain' end,
             case when (cardinality(c.social_k) > 0 and (c.social_keys && c.social_k or c.website_key = any(c.social_k)))
                    or (c.web_k is not null and c.web_k = any(c.social_keys)) then 'social' end
           ], null) as strong_reasons
      from candidates c
  )
  select s.id, s.number, s.company_name, s.city, s.status, s.website, s.email,
         case when cardinality(s.strong_reasons) > 0 then s.strong_reasons
              else array['similar_name'] end,
         case when cardinality(s.strong_reasons) > 0 then 'strong' else 'possible' end,
         case when cardinality(s.strong_reasons) > 0 then 1::real else s.sim::real end
    from scored s
   where cardinality(s.strong_reasons) > 0 or s.sim >= p_similarity
   order by 10 desc, s.number
   limit 20
$function$;

CREATE OR REPLACE FUNCTION public.lead_duplicate_groups(p_workspace_id uuid)
 RETURNS TABLE(reason text, ids uuid[], latest timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with base as (
    select id, created_at, email_normalized, website_key, social_keys, nullif(company_name_normalized, '') as name_key
      from public.leads
     where workspace_id = p_workspace_id and anonymized_at is null and internal = false
  ),
  keyed as (
    select 'email' as reason, email_normalized as k, id, created_at from base where email_normalized is not null
    union all
    select 'website', website_key, id, created_at from base where website_key is not null
    union all
    select 'name', name_key, id, created_at from base where name_key is not null
    union all
    select 'social', s.k, b.id, b.created_at from base b cross join lateral unnest(b.social_keys) as s(k)
  )
  select reason, (array_agg(id order by created_at desc))[1:20], max(created_at)
    from keyed
   group by reason, k
  having count(*) > 1
   order by max(created_at) desc
   limit 300
$function$;
