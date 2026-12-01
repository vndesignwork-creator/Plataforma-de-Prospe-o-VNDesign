import { describe, expect, it } from 'vitest';
import { bestCompetitor, comparisonSentence, seconds, siteName } from '../src/competitors';

const lead = { pagespeed_mobile: 34, response_ms: 5800, has_viewport: false, https: true };

describe('comparar com concorrentes', () => {
  it('mostra o domínio quando não se sabe o nome', () => {
    expect(siteName({ name: null, url: 'https://www.exemplo.pt/sobre' })).toBe('exemplo.pt');
    expect(siteName({ name: 'Padaria Sol', url: 'https://outra.pt' })).toBe('Padaria Sol');
  });

  it('segundos com uma casa decimal', () => {
    expect(seconds(1234)).toBe('1,2 s');
    expect(seconds(null)).toBeNull();
  });

  it('escolhe o melhor concorrente pelo PageSpeed e, empatado, pelo mais rápido', () => {
    const melhor = bestCompetitor([
      { name: 'A', pagespeed_mobile: 60, response_ms: 3000 },
      { name: 'B', pagespeed_mobile: 78, response_ms: 2000 },
      { name: 'C', pagespeed_mobile: 78, response_ms: 1200 },
    ]);
    expect(melhor?.name).toBe('C');
  });

  it('ignora concorrentes sem números (ex.: o site não abriu)', () => {
    expect(bestCompetitor([{ name: 'A', pagespeed_mobile: null, response_ms: null }])).toBeNull();
    expect(comparisonSentence(lead, [{ name: 'A', pagespeed_mobile: null, response_ms: null }])).toBeNull();
  });

  it('junta as diferenças numa frase para o email', () => {
    const frase = comparisonSentence(lead, [{ name: 'Padaria Sol', pagespeed_mobile: 78, response_ms: 1200, has_viewport: true, https: true }]);
    expect(frase).toBe('O site de Padaria Sol abre em 1,2 s, o seu em 5,8 s, tem 78/100 de velocidade no telemóvel, o seu tem 34/100 e está preparado para telemóvel, o seu não.');
  });

  it('não diz nada quando o lead não está pior', () => {
    const bom = { pagespeed_mobile: 90, response_ms: 800, has_viewport: true, https: true };
    expect(comparisonSentence(bom, [{ name: 'A', pagespeed_mobile: 85, response_ms: 900, has_viewport: true, https: true }])).toBeNull();
  });

  it('diferenças pequenas não contam (meio segundo e 10 pontos)', () => {
    const frase = comparisonSentence({ pagespeed_mobile: 70, response_ms: 1400, has_viewport: true, https: true }, [
      { name: 'A', pagespeed_mobile: 75, response_ms: 1100, has_viewport: true, https: true },
    ]);
    expect(frase).toBeNull();
  });
});
