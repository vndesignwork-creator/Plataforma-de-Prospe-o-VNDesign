/**
 * Manual do site entregue ao cliente: o que foi feito, onde entrar, como mexer,
 * o que não mexer e as datas a lembrar. Os textos base estão aqui (em português
 * simples, para quem não é da área); cada projeto pode juntar notas suas.
 */

/** O que o cliente pode mudar sozinho, por gestor de conteúdos. */
export const SITE_MANUAL_HOWTO: Record<'wordpress' | 'outro', string[]> = {
  wordpress: [
    'Entre na área de administração com o endereço e o utilizador que estão neste manual.',
    'Para mudar textos e imagens de uma página: Páginas → passe o rato pela página → Editar.',
    'Para escrever uma notícia ou artigo: Artigos → Adicionar novo.',
    'Depois de mudar alguma coisa, carregue em Atualizar (canto superior direito) para ficar no ar.',
    'As imagens novas devem ter menos de 500 KB, senão o site fica lento.',
  ],
  outro: [
    'Entre na área de administração com o endereço e o utilizador que estão neste manual.',
    'Mude os textos e as imagens nas páginas que quiser e guarde.',
    'As imagens novas devem ter menos de 500 KB, senão o site fica lento.',
  ],
};

/** O que é melhor não mexer sem avisar (evita o site partir). */
export const SITE_MANUAL_CAREFUL = [
  'Instalar ou atualizar extensões (plugins) e temas sem avisar: é a causa mais comum de um site deixar de abrir.',
  'Mudar o endereço do site, o domínio ou as definições do alojamento.',
  'Apagar páginas, imagens ou ficheiros que não sabe para que servem.',
  'Mudar a palavra-passe do alojamento sem guardar a nova num sítio seguro.',
];

/** O essencial em três linhas, para a primeira página do manual. */
export function siteManualIntro(client: string, host: string | null): string {
  const site = host ? `do site ${host}` : 'do seu site';
  return `Este manual é ${site}, feito para ${client}. Explica onde entrar, o que pode mudar sozinho, o que é melhor não mexer e as datas que convém não esquecer. Em caso de dúvida, fale connosco antes de mexer — é sempre mais rápido do que arranjar depois.`;
}
