-- Número dos contratos dado pela base de dados, como nas propostas.
--
-- A plataforma lia o maior número já usado e somava 1. Daí dois problemas num
-- documento com valor legal: dois pedidos ao mesmo tempo (dois cliques no botão
-- "Novo contrato") escolhiam o mesmo número e um deles falhava com erro; e
-- apagar o último contrato fazia o número voltar atrás, ficando dois
-- "Contrato-003.pdf" diferentes ao longo do tempo.
--
-- Agora é um contador por workspace, somado dentro do próprio INSERT (como o
-- proposal_counter das propostas): nunca repete nem volta atrás.
alter table public.workspaces add column if not exists contract_counter integer not null default 0;

-- Começa no maior número já usado em cada workspace (nada muda nos contratos que existem).
update public.workspaces w
   set contract_counter = greatest(
     w.contract_counter,
     coalesce((select max(c.number) from public.lead_contracts c where c.workspace_id = w.id), 0)
   );

create or replace function public.vnd_contracts_assign_number()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.workspaces
     set contract_counter = contract_counter + 1
   where id = new.workspace_id
  returning contract_counter into new.number;
  return new;
end
$$;

drop trigger if exists lead_contracts_assign_number on public.lead_contracts;
create trigger lead_contracts_assign_number before insert on public.lead_contracts
  for each row execute function public.vnd_contracts_assign_number();
