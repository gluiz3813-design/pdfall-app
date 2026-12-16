/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useEffect } from 'react';
import { preflightAsync } from '../utils/docOps.js';
import { flattenPDF } from '../utils/flattenPDF.js';
import { convertVectorColorsToCMYK, cmykReportSummary } from '../utils/vectorCMYK.js';
import { convertTextToCurves, curvesReportSummary } from '../utils/fontsToCurves.js';
import { downloadPDF } from '../imposition/pdfOutput.js';

const DPI_OPTS = [
  [150, '150 DPI — rascunho / arquivo leve'],
  [300, '300 DPI — impressão padrão (recomendado)'],
  [600, '600 DPI — alta resolução / arte fina'],
];

export default function DownloadModal({ bytes, fileName, onClose, onStartJob }) {
  const [preflight, setPreflight] = useState(null);
  const [pdfjsDoc,  setPdfjsDoc]  = useState(null);
  const [gsCMYK,    setGsCMYK]    = useState(false);
  const [gsCurves,  setGsCurves]  = useState(false);
  const [doFlat,    setDoFlat]    = useState(false);
  const [flatDPI,   setFlatDPI]   = useState(300);
  const [flatColor, setFlatColor] = useState('cmyk');
  const [status,    setStatus]    = useState(null);
  const [flatPct,   setFlatPct]   = useState(0);
  const [error,     setError]     = useState(null);
  // Nome do arquivo editável (sem a extensão .pdf, que é reanexada ao baixar).
  const [name,      setName]      = useState((fileName ?? 'documento').replace(/\.pdf$/i, ''));

  useEffect(() => {
    if (!bytes) return;
    preflightAsync(bytes).then(setPreflight).catch(() => {});
  }, [bytes]);

  useEffect(() => {
    if (onStartJob || !doFlat || pdfjsDoc || !bytes || !window.pdfjsLib) return;
    window.pdfjsLib
      .getDocument({ data: bytes.slice(0) }).promise
      .then(setPdfjsDoc)
      .catch(() => { setError('Não foi possível preparar o PDF para rasterizar.'); setDoFlat(false); });
  }, [doFlat, bytes, pdfjsDoc]);

  // "Achatar" precisa do leitor de PDF (pdf.js via CDN). Se ainda não carregou,
  // avisa em vez de marcar a opção (e travar o botão em "Carregando…").
  const toggleFlat = (checked) => {
    if (checked && !window.pdfjsLib) {
      setError('O leitor de PDF ainda está carregando. Aguarde alguns segundos e tente de novo.');
      return;
    }
    setError(null);
    setDoFlat(checked);
  };

  const isWorking   = status !== null;
  const useVec      = (gsCMYK || gsCurves) && !doFlat;
  const flatBusy    = doFlat && !pdfjsDoc && !onStartJob;
  const canDownload = !!bytes && !isWorking && !flatBusy;

  const handleDownload = async () => {
    if (!canDownload) return;
    setError(null);
    // Nome escolhido pelo usuário, higienizado (sem caracteres inválidos de arquivo).
    const base = (name.trim() || 'documento').replace(/[\\/:*?"<>|]/g, '-').replace(/\.pdf$/i, '');
    let suffix = '';
    if      (doFlat)             suffix = ` — ${flatColor.toUpperCase()} ${flatDPI}dpi`;
    else if (gsCMYK && gsCurves) suffix = ' — CMYK+Curvas';
    else if (gsCMYK)             suffix = ' — CMYK';
    else if (gsCurves)           suffix = ' — Curvas';

    // Em segundo plano: a janela fecha na hora e o trabalho pesado (CMYK,
    // curvas, achatar) segue fora da tela; o arquivo é salvo sozinho no fim.
    if (onStartJob && (doFlat || useVec)) {
      onStartJob({ bytes, fileName: `${base}${suffix}.pdf`, flat: doFlat, flatDPI, flatColor, cmyk: gsCMYK, curves: gsCurves });
      onClose();
      return;
    }
    try {
      let result = bytes;

      if (doFlat) {
        setStatus('Rasterizando…');
        setFlatPct(0);
        result = await flattenPDF(bytes, pdfjsDoc, {
          dpi:        flatDPI,
          colorMode:  flatColor,
          onProgress: (pct, msg) => { setStatus(msg); setFlatPct(pct); },
        });
      } else {
        // Motores próprios PDFall (sem Ghostscript). Quando ambas: curvas → CMYK.
        let curvesGlyphs = null;
        if (gsCurves) {
          const { bytes: conv, report } = await convertTextToCurves(result, setStatus);
          result = conv;
          curvesGlyphs = report.glyphsConverted;
          console.log('[PDFall Curvas]', curvesReportSummary(report));
          if (report?.fontsUnsupported?.length) {
            console.warn('[PDFall Curvas] Parte do texto foi preservada (fonte não embutida/não suportada) — use Achatar se precisar vetorizar tudo.');
          }
        }
        if (gsCMYK) {
          const { bytes: conv, report } = await convertVectorColorsToCMYK(result, setStatus);
          result = conv;
          console.log('[PDFall CMYK]', cmykReportSummary(report));
        }
        // Curvas não vetorizou NENHUM glifo (fonte não suportada nesta versão) e
        // não há CMYK a aplicar: o texto foi PRESERVADO — avisa em vez de baixar
        // um arquivo idêntico. (O motor nunca apaga o texto.)
        if (gsCurves && !gsCMYK && curvesGlyphs === 0) {
          setError('As fontes deste arquivo não são suportadas pela conversão em curvas nesta versão — o texto foi preservado intacto (nada foi apagado). Para vetorizar tudo, use "Achatar / Rasterizar".');
          setStatus(null);
          return;
        }
      }

      downloadPDF(result, `${base}${suffix}.pdf`);
      onClose();
    } catch (e) {
      console.error('[PDFall DownloadModal]', e);
      setError('Erro ao processar: ' + (e?.message ?? String(e)));
      setStatus(null);
    }
  };

  return (
    <div className="overlay open" onClick={e => { if (e.target === e.currentTarget && !isWorking) onClose(); }}>
      <div className="modal" style={{ width: 'min(440px, 100%)', padding: '24px 28px' }}>
        <div className="corner" />

        {/* ── Cabeçalho ─────────────────────────────────────────────── */}
        <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Baixar PDF</h3>

        {/* ── Nome do arquivo (editável) ─────────────────────────────── */}
        <label style={{ display: 'block', marginBottom: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)', display: 'block', marginBottom: 4 }}>
            Nome do arquivo
          </span>
          <div className="dl-name-row">
            <input
              type="text"
              className="dl-name-input"
              value={name}
              onChange={e => setName(e.target.value)}
              disabled={isWorking}
              placeholder="documento"
              spellCheck={false}
            />
            <span className="dl-name-ext">.pdf</span>
          </div>
        </label>

        {/* ── Progresso — logo abaixo do nome, visível durante qualquer processamento ── */}
        <div className={`dl-progress-header${isWorking ? ' active' : ''}`}>
          <div className="dl-progress-track">
            {doFlat
              ? <div className="dl-progress-fill" style={{ width: `${flatPct}%` }} />
              : <div className="dl-indeterminate" />
            }
          </div>
          <span className="dl-progress-label">{status}</span>
        </div>

        {/* ── Preflight ──────────────────────────────────────────────── */}
        {preflight && !isWorking && (
          <div style={{
            padding: '8px 11px', background: 'var(--surface2, var(--panel-2))',
            borderRadius: 6, fontSize: 11.5, marginTop: 14, marginBottom: 14,
            display: 'flex', flexDirection: 'column', gap: 4,
          }}>
            {preflight.colorLabel && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                <span style={{ color: 'var(--muted)', minWidth: 46 }}>Cor</span>
                <span style={{ color: preflight.colorWarn ? 'var(--warn, #e8a13c)' : 'var(--fg)' }}>
                  {preflight.colorLabel}
                  {preflight.colorWarn && ' — recomendado converter para CMYK'}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
              <span style={{ color: 'var(--muted)', minWidth: 46 }}>Fontes</span>
              <span style={{ color: preflight.fontWarn ? 'var(--warn, #e8a13c)' : 'var(--fg)' }}>
                {preflight.fontLabel}
                {preflight.fontWarn && ' — não embutidas; recomendável embuti-las na origem'}
              </span>
            </div>
          </div>
        )}

        {/* ── Opções (dimmeadas durante processamento) ───────────────── */}
        <div style={{ opacity: isWorking ? 0.35 : 1, transition: 'opacity .2s', pointerEvents: isWorking ? 'none' : 'auto' }}>
          {!preflight && <div style={{ height: 14 }} />}
          <div className="panel-divider" style={{ marginBottom: 14 }} />

          {/* Conversão vetorial */}
          <div style={{ marginBottom: 14 }}>
            <div className="panel-section-title" style={{ marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8 }}>
              Conversão vetorial
              <span style={{
                fontSize: 10, padding: '1px 5px', borderRadius: 3,
                background: 'rgba(229,50,45,.15)', color: 'var(--accent)', fontWeight: 600,
              }}>beta</span>
            </div>
            <label className="lock-row" style={{ cursor: 'pointer', marginBottom: 7 }}>
              <input type="checkbox" checked={gsCMYK} onChange={e => setGsCMYK(e.target.checked)} />
              <span style={{ fontSize: 12 }}>Converter cores para CMYK (vetorial)</span>
            </label>
            {gsCMYK && !doFlat && (preflight?.rgbImages ?? 0) > 0 && (
              <p style={{
                fontSize: 11, lineHeight: 1.5, margin: '0 0 7px 22px', padding: '8px 10px',
                borderRadius: 6, background: 'rgba(229,50,45,.12)', color: 'var(--accent)', fontWeight: 500,
              }}>
                ⚠ Este arquivo tem <strong>{preflight.rgbImages} imagem(ns) RGB</strong>. A conversão vetorial
                <strong> não converte imagens</strong> — elas ficarão em RGB. Para o arquivo sair
                <strong> 100% CMYK</strong>, marque <strong>“Achatar / Rasterizar”</strong> abaixo (com cor CMYK).
              </p>
            )}
            <label className="lock-row" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={gsCurves} onChange={e => setGsCurves(e.target.checked)} />
              <span style={{ fontSize: 12 }}>Converter fontes para curvas (vetorial)</span>
            </label>
            {useVec && (
              <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 7, lineHeight: 1.55 }}>
                Processado 100% no seu navegador (sem enviar nada).
                {gsCMYK && ' Cores: vetores, textos e cinzas viram CMYK; imagens raster e gradientes são preservados (use Achatar para convertê-los).'}
                {gsCurves && ' Curvas: fontes embutidas (TrueType/OpenType) viram vetores; fontes não embutidas ou Type1 legado são preservadas e reportadas no console.'}
              </p>
            )}
          </div>

          <div className="panel-divider" style={{ marginBottom: 14 }} />

          {/* Achatar */}
          <div style={{ marginBottom: 18 }}>
            <label className="lock-row" style={{ cursor: 'pointer', marginBottom: 8 }}>
              <input type="checkbox" checked={doFlat} onChange={e => toggleFlat(e.target.checked)} />
              <span style={{ fontSize: 12, fontWeight: 500 }}>Achatar / Rasterizar</span>
            </label>
            {doFlat && (
              <div style={{ marginLeft: 22, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 5 }}>Resolução</div>
                  {DPI_OPTS.map(([dpi, label]) => (
                    <label key={dpi} className="lock-row" style={{ cursor: 'pointer', marginBottom: 4 }}>
                      <input type="radio" name="dl-dpi" checked={flatDPI === dpi} onChange={() => setFlatDPI(dpi)} />
                      <span style={{ fontSize: 11.5 }}>{label}</span>
                    </label>
                  ))}
                </div>
                <div>
                  <div style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 5 }}>Cor de saída</div>
                  {[['cmyk', 'CMYK — para impressão offset'], ['rgb', 'RGB — fluxo digital / PDF/X-4']].map(([v, l]) => (
                    <label key={v} className="lock-row" style={{ cursor: 'pointer', marginBottom: 4 }}>
                      <input type="radio" name="dl-color" checked={flatColor === v} onChange={() => setFlatColor(v)} />
                      <span style={{ fontSize: 11.5 }}>{l}</span>
                    </label>
                  ))}
                </div>
                {(gsCMYK || gsCurves) && (
                  <p style={{ fontSize: 10.5, color: 'var(--warn, #e8a13c)', marginTop: 0 }}>
                    O achatar tem prioridade — as opções vetoriais acima serão ignoradas.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {error && (
          <p style={{ fontSize: 11.5, color: 'var(--warn, #e8a13c)', marginBottom: 10 }}>⚠ {error}</p>
        )}

        <div className="modal-actions" style={{ marginTop: 4 }}>
          <button className="btn" onClick={onClose} disabled={isWorking}>Cancelar</button>
          <button className="btn-primary" onClick={handleDownload} disabled={!canDownload}>
            {flatBusy ? 'Carregando…' : isWorking ? 'Processando…' : 'Baixar'}
          </button>
        </div>
      </div>
    </div>
  );
}
