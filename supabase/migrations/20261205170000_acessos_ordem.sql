-- Os acessos de um cliente apareciam sempre por ordem alfabética do nome. Com
-- uma coluna "position" passam a poder ser arrastados para a ordem que fizer
-- sentido (primeiro o domínio, depois o alojamento, depois o WordPress…).
--
-- Os que já existem ficam com a ordem que tinham (alfabética), para nada
-- mudar de sítio sozinho.

alter table public.lead_accesses add column if not exists position integer not null default 0;
comment on column public.lead_accesses.position is 'Ordem escolhida à mão (menor = mais acima); empate desempata pelo nome.';

create index if not exists lead_accesses_order_idx on public.lead_accesses (lead_id, position, label);

with ordenados as (
  select id, row_number() over (partition by lead_id order by label, id) as n
    from public.lead_accesses
)
update public.lead_accesses a set position = o.n
  from ordenados o
 where o.id = a.id and a.position = 0;
