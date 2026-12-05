-- Um endereço como "youtube.com/@canal" ou "tiktok.com/@nome" não era reconhecido
-- como rede social: ao procurar o nome de utilizador no endereço ("^.*@"), a função
-- cortava tudo até ao @ do caminho e ficava com "canal" em vez de "youtube.com".
-- O mesmo nos diretórios. Assim, esses links ficaram no campo "Website" (a plataforma
-- analisava-os como se fossem o site do cliente, e a vigilância do site continuou a
-- vigiar a página da rede social).
--
-- As funções passam a tirar primeiro o endereço do servidor e só depois o nome de
-- utilizador — como já fazia a vnd_website_key — e aceitam links sem protocolo
-- ("//exemplo.pt/x"). Verificado contra a versão em TypeScript (packages/core/src/links.ts)
-- com 40 endereços: zero diferenças.

create or replace function public.vnd_is_social_url(p text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(
    regexp_replace(
      regexp_replace(
        split_part(regexp_replace(lower(btrim(p)), '^([a-z][a-z0-9+.-]*:)?//', ''), '/', 1),
        '^.*@', ''),
      '([:?#].*$)', '')
    ~ '^((www|m|mobile)\.)?([a-z0-9-]+\.)*(facebook\.com|fb\.com|instagram\.com|linkedin\.com|tiktok\.com|twitter\.com|x\.com|youtube\.com|linktr\.ee|business\.site)$',
    false)
$$;

create or replace function public.vnd_is_directory_url(p text)
returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(
    regexp_replace(
      regexp_replace(
        split_part(regexp_replace(lower(btrim(p)), '^([a-z][a-z0-9+.-]*:)?//', ''), '/', 1),
        '^.*@', ''),
      '([:?#].*$)', '')
    ~ '^((www|m|mobile)\.)?([a-z0-9-]+\.)*(sluurpy\.[a-z.]+|restaurantguru\.[a-z.]+|wanderlog\.com|tripadvisor\.[a-z.]+|thefork\.[a-z.]+|zomato\.com|yelp\.[a-z.]+|paginasamarelas\.pt|zaask\.pt|fixando\.pt|guiadacidade\.pt|booking\.com|maps\.app\.goo\.gl|goo\.gl|google\.[a-z.]+)$',
    false)
$$;

-- Os leads que escaparam às correções de 20261013000100 e 20261108003700.
do $$
begin
  -- Sem "Lead editado" na linha do tempo: é uma correção de dados.
  perform set_config('vnd.skip_update_log', '1', true);

  update public.leads
     set source_url = website, website = null
   where (public.vnd_is_social_url(website) or public.vnd_is_directory_url(website))
     and nullif(btrim(source_url), '') is null;

  update public.leads
     set website = null
   where (public.vnd_is_social_url(website) or public.vnd_is_directory_url(website))
     and public.vnd_website_key(source_url) = public.vnd_website_key(website);

  update public.leads
     set notes = concat_ws(E'\n', nullif(btrim(notes), ''), 'Rede social: ' || website),
         website = null
   where public.vnd_is_social_url(website);

  update public.leads
     set notes = concat_ws(E'\n', nullif(btrim(notes), ''), 'Link de diretório: ' || website),
         website = null
   where public.vnd_is_directory_url(website);

  -- A Fonte que é uma rede social fica também nas redes sociais do lead.
  update public.leads
     set social_links = array_append(social_links, btrim(source_url))
   where public.vnd_is_social_url(source_url)
     and not (btrim(source_url) = any(social_links));

  -- "Rede social: …" nas notas: passa para o campo e sai das notas.
  update public.leads l
     set social_links = (
           select coalesce(array_agg(distinct u), '{}')
             from unnest(l.social_links || array(
               select btrim(m[1]) from regexp_matches(l.notes, 'Rede social: (\S+)', 'g') as m
             )) u
         ),
         notes = nullif(btrim(regexp_replace(l.notes, '\n?Rede social: \S+', '', 'g')), '')
   where l.notes ~ 'Rede social: \S+';

  perform set_config('vnd.skip_update_log', '', true);
end
$$;

-- Vigilância de páginas que não são o site do cliente.
delete from public.site_monitors where public.vnd_is_social_url(url) or public.vnd_is_directory_url(url);
