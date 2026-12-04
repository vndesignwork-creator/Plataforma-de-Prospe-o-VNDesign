import { describe, expect, it, vi } from 'vitest';
import { cronStep } from './cron-step';

describe('cronStep', () => {
  it('devolve o resultado quando corre bem', async () => {
    await expect(cronStep('teste', async () => ({ enviados: 3 }))).resolves.toEqual({ enviados: 3 });
  });

  it('um passo que rebenta não deita abaixo os outros', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const resultados = await Promise.all([
      cronStep('falha', async () => {
        throw new Error('SMTP em baixo');
      }),
      cronStep('segue', async () => 'feito'),
    ]);
    expect(resultados).toEqual([{ error: 'SMTP em baixo' }, 'feito']);
    erro.mockRestore();
  });

  it('também apanha um erro atirado antes do await', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(
      cronStep('síncrono', () => {
        throw new Error('rebentou logo');
      }),
    ).resolves.toEqual({ error: 'rebentou logo' });
    erro.mockRestore();
  });
});
