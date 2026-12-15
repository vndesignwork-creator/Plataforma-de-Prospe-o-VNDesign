/**
 * A Google pode recusar (chave, API por ativar, IP do servidor fora da lista).
 * Uma recusa não pode passar por "não encontrado": quem grava a resposta na
 * ficha marcaria como inexistente um negócio que está aberto.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupPlace, lookupPlaceOrThrow } from './share';
import { ApiError } from '../http';

const CHAVE = process.env.GOOGLE_PLACES_API_KEY;

function respondeCom(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })));
}

beforeEach(() => {
  process.env.GOOGLE_PLACES_API_KEY = 'chave-de-teste';
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (CHAVE === undefined) delete process.env.GOOGLE_PLACES_API_KEY;
  else process.env.GOOGLE_PLACES_API_KEY = CHAVE;
});

describe('lookupPlaceOrThrow', () => {
  it('dá erro quando a Google recusa (não devolve "sem resultados")', async () => {
    respondeCom({ error: { message: 'Permission denied on the service.' } }, 403);
    await expect(lookupPlaceOrThrow('Electro Colina Amadora')).rejects.toBeInstanceOf(ApiError);
  });

  it('a mensagem de erro diz o que confirmar, incluindo os endereços do servidor', async () => {
    respondeCom({ error: { message: 'Permission denied on the service.' } }, 403);
    await expect(lookupPlaceOrThrow('Electro Colina Amadora')).rejects.toThrow(/IPv4 e IPv6/);
  });

  it('devolve null quando a Google responde sem resultados', async () => {
    respondeCom({ places: [] });
    await expect(lookupPlaceOrThrow('Empresa que nao existe')).resolves.toBeNull();
  });

  it('devolve o negócio quando a Google o encontra', async () => {
    respondeCom({ places: [{ displayName: { text: 'Electro Colina' }, businessStatus: 'OPERATIONAL' }] });
    await expect(lookupPlaceOrThrow('Electro Colina Amadora')).resolves.toMatchObject({ name: 'Electro Colina', status: 'aberto' });
  });

  it('com confirmação, escolhe o candidato certo e não o primeiro', async () => {
    respondeCom({
      places: [
        { displayName: { text: 'LP Life Projects' }, businessStatus: 'OPERATIONAL' },
        { displayName: { text: 'LMFL Obras' }, businessStatus: 'CLOSED_PERMANENTLY' },
      ],
    });
    const r = await lookupPlaceOrThrow('LMFL Amadora', (p) => p.name === 'LMFL Obras');
    expect(r).toMatchObject({ name: 'LMFL Obras', status: 'fechado' });
  });

  it('com confirmação, devolve null quando nenhum candidato é a empresa certa', async () => {
    respondeCom({ places: [{ displayName: { text: 'LP Life Projects' }, businessStatus: 'OPERATIONAL' }] });
    await expect(lookupPlaceOrThrow('LMFL Amadora', (p) => p.name === 'LMFL Obras')).resolves.toBeNull();
  });

  it('dá erro quando falta a chave', async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    respondeCom({ places: [] });
    await expect(lookupPlaceOrThrow('Electro Colina')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('lookupPlace (extra, pode falhar em silêncio)', () => {
  it('devolve null quando a Google recusa, sem dar erro', async () => {
    respondeCom({ error: { message: 'Permission denied on the service.' } }, 403);
    await expect(lookupPlace('Electro Colina Amadora')).resolves.toBeNull();
  });

  it('devolve o negócio quando a Google o encontra', async () => {
    respondeCom({ places: [{ displayName: { text: 'Electro Colina' }, businessStatus: 'CLOSED_PERMANENTLY' }] });
    await expect(lookupPlace('Electro Colina Amadora')).resolves.toMatchObject({ status: 'fechado' });
  });
});
