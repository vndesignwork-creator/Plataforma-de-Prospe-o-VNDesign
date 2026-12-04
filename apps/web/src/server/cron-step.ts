/**
 * Um passo das tarefas automáticas. Se rebentar, fica registado no log e
 * devolve `{ error }` em vez de parar os outros passos.
 *
 * Sem isto, um erro num só passo (o email a falhar, uma caixa de entrada em
 * baixo) deixava por correr tudo o que estava junto dele e, pior, impedia o
 * "sinal de vida" do cron de ser gravado — o que levava a plataforma a dizer
 * que as tarefas automáticas tinham parado quando só uma tinha falhado.
 */
export async function cronStep<T>(name: string, run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.error(`[cron] ${name}:`, error);
    return { error };
  }
}
