/**
 * Manual do site (A4) para entregar ao cliente no fim do trabalho: o que foi
 * feito, onde entrar (sem palavras-passe), como mexer, o que não mexer, as
 * datas a lembrar e quem contactar. Mesma identidade das propostas.
 */
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from '@react-pdf/renderer';
import { SITE_MANUAL_CAREFUL, SITE_MANUAL_HOWTO, formatDate, siteManualIntro } from '@vndesign/core';
import { ACCENT, INK, LINE, MUTED, SOFT, registerFonts } from '../proposals/pdf';

const s = StyleSheet.create({
  page: { fontFamily: 'Jakarta', fontSize: 9.5, color: INK, paddingBottom: 50 },
  header: { backgroundColor: '#0d0d0d', color: '#f5f2ed', paddingHorizontal: 36, paddingTop: 24, paddingBottom: 20 },
  logo: { fontFamily: 'Syne', fontWeight: 800, fontSize: 16 },
  accent: { color: ACCENT },
  title: { fontFamily: 'Syne', fontWeight: 800, fontSize: 17, marginTop: 12 },
  meta: { fontSize: 8.5, color: '#a9a59c', marginTop: 3 },
  body: { paddingHorizontal: 36, paddingTop: 18 },
  lead: { fontSize: 10.5, lineHeight: 1.5 },
  h2: { fontFamily: 'Syne', fontWeight: 700, fontSize: 11, marginTop: 20, marginBottom: 6 },
  item: { flexDirection: 'row', marginBottom: 4 },
  bullet: { width: 12, color: ACCENT },
  itemText: { flex: 1, lineHeight: 1.45 },
  box: { backgroundColor: SOFT, borderRadius: 5, padding: 10, marginTop: 6 },
  head: { flexDirection: 'row', borderBottomWidth: 0.8, borderBottomColor: INK, paddingBottom: 3, fontWeight: 700, fontSize: 8 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: LINE, paddingVertical: 4 },
  colName: { width: 150, paddingRight: 8 },
  col: { flex: 1, paddingRight: 8 },
  colDate: { width: 80, textAlign: 'right' },
  muted: { color: MUTED },
  note: { fontSize: 8.5, color: MUTED, marginTop: 6, lineHeight: 1.4 },
  footer: {
    position: 'absolute',
    bottom: 20,
    left: 36,
    right: 36,
    flexDirection: 'row',
    justifyContent: 'space-between',
    fontSize: 7.5,
    color: MUTED,
    borderTopWidth: 0.5,
    borderTopColor: LINE,
    paddingTop: 5,
  },
});

export interface SiteManualInput {
  brand: string;
  client: string;
  /** Nome do projeto, quando tem ("Loja online"). */
  project: string | null;
  host: string | null;
  /** Serviços entregues, por extenso. */
  services: string[];
  revisions_included: number;
  /** Onde entrar: sem palavras-passe, só endereço e utilizador. */
  accesses: { label: string; url: string | null; username: string | null }[];
  /** Datas a lembrar: renovações do domínio, alojamento, avenças. */
  renewals: { name: string; next_on: string | null }[];
  /** O gestor de conteúdos, quando se sabe (muda o "como mexer"). */
  cms: string | null;
  /** Notas à medida deste projeto. */
  notes: string | null;
  contact: { name: string | null; email: string | null; phone: string | null; website: string | null };
  generatedOn: string;
}

function Bullets({ items }: { items: string[] }) {
  return (
    <View>
      {items.map((t, i) => (
        <View key={i} style={s.item} wrap={false}>
          <Text style={s.bullet}>•</Text>
          <Text style={s.itemText}>{t}</Text>
        </View>
      ))}
    </View>
  );
}

export async function siteManualPdf(input: SiteManualInput): Promise<Buffer> {
  await registerFonts();
  const howto = (input.cms ?? '').toLowerCase().includes('wordpress') ? SITE_MANUAL_HOWTO.wordpress : SITE_MANUAL_HOWTO.outro;
  const contacto = [input.contact.name, input.contact.email, input.contact.phone, input.contact.website].filter(Boolean).join(' · ');

  return renderToBuffer(
    <Document title={`Manual do site — ${input.client}`} author={input.brand}>
      <Page size="A4" style={s.page}>
        <View style={s.header} fixed>
          <Text style={s.logo}>
            <Text style={s.accent}>VN</Text>Design
          </Text>
          <Text style={s.title}>Manual do site</Text>
          <Text style={s.meta}>
            {[input.client, input.project, input.host].filter(Boolean).join(' · ')} — {formatDate(input.generatedOn)}
          </Text>
        </View>

        <View style={s.body}>
          <Text style={s.lead}>{siteManualIntro(input.client, input.host)}</Text>

          {input.services.length || input.revisions_included ? (
            <>
              <Text style={s.h2}>O que foi feito</Text>
              <Bullets
                items={[
                  ...input.services,
                  input.revisions_included ? `${input.revisions_included} ronda(s) de revisão incluídas no preço.` : '',
                ].filter(Boolean)}
              />
            </>
          ) : null}

          <Text style={s.h2}>Onde entrar</Text>
          {input.accesses.length ? (
            <>
              <View style={s.head}>
                <Text style={s.colName}>O quê</Text>
                <Text style={s.col}>Endereço</Text>
                <Text style={s.col}>Utilizador</Text>
              </View>
              {input.accesses.map((a, i) => (
                <View key={i} style={s.row} wrap={false}>
                  <Text style={s.colName}>{a.label}</Text>
                  <Text style={s.col}>{a.url ?? '—'}</Text>
                  <Text style={s.col}>{a.username ?? '—'}</Text>
                </View>
              ))}
              <Text style={s.note}>
                As palavras-passe não vão neste documento: são entregues à parte. Guarde-as num sítio seguro (um gestor de palavras-passe) e
                não as envie por email nem por mensagem.
              </Text>
            </>
          ) : (
            <Text style={s.muted}>Os acessos são entregues à parte.</Text>
          )}

          <Text style={s.h2}>O que pode mudar sozinho</Text>
          <Bullets items={howto} />

          <Text style={s.h2}>O que é melhor não mexer</Text>
          <Bullets items={SITE_MANUAL_CAREFUL} />

          {input.notes ? (
            <>
              <Text style={s.h2}>Notas deste site</Text>
              <View style={s.box}>
                <Text style={{ lineHeight: 1.45 }}>{input.notes}</Text>
              </View>
            </>
          ) : null}

          {input.renewals.length ? (
            <>
              <Text style={s.h2}>Datas a lembrar</Text>
              <View style={s.head}>
                <Text style={s.col}>O quê</Text>
                <Text style={s.colDate}>Quando</Text>
              </View>
              {input.renewals.map((r, i) => (
                <View key={i} style={s.row} wrap={false}>
                  <Text style={s.col}>{r.name}</Text>
                  <Text style={s.colDate}>{r.next_on ? formatDate(r.next_on) : '—'}</Text>
                </View>
              ))}
              <Text style={s.note}>Se o domínio ou o alojamento não forem pagos a tempo, o site deixa de abrir e o email deixa de funcionar.</Text>
            </>
          ) : null}

          <Text style={s.h2}>Quem contactar</Text>
          <Text>{contacto || input.brand}</Text>
        </View>

        <View style={s.footer} fixed>
          <Text>
            {input.brand} — Manual do site de {input.client}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber}/${totalPages}`} />
        </View>
      </Page>
    </Document>,
  );
}
