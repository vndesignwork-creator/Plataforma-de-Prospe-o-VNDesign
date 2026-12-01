-- Comparar o site do lead com os sites dos concorrentes (velocidade, telemóvel,
-- HTTPS). Guarda-se a última comparação de cada lead, para não andar a repetir
-- a análise de cada vez que se abre a ficha.

create table public.lead_competitor_sites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  lead_id uuid not null,
  -- O nome quando se sabe (vem do "Aparece nas IAs?"); senão mostra-se o domínio.
  name text check (name is null or length(name) <= 200),
  url text not null check (length(url) between 1 and 500),
  status text not null check (status in ('done', 'error')),
  pagespeed_mobile integer check (pagespeed_mobile is null or pagespeed_mobile between 0 and 100),
  response_ms integer,
  https boolean,
  ssl_valid boolean,
  has_viewport boolean,
  cms text check (cms is null or length(cms) <= 100),
  error text check (error is null or length(error) <= 500),
  checked_at timestamptz not null default now(),
  foreign key (workspace_id, lead_id) references public.leads (workspace_id, id) on delete cascade
);
create index lead_competitor_sites_lead_idx on public.lead_competitor_sites (lead_id, checked_at desc);

alter table public.lead_competitor_sites enable row level security;
create policy lead_competitor_sites_member_all on public.lead_competitor_sites for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));

-- Apagar um lead leva a comparação com ele (e repô-lo traz-la de volta).
create or replace function public.vnd_lead_child_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'site_audits', 'proposals', 'lead_tasks', 'lead_payments', 'lead_meetings', 'lead_projects',
    'project_revisions', 'project_time_entries', 'project_deliverables', 'lead_contracts',
    'project_briefings', 'project_expenses', 'email_tracking', 'project_collaborators',
    'lead_brand_kits', 'lead_accesses', 'ai_visibility_checks', 'lead_geo', 'lead_sequence_state',
    'testimonials', 'lead_competitor_sites', 'lead_activities'
  ]
$$;
