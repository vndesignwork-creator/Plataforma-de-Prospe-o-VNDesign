import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'A atualizar' };

/**
 * Mostrada pelo service worker quando o servidor responde 502/503/504 ou quando o
 * pedido não chega a lado nenhum. São duas causas e o browser não as distingue:
 * ou está a ser publicada uma versão nova, ou o computador não está a chegar à
 * plataforma (é o que acontece ao ligar o computador: o Chrome volta a abrir os
 * separadores antes de o Wi-Fi ligar, e o `navigator.onLine` ainda diz que há ligação).
 * Por isso o texto fala das duas e, ao fim de algumas tentativas, diz qual delas é.
 *
 * Fica guardada no telemóvel/browser, por isso não pode depender dos ficheiros do
 * build (mudam a cada publicação): estilos e script estão aqui dentro. Volta sozinha
 * à página pedida assim que a plataforma responder.
 *
 * Ao mudar esta página é preciso subir o nome da cache em `public/sw.js`
 * (`vnd-shell-v…`): senão o browser continua a mostrar a versão antiga, guardada.
 */
const retryScript = `
(function () {
  var timer = null;
  var busy = false;
  var fails = 0;
  function el(id) { return document.getElementById(id); }
  function later(ms) { clearTimeout(timer); timer = setTimeout(check, ms); }
  // O 'busy' tem de voltar sempre a false, mesmo depois de pedir o reload: se a
  // ida à página falhar e este ecrã continuar aqui, sem isto nunca mais se tentava.
  function done(ms) { busy = false; later(ms); }
  function diga(texto) {
    var box = el('detalhe');
    if (!box) return;
    box.textContent = fails >= 4 ? texto + ' (já tentámos ' + fails + ' vezes)' : '';
    var saida = el('desistir');
    if (saida) saida.style.display = fails >= 4 ? 'inline-block' : 'none';
  }
  function check() {
    if (busy) return;
    busy = true;
    fetch('/api/version', { cache: 'no-store' })
      .then(function (r) {
        if (r.ok) {
          // A plataforma responde: volta à página pedida. Se a ida falhar, tenta outra vez.
          fails = 0;
          diga('');
          location.reload();
          done(5000);
          return;
        }
        fails++;
        diga('A plataforma respondeu com o erro ' + r.status + ': deve estar a ser publicada uma versão nova.');
        done(3000);
      })
      .catch(function () {
        fails++;
        diga('Este computador não está a chegar à plataforma, mesmo com internet. Experimenta abrir leads.vndesign.pt no telemóvel: se lá abrir, o problema é a rede deste computador.');
        done(3000);
      });
  }
  // Assim que a rede volta (ligar o computador, voltar o Wi-Fi) tenta logo,
  // em vez de esperar pela próxima tentativa.
  window.addEventListener('online', function () { later(200); });
  // E também ao voltar ao separador.
  document.addEventListener('visibilitychange', function () { if (!document.hidden) later(200); });
  later(2000);
})();
`;

/**
 * Última saída: este ecrã é guardado pelo service worker e é ele que o mostra.
 * Se por alguma razão continuar a aparecer, desligá-lo faz o browser ir mesmo à
 * rede e mostrar o que se passa de verdade (volta a ligar-se sozinho a seguir).
 */
const giveUpScript = `
document.getElementById('recarregar').onclick = function () { location.reload(); };
document.getElementById('desistir').onclick = function () {
  var fim = navigator.serviceWorker
    ? navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); })
    : Promise.resolve();
  fim.catch(function () {}).then(function () { location.reload(); });
};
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
      {/* Ao fim de algumas tentativas diz qual das duas razões é (o script escreve aqui). */}
      <p id="detalhe" style={{ maxWidth: 460, margin: 0, color: '#e8b64c', fontSize: 14, lineHeight: 1.5 }} />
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
      <button
        type="button"
        id="desistir"
        style={{
          display: 'none',
          padding: '8px 14px',
          borderRadius: 10,
          border: '1px solid #3a3734',
          background: 'transparent',
          color: '#a8a39a',
          fontSize: 14,
          cursor: 'pointer',
        }}
      >
        Continua preso aqui? Ir mesmo à internet
      </button>
      <script dangerouslySetInnerHTML={{ __html: `${retryScript}${giveUpScript}` }} />
    </main>
  );
}
