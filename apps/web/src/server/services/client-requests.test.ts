/**
 * A nota do cliente nos pedidos ("O que precisamos de si"): cada envio junta-se
 * ao anterior, porque na página do cliente o campo vem sempre vazio.
 */
import { describe, expect, it } from 'vitest';
import { mergeClientNote } from './client-requests';

describe('mergeClientNote', () => {
  it('guarda a nota do primeiro envio', () => {
    expect(mergeClientNote(null, 'O texto está no link')).toBe('O texto está no link');
  });

  it('não apaga a nota anterior quando o cliente envia só um ficheiro', () => {
    expect(mergeClientNote('O texto está no link', null)).toBe('O texto está no link');
  });

  it('junta a nota nova à anterior', () => {
    expect(mergeClientNote('Primeiro', 'Depois')).toBe('Primeiro\n\nDepois');
  });

  it('sem nota nenhuma fica null (e não uma linha vazia)', () => {
    expect(mergeClientNote(null, null)).toBeNull();
    expect(mergeClientNote('   ', null)).toBeNull();
  });

  it('no limite da coluna (2000) sai o início, nunca o que o cliente acabou de escrever', () => {
    const nova = 'B'.repeat(300);
    const juntas = mergeClientNote('A'.repeat(1900), nova)!;
    expect(juntas.length).toBe(2000);
    expect(juntas.endsWith(nova)).toBe(true);
  });
});
