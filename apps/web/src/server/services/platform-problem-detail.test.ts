import { describe, expect, it } from 'vitest';
import { ApiError } from '../http';
import { problemDetail } from './platform';

describe('o detalhe guardado quando algo falha em segundo plano', () => {
  it('de um erro da aplicação, guarda a explicação para o utilizador', () => {
    expect(problemDetail(new ApiError(422, 'Sem email para enviar', 'Liga a tua conta em Definições.'))).toBe('Liga a tua conta em Definições.');
    expect(problemDetail(new ApiError(403, 'Sem permissão'))).toBe('Sem permissão');
  });

  it('de qualquer outro erro, guarda a mensagem real — não um "Erro inesperado." sem préstimo', () => {
    expect(problemDetail(new Error('getaddrinfo ENOTFOUND smtp-relay.brevo.com'))).toBe('getaddrinfo ENOTFOUND smtp-relay.brevo.com');
    expect(problemDetail('530 5.7.0 Authentication required')).toBe('530 5.7.0 Authentication required');
  });

  it('só fica "Erro inesperado." quando não há mesmo mensagem nenhuma', () => {
    expect(problemDetail(new Error('   '))).toBe('Erro inesperado.');
  });
});
