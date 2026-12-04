-- A página do cliente (/p/<código>) mostra o progresso das tarefas do projeto.
-- Mostrava TODAS, incluindo as que a plataforma cria sozinha como lembretes
-- teus — e que o cliente não devia ler:
--
--   "Juntar o projeto ao portefólio"
--   "Propor um novo serviço (manutenção, redes sociais, novos materiais…)"
--   "Renovar: Alojamento (Padaria Silva)"
--   "Aniversário do site: 1 ano (Padaria Silva)"
--   "Enviar o ponto de situação do mês"
--
-- As tarefas que escreves à mão continuam à vista: são a lista do projeto.

alter table public.lead_tasks add column if not exists internal boolean not null default false;

comment on column public.lead_tasks.internal is
  'Lembrete teu: não aparece na página do cliente (/p/<código>). As tarefas escritas à mão ficam a false.';

-- As que já estão criadas com estes títulos passam a ser só tuas.
update public.lead_tasks set internal = true
 where internal = false
   and (
        title = 'Juntar o projeto ao portefólio'
     or title like 'Propor um novo serviço%'
     or title like 'Renovar: %'
     or title like 'Aniversário do site: %'
     or title = 'Enviar o ponto de situação do mês'
   );
