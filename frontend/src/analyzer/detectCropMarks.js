/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
/**
 * Detecção de marcas de corte vetoriais via pdf.js getOperatorList.
 *
 * Estratégia:
 * 1. Extrai todos os segmentos H/V curtos da página (3–50 pt).
 * 2. Agrupa por posição (clusters de X para segmentos verticais, Y para horizontais).
 * 3. Testa apenas os K clusters mais externos de cada lado por eixo.
 * 4. Para cada par (xL, xR, yB, yT), exige que:
 *    - O cluster xL tenha marcas ACIMA de ryT E ABAIXO de ryB  (cantos esquerdo superior e inferior)
 *    - O cluster xR idem
 *    - O cluster yB tenha marcas À ESQUERDA de rxL E À DIREITA de rxR
 *    - O cluster yT idem
 *    Esse "ambos-os-lados" é a assinatura única de marcas de corte — conteúdo interno nunca satisfaz.
 * 5. Dentre os retângulos válidos, prefere o de maior score (mais marcas externas).
 *
 * Retorna { rect, support, bleedMm } ou null.
 * Log completo no console com prefixo [PDFall marcas].
 */

import { mm } from '../utils/geometry.js';
import { releasePage } from '../lib/pdfPages.js';

const DEBUG = false;
const LOG = (...args) => DEBUG && console.log('[PDFall marcas]', ...args);

