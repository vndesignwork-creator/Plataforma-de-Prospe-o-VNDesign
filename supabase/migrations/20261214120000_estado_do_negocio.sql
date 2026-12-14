-- "Ainda existe?": guarda o que o Google Maps diz sobre o negócio do lead, para não
-- se gastar tempo a contactar empresas que já fecharam.
--
--  - business_status:    aberto | fechado_temporariamente | fechado | nao_encontrado.
--                        Fica null quando o Google encontrou o sítio mas não disse
--                        nada do estado (verificado, sem resposta).
--  - business_status_on: quando foi verificado. A resposta envelhece — uma empresa
--                        aberta hoje pode fechar amanhã —, por isso a data anda
--                        sempre ao lado do estado.
alter table public.leads add column if not exists business_status text;
alter table public.leads add column if not exists business_status_on timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leads_business_status_check') then
    alter table public.leads
      add constraint leads_business_status_check
      check (business_status is null or business_status in ('aberto', 'fechado_temporariamente', 'fechado', 'nao_encontrado'));
  end if;
end
$$;

-- Os leads marcados são poucos, mas são consultados para os tirar da prospeção.
create index if not exists leads_business_status_idx
  on public.leads (workspace_id, business_status)
  where business_status is not null;

comment on column public.leads.business_status is 'O negócio ainda está aberto, segundo o Google Maps (null = por verificar ou sem resposta)';
comment on column public.leads.business_status_on is 'Quando o estado do negócio foi verificado no Google Maps';
