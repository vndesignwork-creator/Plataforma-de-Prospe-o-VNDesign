import { afterEach, describe, expect, it } from 'vitest';
import { openSecret, sealSecret, sealedWithCurrentKey, signValue, verifySigned } from './secret-box';

describe('assinaturas', () => {
  it('só aceita o valor assinado, e só para o mesmo fim', () => {
    process.env.AI_KEYS_SECRET ||= 'segredo-de-teste';
    const signed = signValue('ws.lead.2026-01-01T00:00:00Z', 'free-audit-request');
    expect(verifySigned(signed, 'free-audit-request')).toBe('ws.lead.2026-01-01T00:00:00Z');
    expect(verifySigned(signed, 'outro-fim')).toBeNull();
    const [encoded, mac] = signed.split('.');
    expect(verifySigned(`${Buffer.from('ws.outro.2026').toString('base64url')}.${mac}`, 'free-audit-request')).toBeNull();
    expect(verifySigned(`${encoded}.x${mac!.slice(1)}`, 'free-audit-request')).toBeNull();
    expect(verifySigned('lixo', 'free-audit-request')).toBeNull();
  });
});

describe('trocar a chave de cifra sem perder nada', () => {
  const antiga = 'chave-antiga-de-teste-com-tamanho-suficiente';
  const nova = 'chave-nova-de-teste-com-tamanho-suficiente';

  const supabase = process.env.SUPABASE_SECRET_KEY;

  afterEach(() => {
    delete process.env.AI_KEYS_SECRET;
    delete process.env.AI_KEYS_SECRET_PREVIOUS;
    if (supabase === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = supabase;
  });

  it('o que foi cifrado com a chave antiga continua a abrir enquanto ela for a anterior', () => {
    process.env.AI_KEYS_SECRET = antiga;
    const guardado = sealSecret('palavra-passe-do-cliente');

    // Só com a chave nova, o que estava guardado deixa de abrir.
    process.env.AI_KEYS_SECRET = nova;
    expect(openSecret(guardado)).toBeNull();

    // Com a antiga declarada, volta a abrir.
    process.env.AI_KEYS_SECRET_PREVIOUS = antiga;
    expect(openSecret(guardado)).toBe('palavra-passe-do-cliente');
  });

  it('o que se grava de novo usa sempre a chave em uso, não a anterior', () => {
    process.env.AI_KEYS_SECRET = nova;
    process.env.AI_KEYS_SECRET_PREVIOUS = antiga;
    const guardado = sealSecret('segredo-novo');

    expect(sealedWithCurrentKey(guardado)).toBe(true);

    // Sem a anterior, continua a abrir: foi cifrado com a que fica a valer.
    delete process.env.AI_KEYS_SECRET_PREVIOUS;
    expect(openSecret(guardado)).toBe('segredo-novo');
  });

  it('sealedWithCurrentKey distingue o que já foi recifrado do que falta', () => {
    process.env.AI_KEYS_SECRET = antiga;
    const porRecifrar = sealSecret('ainda na antiga');

    process.env.AI_KEYS_SECRET = nova;
    process.env.AI_KEYS_SECRET_PREVIOUS = antiga;
    expect(sealedWithCurrentKey(porRecifrar)).toBe(false);
    expect(sealedWithCurrentKey(sealSecret('já na nova'))).toBe(true);
  });

  it('as assinaturas feitas com a chave anterior continuam válidas', () => {
    process.env.AI_KEYS_SECRET = antiga;
    const assinado = signValue('ws.lead.2026-01-01T00:00:00Z', 'free-audit-request');

    process.env.AI_KEYS_SECRET = nova;
    expect(verifySigned(assinado, 'free-audit-request')).toBeNull();

    process.env.AI_KEYS_SECRET_PREVIOUS = antiga;
    expect(verifySigned(assinado, 'free-audit-request')).toBe('ws.lead.2026-01-01T00:00:00Z');
  });

  it('o que foi cifrado antes de existir a AI_KEYS_SECRET continua a abrir', () => {
    // Antes, a cifra usava a chave do Supabase. Ao estrear a AI_KEYS_SECRET, nada
    // se perde: a do Supabase é sempre tentada como anterior.
    process.env.SUPABASE_SECRET_KEY = 'chave-do-supabase-de-teste-comprida';
    const guardado = sealSecret('palavra-passe-antiga');

    process.env.AI_KEYS_SECRET = nova;
    expect(openSecret(guardado)).toBe('palavra-passe-antiga');
    expect(sealedWithCurrentKey(guardado)).toBe(false);
  });

  it('um texto que não abre com nenhuma das chaves dá null', () => {
    process.env.AI_KEYS_SECRET = nova;
    process.env.AI_KEYS_SECRET_PREVIOUS = antiga;
    process.env.AI_KEYS_SECRET = 'terceira-chave-sem-relacao-nenhuma';
    expect(openSecret('v1.aaaa.bbbb.cccc')).toBeNull();
  });
});
