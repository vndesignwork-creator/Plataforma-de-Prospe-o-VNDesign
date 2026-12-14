import { describe, expect, it } from 'vitest';
import { BUSINESS_STATUSES, BUSINESS_STATUS_META, businessSearchName, businessStatusFromGoogle, isWorthContacting } from '../src/business-status';

describe('estado do negócio no Google Maps', () => {
  it('traduz os valores que o Google devolve', () => {
    expect(businessStatusFromGoogle('OPERATIONAL')).toBe('aberto');
    expect(businessStatusFromGoogle('CLOSED_TEMPORARILY')).toBe('fechado_temporariamente');
    expect(businessStatusFromGoogle('CLOSED_PERMANENTLY')).toBe('fechado');
  });

  it('sem estado devolve null — não se inventa "aberto"', () => {
    expect(businessStatusFromGoogle(undefined)).toBeNull();
    expect(businessStatusFromGoogle(null)).toBeNull();
    expect(businessStatusFromGoogle('')).toBeNull();
    // Um valor novo do Google também não vira "aberto" por engano.
    expect(businessStatusFromGoogle('SOMETHING_NEW')).toBeNull();
  });

  it('só o encerrado permanentemente é um não', () => {
    expect(isWorthContacting('fechado')).toBe(false);
    expect(isWorthContacting('aberto')).toBe(true);
    expect(isWorthContacting('fechado_temporariamente')).toBe(true);
    expect(isWorthContacting('nao_encontrado')).toBe(true);
    // Por verificar não impede ninguém de contactar.
    expect(isWorthContacting(null)).toBe(true);
  });

  it('todos os estados têm texto para mostrar', () => {
    for (const status of BUSINESS_STATUSES) {
      expect(BUSINESS_STATUS_META[status].label.length).toBeGreaterThan(0);
      expect(BUSINESS_STATUS_META[status].hint.length).toBeGreaterThan(0);
    }
  });
});

describe('businessSearchName', () => {
  it('tira o que vem depois do travessão e a forma jurídica', () => {
    expect(businessSearchName('ELECTRO COLINA DO SOL - COMÉRCIO E ASSISTÊNCIA A ELECTRODOMÉSTICOS, LDA')).toBe(
      'ELECTRO COLINA DO SOL',
    );
  });

  it('tira várias formas jurídicas seguidas', () => {
    expect(businessSearchName('KUBRATECH, UNIPESSOAL, LDA')).toBe('KUBRATECH');
    expect(businessSearchName('Mobility 24, S.A.')).toBe('Mobility 24');
  });

  it('mantém acentos e maiúsculas (a Google procura melhor com o nome real)', () => {
    expect(businessSearchName('Padaria São João, Lda')).toBe('Padaria São João');
  });

  it('não corta um travessão que faz parte do nome curto', () => {
    expect(businessSearchName('A - Z Serviços')).toBe('A - Z Serviços');
  });

  it('não devolve vazio quando o nome é só a forma jurídica', () => {
    expect(businessSearchName('Lda')).toBe('Lda');
    expect(businessSearchName('   ')).toBe('');
  });

  it('deixa em paz um nome que já é comercial', () => {
    expect(businessSearchName('Electro Colina')).toBe('Electro Colina');
  });
});
