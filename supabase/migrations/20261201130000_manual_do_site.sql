-- Manual do site para o cliente (PDF): as notas à medida de cada projeto
-- ("como mudar os textos", "o que não mexer"), que entram no documento.
alter table public.lead_projects
  add column if not exists manual_notes text;

alter table public.lead_projects
  drop constraint if exists lead_projects_manual_notes_check;
alter table public.lead_projects
  add constraint lead_projects_manual_notes_check check (manual_notes is null or length(manual_notes) <= 4000);
