-- A reciclagem promete guardar o lead "com tudo" durante 30 dias, mas a cópia
-- de segurança só cobria 20 das tabelas do lead. Seis ficavam de fora e, como
-- apagar o lead as apaga em cascata, desapareciam de vez — mesmo repondo o
-- lead logo a seguir:
--
--   client_renewals        renovações e avenças (com os valores e as datas)
--   testimonials           testemunhos do cliente
--   site_monitors          vigilância do site
--   client_requests        pedidos do cliente
--   deliverable_pins       comentários do cliente nas imagens
--   lead_competitor_sites  comparação com os concorrentes
--
-- Ficam de fora de propósito, como os temporizadores do Pomodoro:
--   automation_rule_runs   só diz que uma regra correu; se a regra entretanto
--                          foi apagada, repor o lead rebentava com erro;
--   notifications          avisos do sino, que se apagam sozinhos.
--
-- A ordem é a da reposição: uma tabela entra depois daquela a que se refere
-- (deliverable_pins depois de project_deliverables e de lead_tasks).

create or replace function public.vnd_lead_child_tables()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'site_audits', 'proposals', 'lead_tasks', 'lead_payments', 'lead_meetings', 'lead_projects',
    'project_revisions', 'project_time_entries', 'project_deliverables', 'deliverable_pins',
    'lead_contracts', 'project_briefings', 'project_expenses', 'email_tracking', 'project_collaborators',
    'lead_brand_kits', 'lead_accesses', 'ai_visibility_checks', 'lead_geo', 'lead_sequence_state',
    'client_renewals', 'client_requests', 'site_monitors', 'testimonials', 'lead_competitor_sites',
    'lead_activities'
  ]
$$;
