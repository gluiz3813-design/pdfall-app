/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { analyzePDF } from '../analyzer/index.js';
import { genAsync } from './genAsync.js';
import { sangriaFromBoxes } from './geometry.js';
import { prepareArtWithBleed } from '../imposition/autoBleed.js';
import { detectContentBoxes } from './detectContent.js';
import { calcBookletSpreads, calcBookletSignatures, calcBookletAutoSheet, artSizeMm, calcImpositionPlan, calcStepRepeatPlan, visualOrientation } from '../imposition/layout.js';

export const STEP_TOOLS = [
  { id: 'nup',        label: 'Redimensionar' },
  { id: 'autoBleed',  label: 'Sangria automática' },
  { id: 'booklet',    label: 'Booklet' },
  { id: 'steprepeat', label: 'Repetir na folha' },
  { id: 'imposicao',  label: 'Montar folha de impressão' },
  { id: 'corte',      label: 'Corte e empilha' },
];

export const IMPOSITION_SHEETS = [
  { id: 'a4',    name: 'A4',    w: 210, h: 297 },
  { id: 'a3',    name: 'A3',    w: 297, h: 420 },
  { id: 'sra3',  name: 'SRA3',  w: 320, h: 450 },
  { id: '33x48', name: '33×48', w: 330, h: 480 },
  { id: '47x66', name: '47×66', w: 470, h: 660 },
  { id: '66x96', name: '66×96', w: 660, h: 960 },
];

export const NUP_SIZE_PRESETS = [
  { id: 'a3',     name: 'A3',    w: 297, h: 420 },
  { id: 'a4',     name: 'A4',    w: 210, h: 297 },
  { id: 'a5',     name: 'A5',    w: 148, h: 210 },
  { id: 'a6',     name: 'A6',    w: 105, h: 148 },
  { id: 'sra3',   name: 'SRA3',  w: 320, h: 450 },
  { id: '33x48',  name: '33×48', w: 330, h: 480 },
  { id: '47x66',  name: '47×66', w: 470, h: 660 },
];

async function reBuildState(bytes) {
  const result = await analyzePDF(bytes, () => {});
  const sangria = sangriaFromBoxes(result.boxes ?? {
    trim: { top: 0, bot: 0, left: 0, right: 0 },
    bleed: { top: 0, bot: 0, left: 0, right: 0 },
  });
  const pageOrder = Array.from({ length: result.pages ?? 1 }, (_, i) => i + 1);
  return { ...result, sangria, showAllBoxes: true, curPage: 1, cropPages: [], pageRotations: {}, pageOrder };
}

/**
 * Resolve a orientação do passo nup.
 * Compat: automações antigas usam cfg.landscape (boolean). Novas usam
 * cfg.orientation ('auto'|'portrait'|'landscape'). 'auto' é o padrão.
 * @returns {'auto'|'portrait'|'landscape'}
 */
function resolveOrientation(cfg) {
  if (cfg.orientation === 'auto' || cfg.orientation === 'portrait' || cfg.orientation === 'landscape') {
    return cfg.orientation;
  }
  if (cfg.landscape === true)  return 'landscape';   // automação fixa antiga
  if (cfg.landscape === false) return 'portrait';    // automação fixa antiga
  return 'auto';                                      // novo padrão
}

function resolveNUpDimensions(cfg, landscape) {
  const targetId = cfg.targetId ?? 'a4';
  const preset = NUP_SIZE_PRESETS.find(p => p.id === targetId);
  const baseW = targetId === 'custom' ? (parseFloat(cfg.customW) || 210) : (preset?.w ?? 210);
  const baseH = targetId === 'custom' ? (parseFloat(cfg.customH) || 297) : (preset?.h ?? 297);
  return {
    targetW: landscape ? Math.max(baseW, baseH) : Math.min(baseW, baseH),
    targetH: landscape ? Math.min(baseW, baseH) : Math.max(baseW, baseH),
  };
}

