-- Repor um lead da reciclagem deixa de mudar o número das propostas e dos contratos.
--
-- O número das propostas (e, com a migração 20261206120000, dos contratos) é dado
-- por um contador do workspace num gatilho BEFORE INSERT. Esse gatilho punha
-- sempre um número novo, mesmo quando a linha já trazia o seu: ao repor um lead da
-- reciclagem, uma proposta "P-003" que o cliente tinha recebido (no PDF e no link)
-- voltava como "P-012", e o mesmo aconteceria aos contratos -- documentos com
-- valor legal. O número dos próprios leads já era respeitado (vnd_leads_assign_number).
--
-- Agora os dois gatilhos guardam o número que vem indicado quando a reposição liga a
-- marca `vnd.keep_numbers` (como a marca `vnd.skip_update_log`, que já evita os
-- "Lead editado" a mais), e o contador acompanha esse número para o seguinte não
-- repetir. Fora da reposição nada muda: o número continua a ser dado pela base de
-- dados dentro do próprio INSERT, por isso não repete nem volta atrás.

create or replace function public.vnd_proposals_assign_number()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- A repor da reciclagem: fica o número que a proposta já tinha.
  if new.number is not null and coalesce(current_setting('vnd.keep_numbers', true), '') = '1' then
    update public.workspaces
       set proposal_counter = greatest(proposal_counter, new.number)
     where id = new.workspace_id;
    return new;
  end if;
  update public.workspaces
     set proposal_counter = proposal_counter + 1
   where id = new.workspace_id
  returning proposal_counter into new.number;
  return new;
end
$$;

create or replace function public.vnd_contracts_assign_number()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- A repor da reciclagem: fica o número que o contrato já tinha.
  if new.number is not null and coalesce(current_setting('vnd.keep_numbers', true), '') = '1' then
    update public.workspaces
       set contract_counter = greatest(contract_counter, new.number)
     where id = new.workspace_id;
    return new;
  end if;
  update public.workspaces
     set contract_counter = contract_counter + 1
   where id = new.workspace_id
  returning contract_counter into new.number;
  return new;
end
$$;

-- A reposição liga a marca enquanto entram as linhas guardadas (igual ao resto).
create or replace function public.restore_trashed_lead(p_trash_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trash public.lead_trash;
  v_lead public.leads;
  v_table text;
  v_rows jsonb;
begin
  select * into v_trash from public.lead_trash where id = p_trash_id for update;
  if not found or not public.is_workspace_staff(v_trash.workspace_id) then
    raise exception using errcode = 'P0002', message = 'Não encontrado na reciclagem.';
  end if;
  if exists (select 1 from public.leads where id = v_trash.lead_id) then
    raise exception using errcode = '23505', message = 'Este lead já foi reposto.';
  end if;

  v_lead := jsonb_populate_record(null::public.leads, v_trash.snapshot -> 'lead');
  -- Sempre o mesmo lead e o mesmo workspace da reciclagem.
  v_lead.id := v_trash.lead_id;
  v_lead.workspace_id := v_trash.workspace_id;
  -- O que entretanto deixou de existir fica vazio.
  if v_lead.client_of is not null and not exists (select 1 from public.leads where id = v_lead.client_of) then
    v_lead.client_of := null;
  end if;
  if v_lead.assigned_to is not null and not exists (select 1 from public.workspace_members m where m.workspace_id = v_lead.workspace_id and m.user_id = v_lead.assigned_to) then
    v_lead.assigned_to := null;
  end if;
  if v_lead.sector_id is not null and not exists (select 1 from public.sectors s where s.id = v_lead.sector_id) then
    v_lead.sector_id := null;
  end if;
  -- Sem "Lead editado" nem "Criado" a mais: a linha do tempo volta como estava.
  perform set_config('vnd.skip_update_log', '1', true);
  -- As propostas e os contratos voltam com o número que já tinham (ver os gatilhos acima).
  perform set_config('vnd.keep_numbers', '1', true);
  insert into public.leads select v_lead.*;

  foreach v_table in array public.vnd_lead_child_tables() loop
    -- O que os gatilhos criaram ao inserir o lead sai; entra o que estava guardado.
    execute format('delete from public.%I where lead_id = $1', v_table) using v_lead.id;
    v_rows := v_trash.snapshot -> 'children' -> v_table;
    if v_rows is not null and jsonb_array_length(v_rows) > 0 then
      -- Só linhas deste lead e deste workspace.
      execute format(
        'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r where r.workspace_id = $2 and r.lead_id = $3',
        v_table, v_table
      ) using v_rows, v_lead.workspace_id, v_lead.id;
    end if;
  end loop;
  perform set_config('vnd.skip_update_log', '', true);
  perform set_config('vnd.keep_numbers', '', true);

  -- Os outros projetos do mesmo cliente voltam a apontar para ele.
  update public.leads set client_of = v_lead.id
   where id in (select (jsonb_array_elements_text(v_trash.snapshot -> 'client_of_children'))::uuid)
     and client_of is null;

  delete from public.lead_trash where id = p_trash_id;
  return v_lead.id;
end
$$;
grant execute on function public.restore_trashed_lead(uuid) to authenticated;
