-- =============================================================================
-- Mais lembretes da plataforma que não devem aparecer na página do cliente
-- (/p/<código>): os da vigilância dos sites e os dos formulários.
--
-- Completa a 20261205003000: essa marcou as tarefas do fim do projeto, das
-- renovações, do aniversário do site e do ponto de situação mensal. Faltavam
-- estas, criadas pela vigilância dos sites dos clientes e pelos formulários:
--   "Contactar <nome>: … (oportunidade)"      — é uma oportunidade de venda
--   "Propor otimização a <nome>: …"           — o cliente não vê que lhe vais propor
--   "Ver o site em baixo: <site> (<nome>)"
--   "Renovar o certificado SSL de <site> (expira a DD/MM/AAAA)"
--   "Renovar o domínio <domínio> (expirou a DD/MM/AAAA)"
--   "Responder ao pedido do site"
--   "Responder a quem deixou o contacto no cartão"
--
-- Os títulos são comparados pela forma COMPLETA (e não por "começa por"): uma
-- tarefa escrita à mão como "Renovar o domínio — falar com o cliente primeiro"
-- tem de continuar a aparecer ao cliente, e com um "like" solto não aparecia.
-- =============================================================================

update public.lead_tasks set internal = true
 where internal = false
   and (
        title ~ '^Contactar .+ \(oportunidade\)$'
     or title ~ '^Propor otimização a .+: .+$'
     or title ~ '^Ver o site em baixo: \S+ \(.+\)$'
     or title ~ '^Renovar o certificado SSL de \S+ \((expira|expirou) a \d{2}/\d{2}/\d{4}\)$'
     or title ~ '^Renovar o domínio \S+ \((expira|expirou) a \d{2}/\d{2}/\d{4}\)$'
     or title = 'Responder ao pedido do site'
     or title = 'Responder a quem deixou o contacto no cartão'
   );