export async function detectCropMarks(pdfjsDoc, mediaRect) {
  const pdfjsLib = window.pdfjsLib;
  if (!pdfjsLib?.OPS) {
    LOG('pdfjsLib.OPS indisponível — abortando');
    return null;
  }
  const OPS = pdfjsLib.OPS;

  LOG('Extraindo operadores da página 1…');
  const page   = await pdfjsDoc.getPage(1);
  const opList = await page.getOperatorList();
  releasePage(page);   // a lista já está em opList; solta o cache do pdf.js
  LOG(`Total de operadores: ${opList.fnArray.length}`);

  // ── CTM helpers ───────────────────────────────────────────────────────────
  const compose  = (A, B) => [
    B[0]*A[0]+B[1]*A[2], B[0]*A[1]+B[1]*A[3],
    B[2]*A[0]+B[3]*A[2], B[2]*A[1]+B[3]*A[3],
    B[4]*A[0]+B[5]*A[2]+A[4], B[4]*A[1]+B[5]*A[3]+A[5],
  ];
  const applyCtm = (m, x, y) => [m[0]*x+m[2]*y+m[4], m[1]*x+m[3]*y+m[5]];

  let ctm = [1,0,0,1,0,0];
  const ctmStack = [];
  const segs = [];

  const pushSeg = (x1,y1,x2,y2) => {
    const [ax,ay] = applyCtm(ctm,x1,y1);
    const [bx,by] = applyCtm(ctm,x2,y2);
    segs.push({x1:ax,y1:ay,x2:bx,y2:by});
  };

  const procPath = (subOps, c) => {
    if (!Array.isArray(subOps)||!Array.isArray(c)) return;
    let k=0, cx=0, cy=0, hasCur=false;
    for (const op of subOps) {
      try {
        if      (op===OPS.moveTo)   { cx=c[k++]; cy=c[k++]; hasCur=true; }
        else if (op===OPS.lineTo)   { const nx=c[k++],ny=c[k++]; if(hasCur)pushSeg(cx,cy,nx,ny); cx=nx;cy=ny;hasCur=true; }
        else if (op===OPS.curveTo)  { k+=4; cx=c[k++]; cy=c[k++]; hasCur=true; }
        else if (op===OPS.curveTo2||op===OPS.curveTo3) { k+=2; cx=c[k++]; cy=c[k++]; hasCur=true; }
        else if (op===OPS.closePath) { /* noop */ }
        else if (op===OPS.rectangle) {
          const rx=c[k++],ry=c[k++],rw=c[k++],rh=c[k++];
          const aw=Math.abs(rw), ah=Math.abs(rh);
          if      (aw<2&&ah>=2) pushSeg(rx+rw/2,ry,rx+rw/2,ry+rh);
          else if (ah<2&&aw>=2) pushSeg(rx,ry+rh/2,rx+rw,ry+rh/2);
          cx=rx; cy=ry; hasCur=true;
        } else break;
      } catch { break; }
    }
  };

  let lx=0, ly=0, lhc=false;
  for (let i=0; i<opList.fnArray.length; i++) {
    const fn=opList.fnArray[i], args=opList.argsArray[i];
    if      (fn===OPS.save)      ctmStack.push(ctm.slice());
    else if (fn===OPS.restore)   { if(ctmStack.length) ctm=ctmStack.pop(); }
    else if (fn===OPS.transform) {
      const m=(Array.isArray(args)&&typeof args[0]==='number')?args:args?.[0];
      if (Array.isArray(m)&&m.length>=6) ctm=compose(ctm,m);
    }
    else if (fn===OPS.constructPath) {
      try {
        let so,co;
        if (Array.isArray(args[0])&&typeof args[0][0]==='number') { [so,co]=args; }
        else if (Array.isArray(args[0])&&Array.isArray(args[0][0])) { [so,co]=args[0]; }
        else { [so,co]=args; }
        procPath(so,co);
      } catch { /* ignora op inválida */ }
    }
    else if (fn===OPS.moveTo)    { if(Array.isArray(args)){lx=args[0];ly=args[1];lhc=true;} }
    else if (fn===OPS.lineTo)    { if(Array.isArray(args)&&lhc){pushSeg(lx,ly,args[0],args[1]);lx=args[0];ly=args[1];} }
    else if (fn===OPS.rectangle) {
      if(Array.isArray(args)){
        const [rx,ry,rw,rh]=args;
        const aw=Math.abs(rw),ah=Math.abs(rh);
        if      (aw<2&&ah>=2) pushSeg(rx+rw/2,ry,rx+rw/2,ry+rh);
        else if (ah<2&&aw>=2) pushSeg(rx,ry+rh/2,rx+rw,ry+rh/2);
      }
    }
  }

  LOG(`Segmentos extraídos (antes de filtros): ${segs.length}`);
  if (!segs.length) { LOG('Nenhum segmento — sem marcas vetoriais'); return null; }

  // ── Filtro: comprimento e alinhamento H/V ─────────────────────────────────
  const MINL=3, MAXL=50, AX=1.0;
  const M = mediaRect;
  const PAD = 20;
  const mx0=M.x-PAD, my0=M.y-PAD, mx1=M.x+M.w+PAD, my1=M.y+M.h+PAD;

  const xCand=[], yCand=[];
  let discLen=0, discBounds=0;

  for (const s of segs) {
    const dx=s.x2-s.x1, dy=s.y2-s.y1;
    const len=Math.hypot(dx,dy);
    if (len<MINL||len>MAXL) { discLen++; continue; }

    if (Math.abs(dx)<=AX) {
      const yLo=Math.min(s.y1,s.y2), yHi=Math.max(s.y1,s.y2);
      const x=(s.x1+s.x2)/2;
      if (x<mx0||x>mx1||yLo<my0||yHi>my1) { discBounds++; continue; }
      xCand.push({v:x, lo:yLo, hi:yHi, len});
    } else if (Math.abs(dy)<=AX) {
      const xLo=Math.min(s.x1,s.x2), xHi=Math.max(s.x1,s.x2);
      const y=(s.y1+s.y2)/2;
      if (y<my0||y>my1||xLo<mx0||xHi>mx1) { discBounds++; continue; }
      yCand.push({v:y, lo:xLo, hi:xHi, len});
    }
  }

  LOG(`Filtro comprimento (${MINL}–${MAXL}pt): ${discLen} descartados`);
  LOG(`Fora dos limites da página: ${discBounds} descartados`);
  LOG(`Candidatos H/V: xCand=${xCand.length} (verticais) yCand=${yCand.length} (horizontais)`);

  if (!xCand.length||!yCand.length) {
    LOG('Candidatos insuficientes em um dos eixos');
    return null;
  }

  // ── Clusterização ─────────────────────────────────────────────────────────
  const CTOL = 2.0;
  const cluster = arr => {
    const sorted=[...arr].sort((a,b)=>a.v-b.v);
    const out=[];
    for (const it of sorted) {
      const last=out[out.length-1];
      if (last&&Math.abs(it.v-last.v)<=CTOL) {
        last.items.push(it);
        last.v=last.items.reduce((s,x)=>s+x.v,0)/last.items.length;
      } else out.push({v:it.v, items:[it]});
    }
    return out;
  };

  const xs=cluster(xCand), ys=cluster(yCand);
  LOG(`Clusters X: ${xs.length} posições → [${xs.map(c=>c.v.toFixed(1)).join(', ')}]`);
  LOG(`Clusters Y: ${ys.length} posições → [${ys.map(c=>c.v.toFixed(1)).join(', ')}]`);

  if (xs.length<2||ys.length<2) {
    LOG('Clusters insuficientes (precisa ≥2 em cada eixo)');
    return null;
  }

  // ── Seleciona os K clusters mais externos de cada lado ────────────────────
  // Marcas de corte ficam na periferia do conteúdo, não no centro.
  // Testar só os externos reduz drasticamente as combinações.
  const K = 6;
  const outerK = arr => arr.length <= 2*K ? arr : [...arr.slice(0,K), ...arr.slice(-K)];
  const xsO = outerK(xs), ysO = outerK(ys);

  const nCombX = xsO.length*(xsO.length-1)/2;
  const nCombY = ysO.length*(ysO.length-1)/2;
  LOG(`Testando ${nCombX} × ${nCombY} = ${nCombX*nCombY} combinações (K=${K} externos)`);

  // ── Busca por par com marcas nos 4 cantos ("ambos-os-lados") ─────────────
  //
  // Para um par (xL, xR, yB, yT) ser válido:
  //   - cluster xL deve ter ≥1 item com lo > ryT - TOL  (acima do topo → canto sup-esq)
  //                         E ≥1 item com hi < ryB + TOL (abaixo do fundo → canto inf-esq)
  //   - cluster xR: idem
  //   - cluster yB deve ter ≥1 item com hi < rxL + TOL  (à esq do topo → canto inf-esq)
  //                         E ≥1 item com lo > rxR - TOL (à dir → canto inf-dir)
  //   - cluster yT: idem
  //
  // Conteúdo interno jamais satisfaz isso. Só marcas de corte satisfazem.

  const TOL    = 5;   // pt — tolerância: marca pode sobrepor a borda por até 5pt
  const MIN_DIM = 56; // pt ≈ 20mm mínimo por dimensão

  let bestScore=-1, bestArea=0, bestRect=null;
  const valids = [];   // todos os retângulos válidos (marcas nos 4 cantos)
  let bestXL, bestXR, bestYB, bestYT;

  for (let i=0; i<xsO.length-1; i++) {
    for (let j=i+1; j<xsO.length; j++) {
      const cxL=xsO[i], cxR=xsO[j];
      const rxL=cxL.v, rxR=cxR.v, rw=rxR-rxL;
      if (rw<MIN_DIM) continue;
      if (rxL<M.x-PAD||rxR>M.x+M.w+PAD) continue;

      for (let k=0; k<ysO.length-1; k++) {
        for (let l=k+1; l<ysO.length; l++) {
          const cyB=ysO[k], cyT=ysO[l];
          const ryB=cyB.v, ryT=cyT.v, rh=ryT-ryB;
          if (rh<MIN_DIM) continue;
          if (ryB<M.y-PAD||ryT>M.y+M.h+PAD) continue;

          let score=0, valid=true;

          // xL: marcas verticais na borda esquerda → devem existir acima E abaixo
          { let hasA=false, hasB=false;
            for (const it of cxL.items) {
              if (it.lo>ryT-TOL) { score++; hasA=true; }
              if (it.hi<ryB+TOL) { score++; hasB=true; }
            }
            if (!hasA||!hasB) valid=false; }
          if (!valid) continue;

          // xR: idem para a borda direita
          { let hasA=false, hasB=false;
            for (const it of cxR.items) {
              if (it.lo>ryT-TOL) { score++; hasA=true; }
              if (it.hi<ryB+TOL) { score++; hasB=true; }
            }
            if (!hasA||!hasB) valid=false; }
          if (!valid) continue;

          // yB: marcas horizontais na borda inferior → devem existir à esq E à dir
          { let hasL=false, hasR=false;
            for (const it of cyB.items) {
              if (it.hi<rxL+TOL) { score++; hasL=true; }
              if (it.lo>rxR-TOL) { score++; hasR=true; }
            }
            if (!hasL||!hasR) valid=false; }
          if (!valid) continue;

          // yT: idem para a borda superior
          { let hasL=false, hasR=false;
            for (const it of cyT.items) {
              if (it.hi<rxL+TOL) { score++; hasL=true; }
              if (it.lo>rxR-TOL) { score++; hasR=true; }
            }
            if (!hasL||!hasR) valid=false; }
          if (!valid) continue;

          if (score<4) continue;

          // Entre válidos: prefere maior score; desempate: maior área
          const area=rw*rh;
          valids.push({ x: rxL, y: ryB, w: rw, h: rh });
          if (score>bestScore||(score===bestScore&&area>bestArea)) {
            bestScore=score; bestArea=area;
            bestRect={x:rxL, y:ryB, w:rw, h:rh};
            bestXL=cxL; bestXR=cxR; bestYB=cyB; bestYT=cyT;
          }
        }
      }
    }
  }

  LOG(`Melhor resultado: score=${bestScore}`);

  if (!bestRect||bestScore<4) {
    LOG('Nenhum retângulo com marcas nos 4 cantos — sem marcas de corte detectadas');
    return null;
  }

  // ── Folha JÁ MONTADA (livreto, imposição, grade de cartões) ───────────────
  // Num livreto as marcas da lombada servem às duas páginas (contam em dobro),
  // e o melhor score caía em MEIA folha — a limpeza depois recortava o arquivo
  // nesse tamanho e destruía a montagem. Se o retângulo escolhido tem vizinho(s)
  // do MESMO tamanho encostados (lado a lado / em cima-embaixo), é uma folha com
  // várias células: o corte passa a ser o conjunto (união) e o arquivo é
  // mantido como está. Marca de corte + marca de sangria (retângulos um DENTRO
  // do outro) não é afetada.
  const same = (a, b) => Math.abs(a.w - b.w) <= 3 && Math.abs(a.h - b.h) <= 3;
  const touches = (a, b) => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    const sideBySide = Math.abs(ox) <= 30 && oy > Math.min(a.h, b.h) * 0.8;   // vizinho à esq/dir (calha até ~10 mm)
    const stacked    = Math.abs(oy) <= 30 && ox > Math.min(a.w, b.w) * 0.8;   // vizinho acima/abaixo
    return sideBySide || stacked;
  };
  let cells = [bestRect];
  for (let grew = true; grew;) {
    grew = false;
    for (const v of valids) {
      if (cells.some(c => Math.abs(c.x - v.x) < 1 && Math.abs(c.y - v.y) < 1 && Math.abs(c.w - v.w) < 1 && Math.abs(c.h - v.h) < 1)) continue;
      if (same(v, bestRect) && cells.some(c => touches(c, v))) { cells.push(v); grew = true; }
    }
  }
  // Caso 2: o escolhido já é o BLOCO inteiro, mas contém 2+ células iguais
  // (cada uma com marcas próprias nos 4 cantos, sem se sobrepor) — grade de
  // cartões/imposição. Também é folha montada: mantém o bloco como corte.
  if (cells.length === 1) {
    const inside = v => v.x >= bestRect.x - 1 && v.y >= bestRect.y - 1 &&
      v.x + v.w <= bestRect.x + bestRect.w + 1 && v.y + v.h <= bestRect.y + bestRect.h + 1 &&
      v.w * v.h < bestRect.w * bestRect.h * 0.75;
    const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 2 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 2;
    const groups = [];
    for (const v of valids.filter(inside)) {
      const g = groups.find(g => same(g[0], v));
      if (!g) groups.push([v]);
      else if (!g.some(c => overlap(c, v))) g.push(v);
    }
    const grid = groups.sort((a, b) => b.length - a.length)[0];
    if (grid && grid.length >= 2) {
      cells = [bestRect, ...grid];   // bestRect já é o conjunto
      LOG(`Folha montada (bloco com ${grid.length} células iguais)`);
    }
  }

  // Caso 3: divisões internas (lombada do livreto / linhas entre células) com
  // marcas FORA da área de corte nos dois lados — acima E abaixo (verticais)
  // ou à esquerda E à direita (horizontais). Conteúdo da arte nunca tem isso.
  // Elas podem não estar entre os K clusters externos quando a arte tem muitos
  // traços curtos, por isso a busca aqui percorre TODOS os clusters.
  let divCount = 0;
  if (cells.length === 1) {
    const R = bestRect;
    const divX = xs.filter(c => c.v > R.x + MIN_DIM && c.v < R.x + R.w - MIN_DIM &&
      c.items.some(it => it.lo > R.y + R.h - TOL) && c.items.some(it => it.hi < R.y + TOL));
    const divY = ys.filter(c => c.v > R.y + MIN_DIM && c.v < R.y + R.h - MIN_DIM &&
      c.items.some(it => it.hi < R.x + TOL) && c.items.some(it => it.lo > R.x + R.w - TOL));
    if (divX.length || divY.length) {
      divCount = (divX.length + 1) * (divY.length + 1);
      LOG(`Folha montada (divisões internas: ${divX.length} vertical(is), ${divY.length} horizontal(is))`);
    }
  }

  let multiCell = divCount;
  if (cells.length > 1 && cells.length !== 1) {
    const x0 = Math.min(...cells.map(c => c.x)), y0 = Math.min(...cells.map(c => c.y));
    const x1 = Math.max(...cells.map(c => c.x + c.w)), y1 = Math.max(...cells.map(c => c.y + c.h));
    bestRect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    multiCell = cells.filter(c => c.w * c.h < bestRect.w * bestRect.h * 0.75).length || cells.length;
    LOG(`Folha montada: ${cells.length} células do mesmo tamanho → corte = conjunto ${mm(bestRect.w).toFixed(1)} × ${mm(bestRect.h).toFixed(1)} mm`);
  }

  const rect=bestRect;
  LOG(`Retângulo (pt): x=${rect.x.toFixed(1)} y=${rect.y.toFixed(1)} w=${rect.w.toFixed(1)} h=${rect.h.toFixed(1)}`);
  LOG(`Em mm: ${mm(rect.w).toFixed(1)} × ${mm(rect.h).toFixed(1)}`);

  // ── Estimativa de sangria ─────────────────────────────────────────────────
  // Gap entre a borda do retângulo e o início da marca ≈ bleed + offset de impressão
  const gaps=[];
  for (const it of [...bestXL.items,...bestXR.items]) {
    const gTop = it.lo - rect.y - rect.h;   // distância da marca até o topo do rect
    const gBot = rect.y - it.hi;            // distância da marca até o fundo do rect
    if (gTop>=0&&gTop<=35) gaps.push(gTop);
    if (gBot>=0&&gBot<=35) gaps.push(gBot);
  }
  for (const it of [...bestYB.items,...bestYT.items]) {
    const gL = rect.x - it.hi;             // distância da marca até a borda esquerda
    const gR = it.lo - rect.x - rect.w;    // distância da marca até a borda direita
    if (gL>=0&&gL<=35) gaps.push(gL);
    if (gR>=0&&gR<=35) gaps.push(gR);
  }

  let bleedMm=0;
  if (gaps.length) {
    const sorted=gaps.sort((a,b)=>a-b);
    const median=sorted[Math.floor(sorted.length/2)];
    bleedMm=Math.round(mm(median)*2)/2;
    if (bleedMm<0||bleedMm>12) bleedMm=0;
  }

  const support=bestScore;
  LOG(`✓ Detectado: ${mm(rect.w).toFixed(1)} × ${mm(rect.h).toFixed(1)} mm, sangria ≈ ${bleedMm} mm, score=${support}`);
  return {rect, support, bleedMm, multiCell};
}
