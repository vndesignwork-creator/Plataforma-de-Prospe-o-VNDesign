import { describe, expect, it } from 'vitest';
import { clientIp } from './client-ip';

const pedido = (headers: Record<string, string>) => new Request('https://exemplo.pt/', { headers });

describe('clientIp', () => {
  it('usa o endereço escrito pela Cloudflare', () => {
    expect(clientIp(pedido({ 'cf-connecting-ip': '5.5.5.5', 'x-forwarded-for': '9.9.9.9, 5.5.5.5, 172.70.1.1' }))).toBe('5.5.5.5');
  });

  it('sem Cloudflare, usa o endereço escrito pelo servidor', () => {
    expect(clientIp(pedido({ 'x-real-ip': '81.1.2.3', 'x-forwarded-for': '9.9.9.9' }))).toBe('81.1.2.3');
  });

  it('não se deixa enganar pelo endereço que o visitante inventa na lista', () => {
    // O visitante mandou "9.9.9.9"; o servidor acrescentou o verdadeiro à direita.
    expect(clientIp(pedido({ 'x-forwarded-for': '9.9.9.9, 81.1.2.3' }))).toBe('81.1.2.3');
  });

  it('uma lista com um só endereço continua a servir', () => {
    expect(clientIp(pedido({ 'x-forwarded-for': '81.1.2.3' }))).toBe('81.1.2.3');
  });

  it('sem nada, devolve null (e não rebenta)', () => {
    expect(clientIp(pedido({}))).toBeNull();
    expect(clientIp(pedido({ 'x-forwarded-for': ' , ' }))).toBeNull();
  });

  it('não deixa passar um valor enorme', () => {
    expect(clientIp(pedido({ 'x-real-ip': 'a'.repeat(500) }))).toHaveLength(100);
  });
});