export async function runAutomation(steps, srcBytes, wsState, onProgress) {
  let bytes = srcBytes;
  let state = { ...wsState };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const label = STEP_TOOLS.find(t => t.id === step.tool)?.label ?? step.tool;
    onProgress?.(`Passo ${i + 1} de ${steps.length}: ${label}…`);

    if (step.tool === 'nup') {
      const cfg = step.config ?? {};
      let targetW, targetH;
      let autoOrient = false;
      if ((cfg.targetId ?? 'a4') === 'source') {
        const art = artSizeMm(state);
        targetW = art.artW;
        targetH = art.artH;
      } else {
        // Orientação: 'auto' segue a orientação VISUAL do arquivo (dims + /Rotate),
        // então uma única automação atende artes retrato e paisagem. Com autoOrient
        // a decisão é feita PÁGINA A PÁGINA lá dentro (lote de fotos mistas).
        const orient = resolveOrientation(cfg);
        autoOrient = orient === 'auto';
        let landscape;
        if (autoOrient) {
          const art = artSizeMm(state);
          landscape = visualOrientation(art.artW, art.artH, state.rotation ?? 0) === 'landscape';
        } else {
          landscape = orient === 'landscape';
        }
        ({ targetW, targetH } = resolveNUpDimensions(cfg, landscape));
      }
      const scaleMode = cfg.scaleMode ?? 'letterbox';
      const wantBleed  = !!cfg.addBleedEnabled;
      const addBleedMM = wantBleed ? (parseFloat(cfg.addBleedMM) || 3) : 0;
      // Sangria REAL (conteúdo estendido nas bordas) via prepareArtWithBleed —
      // precisa do pdf.js. Se indisponível, cai no preenchimento simples
      // (outputBleedMM) para não travar a automação.
      const canRealBleed = wantBleed && addBleedMM > 0 && !!window.pdfjsLib;

      // "Proporcional sem borda" (e 'cover' legado): detecta o conteúdo, remove a
      // margem branca e PREENCHE (cover) — nunca sobra borda branca, sem distorcer.
      const cutWhite = scaleMode === 'trimwhite' || scaleMode === 'cover';
      let contentBoxes = null;
      if (cutWhite && window.pdfjsLib) {
        try {
          const doc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
          contentBoxes = await detectContentBoxes(doc);
        } catch (e) { console.warn('[PDFall Automação] detectar conteúdo:', e?.message ?? e); }
      }

      bytes = await genAsync('generateResizedPDF', bytes, state, targetW, targetH, cutWhite ? 'letterbox' : scaleMode, {
        borderColor: cfg.borderColor ?? '#ffffff',
        preserveBleed: cfg.preserveBleed ?? true,
        outputBleedMM: canRealBleed ? 0 : (wantBleed ? addBleedMM : 0),
        autoOrient,
        contentBoxes,
        noBorder: cutWhite,
        fillTolMM: 2,   // regra Dayall: sobra branca de até 2 mm/lado é preenchida esticando
      });
      state = await reBuildState(bytes);

      if (canRealBleed) {
        try {
          const pdfjsDoc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise;
          const prep = await prepareArtWithBleed(bytes, pdfjsDoc, addBleedMM, state);
          bytes = prep.bytes;
          state = await reBuildState(bytes);
        } catch (e) {
          console.warn('[PDFall Automação] nup sangria real falhou, mantendo preenchimento:', e?.message ?? e);
        }
      }

      if (cfg.cropMarks) { bytes = await genAsync('addCropMarks', bytes); state = await reBuildState(bytes); }
    }

    else if (step.tool === 'autoBleed') {
      const bleedMM = parseFloat(step.config?.bleedMM ?? 3) || 3;
      let pdfjsDoc = null;
      if (window.pdfjsLib) {
        try { pdfjsDoc = await window.pdfjsLib.getDocument({ data: bytes.slice(0) }).promise; }
        catch (e) { console.warn('[PDFall Automação] autoBleed: falha ao carregar pdfjsDoc:', e?.message ?? e); }
      }
      if (pdfjsDoc) {
        const prep = await prepareArtWithBleed(bytes, pdfjsDoc, bleedMM, state);
        bytes = prep.bytes;
        state = await reBuildState(bytes);
      } else {
        console.warn('[PDFall Automação] autoBleed: window.pdfjsLib não disponível, passo ignorado.');
      }
    }

    else if (step.tool === 'booklet') {
      const cfg = step.config ?? {};
      const pages = state.pages ?? 0;
      const { artW, artH } = artSizeMm(state);
      const margin = parseFloat(cfg.margin ?? 15) || 15;
      const booklet = cfg.binding === 'perfect'
        ? calcBookletSignatures(pages, parseInt(cfg.sigPages ?? 16, 10) || 16, cfg.sigFill ?? 'full')
        : calcBookletSpreads(pages);
      const { sheetW, sheetH } = calcBookletAutoSheet([{ w: artW, h: artH }], margin);
      bytes = await genAsync('generateBookletPDF', bytes, state, booklet, {
        sheetW, sheetH, margin,
        creep: parseFloat(cfg.creep ?? 0) || 0,
        cropMarks: cfg.cropMarks ?? true,
      });
      state = await reBuildState(bytes);
    }

    else if (step.tool === 'steprepeat') {
      const cfg = step.config ?? {};
      const sheetId = cfg.sheetId ?? 'sra3';
      const sheet = sheetId === 'custom'
        ? { w: parseFloat(cfg.customW) || 320, h: parseFloat(cfg.customH) || 450 }
        : (IMPOSITION_SHEETS.find(s => s.id === sheetId) ?? IMPOSITION_SHEETS[2]);
      try {
        const plan = calcStepRepeatPlan(state, {
          mode: 'auto', sheet,
          landscape: cfg.landscape ?? false,
          rotationMode: cfg.rotationMode ?? 'auto',
          cols: 0, rows: 0,
          gap: parseFloat(cfg.gap ?? 0) || 0,
          gapH: 0, gapV: 0,
          margin: parseFloat(cfg.margin ?? 7) || 7,
        });
        if (plan && plan.count > 0) {
          bytes = await genAsync('generateStepRepeatPDF', bytes, state, plan, { pagesMode: 'all' });
          state = await reBuildState(bytes);
        }
      } catch (e) {
        console.warn('[PDFall Automação] steprepeat:', e?.message ?? e);
      }
    }

    else if (step.tool === 'imposicao') {
      const cfg = step.config ?? {};
      const sheetId = cfg.sheetId ?? 'sra3';
      const sheet = sheetId === 'custom'
        ? { w: parseFloat(cfg.customW) || 320, h: parseFloat(cfg.customH) || 450 }
        : (IMPOSITION_SHEETS.find(s => s.id === sheetId) ?? IMPOSITION_SHEETS[2]);
      try {
        const plan = calcImpositionPlan(state, {
          sheet,
          orientation: cfg.orientation ?? 'best',
          cols: 0, rows: 0,
          gap: parseFloat(cfg.gap ?? 0) || 0,
          margin: parseFloat(cfg.margin ?? 0) || 0,
        });
        if (plan && plan.count > 0) {
          bytes = await genAsync('generateImpositionPDF', bytes, state, plan, {
            cropMarks: cfg.cropMarks ?? true,
            pageFrame: false,
            duplex:    cfg.duplex ?? false,
            flipEdge:  'long',
          });
          state = await reBuildState(bytes);
        }
      } catch (e) {
        console.warn('[PDFall Automação] imposicao:', e?.message ?? e);
      }
    }

    else if (step.tool === 'corte') {
      // Corte e empilha resumido: só frente / frente-verso + folha. Grade
      // automática (máximo aproveitamento), margem 7mm, gap 5mm, offset 3mm.
      const cfg = step.config ?? {};
      const sheetId = cfg.sheetId ?? 'sra3';
      const sheet = sheetId === 'custom'
        ? { w: parseFloat(cfg.customW) || 320, h: parseFloat(cfg.customH) || 450 }
        : (IMPOSITION_SHEETS.find(s => s.id === sheetId) ?? IMPOSITION_SHEETS[2]);
      try {
        const plan = calcImpositionPlan(state, {
          sheet,
          orientation: cfg.orientation ?? 'best',
          cols: 0, rows: 0,
          gap: parseFloat(cfg.gap ?? 5) || 5,
          margin: parseFloat(cfg.margin ?? 7) || 7,
        });
        if (plan && plan.count > 0) {
          bytes = await genAsync('generateCutStackPDF', bytes, state, plan, {
            cropMarks: cfg.cropMarks ?? true,
            duplex:    cfg.duplex ?? false,
            flipEdge:  'long',
            markOpts:  { offsetMm: 3, lengthMm: 7 },
          });
          state = await reBuildState(bytes);
        }
      } catch (e) {
        console.warn('[PDFall Automação] corte:', e?.message ?? e);
      }
    }
  }

  return { bytes, state };
}
