/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
// Página do link público /f/<id>: abre SÓ o visualizador "Folhear", sem o
// resto do app. O PDF é lido por trechos (Range) — quem abre não baixa o
// arquivo inteiro para começar a folhear, nem guarda tudo na memória.
import { useEffect, useState } from 'react';
import FlipbookViewer from './FlipbookViewer.jsx';
import { loadShare } from '../lib/flipShare.js';
import { rangeReader } from '../lib/flipLink.js';
import { unpackReaderPages } from '../lib/bookletReading.js';
import { ensurePdfJs } from '../lib/pdfLibs.js';

const friendlyNet = err => (/fetch|network/i.test(String(err?.message)) ? 'Sem conexão com a internet. Tente de novo.' : 'Não deu para carregar o documento. Tente de novo.');

function Message({ title, text, busy }) {
  return (
    <div className="fb-public-msg" role={busy ? 'status' : 'alert'}>
      <div>
        <span className="fb-logo" translate="no">PDF<span>all</span></span>
        {busy && <span className="fb-spin" aria-hidden="true" />}
        <h1>{title}</h1>
        {text && <p>{text}</p>}
        {!busy && <a className="fb-cta" href="/">Abrir o PDFall</a>}
      </div>
    </div>
  );
}

export default function SharedFlipbook({ id }) {
  const [st, setSt] = useState({ step: 'loading' });

  useEffect(() => {
    let off = false, task = null;
    (async () => {
      try {
        const [info] = await Promise.all([loadShare(id), ensurePdfJs()]);
        if (off) return;
        if (!info) { setSt({ step: 'gone' }); return; }
        document.title = `${info.name} · Folhear no PDFall`;
        const lib = window.pdfjsLib;
        const opts = { rangeChunkSize: 262144, disableAutoFetch: true };
        if (info.files.length === 1) {
          task = lib.getDocument({ url: info.files[0].url, ...opts });
        } else {
          // PDF grande guardado em pedaços: o pdf.js pede trechos de bytes do
          // arquivo "inteiro" e aqui cada trecho vem do(s) pedaço(s) certo(s).
          const length = info.files.reduce((a, f) => a + f.size, 0);
          const read = rangeReader(info.files);
          const transport = new lib.PDFDataRangeTransport(length, await read(0, Math.min(length, 65536)));
          transport.requestDataRange = (begin, end) => {
            read(begin, end).then(chunk => transport.onDataRange(begin, chunk))
              .catch(err => { if (!off) setSt({ step: 'error', error: friendlyNet(err) }); });
          };
          task = lib.getDocument({ range: transport, ...opts });
        }
        const doc = await task.promise;
        if (off) return;
        setSt({ step: 'ready', info, doc });
      } catch (err) {
        if (!off) setSt({ step: 'error', error: err?.message });
      }
    })();
    return () => { off = true; task?.destroy?.(); };
  }, [id]);

  if (st.step === 'loading') return <Message busy title="Abrindo o documento…" />;
  if (st.step === 'gone') return <Message title="Este link expirou ou não existe" text="Os links do Folhear valem 7 dias. Peça um link novo para quem te enviou." />;
  if (st.step === 'error') return <Message title="Não deu para abrir este documento" text={st.error || 'Verifique sua internet e tente de novo.'} />;

  const { info, doc } = st;
  const order = Array.isArray(info.view?.order) ? info.view.order : null;
  // compartilhado no modo livreto: abre já na ordem de leitura
  const bookletPages = unpackReaderPages(info.view?.booklet);
  return (
    <FlipbookViewer
      pdfjsDoc={doc}
      pageOrder={order}
      pageRotations={info.view?.rotations ?? {}}
      total={order?.length || doc.numPages}
      startPage={1}
      fileName={info.name}
      booklet={bookletPages ? { pages: bookletPages, auto: true } : null}
    />
  );
}
