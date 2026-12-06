import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'A atualizar' };

/**
 * Mostrada pelo service worker quando o servidor responde 502/503/504 ou quando o
 * pedido não chega a lado nenhum. São duas causas e o browser não as distingue:
 * ou está a ser publicada uma versão nova, ou o computador ainda não tem rede
 * (é o que acontece ao ligar o computador: o Chrome volta a abrir os separadores
 * antes de o Wi-Fi ligar, e o `navigator.onLine` ainda diz que há ligação).
 * Por isso o texto fala das duas.
 *
 * Fica guardada no telemóvel/browser, por isso não pode depender dos ficheiros do
 * build (mudam a cada publicação): estilos e script estão aqui dentro. Volta sozinha
 * à página pedida assim que a plataforma responder.
 */
const retryScript = `
(function () {
  var timer = null;
  var busy = false;
  function later(ms) { clearTimeout(timer); timer = setTimeout(check, ms); }
  function check() {
    if (busy) return;
    busy = true;
    fetch('/api/version', { cache: 'no-store' })
      .then(function (r) { if (r.ok) { location.reload(); } else { busy = false; later(3000); } })
      .catch(function () { busy = false; later(3000); });
  }
  // Assim que a rede volta (ligar o computador, voltar o Wi-Fi) tenta logo,
  // em vez de esperar pela próxima tentativa.
  window.addEventListener('online', function () { later(200); });
  // E também ao voltar ao separador.
  document.addEventListener('visibilitychange', function () { if (!document.hidden) later(200); });
  later(2000);
})();
`;

export default function UpdatingPage() {
  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 16,
        padding: 24,
        textAlign: 'center',
        background: '#0d0d0d',
        color: '#f4f1ea',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      }}
    >
      <p style={{ fontWeight: 700, fontSize: 20, margin: 0 }}>
        <span style={{ color: '#ef5c32' }}>VN</span>Design <span style={{ color: '#a8a39a' }}>Leads</span>
      </p>
      <h1 style={{ fontSize: 24, margin: 0 }}>Sem ligação à plataforma</h1>
      <p style={{ maxWidth: 460, margin: 0, color: '#a8a39a', lineHeight: 1.5 }}>
        Isto acontece por uma de duas razões: a ligação à internet ainda está a arrancar (é o normal logo depois de ligar o
        computador) ou está a ser publicada uma versão nova.
      </p>
      <p style={{ maxWidth: 460, margin: 0, color: '#a8a39a', lineHeight: 1.5 }}>
        Esta página volta sozinha assim que a plataforma responder. Não precisas de fazer nada.
      </p>
      <button
        type="button"
        id="recarregar"
        style={{
          marginTop: 8,
          padding: '10px 18px',
          borderRadius: 10,
          border: 'none',
          background: '#ef5c32',
          color: '#0d0d0d',
          fontWeight: 600,
          cursor: 'pointer',
        }}
      >
        Tentar agora
      </button>
      <script
        dangerouslySetInnerHTML={{
          __html: `${retryScript}document.getElementById('recarregar').onclick=function(){location.reload()};`,
        }}
      />
    </main>
  );
}
