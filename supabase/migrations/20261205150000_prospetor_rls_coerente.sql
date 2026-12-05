-- O prospetor (equipa de prospeção) não vê a parte do negócio: as tabelas
-- sensíveis estão fechadas no RLS com is_workspace_staff e a API tem a mesma
-- lista (prospector-access.ts). Seis tabelas tinham ficado do lado errado:
--
--  * fixed_costs, client_renewals, client_requests, deliverable_pins e
--    testimonials estavam abertas a qualquer membro, por isso um prospetor
--    conseguia ler os custos fixos do negócio, os valores das renovações, os
--    pedidos dos clientes e os testemunhos diretamente da base de dados
--    (a API já lhe dizia 403, mas o PostgREST responde com o token dele);
--  * lead_brand_kits estava fechada ao prospetor, mas a API dá-lhe de
--    propósito o kit de marca e os ficheiros do lead (fotos do espaço,
--    menu…): na prática a página abria vazia e não deixava guardar nada.
--
-- Verificado com um prospetor a sério numa base de dados de teste: antes
-- via as cinco tabelas e não conseguia escrever no kit de marca.

drop policy if exists fixed_costs_member_all on public.fixed_costs;
create policy fixed_costs_staff_all on public.fixed_costs for all to authenticated
  using (public.is_workspace_staff(workspace_id))
  with check (public.is_workspace_staff(workspace_id));

drop policy if exists client_renewals_member_all on public.client_renewals;
create policy client_renewals_staff_all on public.client_renewals for all to authenticated
  using (public.is_workspace_staff(workspace_id))
  with check (public.is_workspace_staff(workspace_id));

drop policy if exists client_requests_member_all on public.client_requests;
create policy client_requests_staff_all on public.client_requests for all to authenticated
  using (public.is_workspace_staff(workspace_id))
  with check (public.is_workspace_staff(workspace_id));

drop policy if exists deliverable_pins_member_all on public.deliverable_pins;
create policy deliverable_pins_staff_all on public.deliverable_pins for all to authenticated
  using (public.is_workspace_staff(workspace_id))
  with check (public.is_workspace_staff(workspace_id));

drop policy if exists testimonials_member_all on public.testimonials;
create policy testimonials_staff_all on public.testimonials for all to authenticated
  using (public.is_workspace_staff(workspace_id))
  with check (public.is_workspace_staff(workspace_id));

-- O contrário: o kit de marca e os ficheiros do lead são da prospeção também.
drop policy if exists lead_brand_kits_staff_all on public.lead_brand_kits;
create policy lead_brand_kits_member_all on public.lead_brand_kits for all to authenticated
  using (public.is_workspace_member(workspace_id))
  with check (public.is_workspace_member(workspace_id));
