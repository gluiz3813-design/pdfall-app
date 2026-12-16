// E2E test script for PDFall — Imposição + gap validation
import { chromium } from 'playwright';
import path from 'path';

const APP = 'http://localhost:5174';
const PDF_WITH_TRIMBOX  = String.raw`C:\Users\luizf\Desktop\Logo_Dayall\view logo.pdf`;
const PDF_NO_TRIMBOX    = String.raw`C:\Users\luizf\Desktop\5. Modelamento 3D (1).pdf`;
const SHOT = (name) => `C:\\Users\\luizf\\Desktop\\PDFall\\pdfall\\ss_${name}.png`;

const delay = ms => new Promise(r => setTimeout(r, ms));

async function run() {
  const browser = await chromium.launch({ headless: false, slowMo: 80 });
  const ctx     = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page    = await ctx.newPage();

  // Capture all console output
  const logs = [];
  page.on('console', msg => {
    const txt = msg.text();
    logs.push({ type: msg.type(), text: txt });
    if (txt.includes('[PDFall')) process.stdout.write(`[BROWSER] ${txt}\n`);
  });
  page.on('pageerror', e => console.error('[PAGE ERROR]', e.message));

  console.log('\n=== PASSO 1: Abrir app ===');
  await page.goto(APP, { waitUntil: 'networkidle' });
  await page.screenshot({ path: SHOT('01_inicio') });
  console.log('✅ App carregado');

  // ── TESTE 1: Carregar PDF sem TrimBox ────────────────────────────────────
  console.log('\n=== PASSO 2: Carregar PDF SEM TrimBox ===');
  const input1 = await page.locator('input[type="file"]').first();
  await input1.setInputFiles(PDF_NO_TRIMBOX);
  await delay(2500);
  await page.screenshot({ path: SHOT('02_pdf_no_trimbox') });

  // Navegar para Imposição
  const impTab = page.locator('[data-tab="imposicao"], button:has-text("Imposição")').first();
  if (await impTab.isVisible()) {
    await impTab.click();
    await delay(500);
    await page.screenshot({ path: SHOT('03_imposicao_no_trimbox') });
    const panelText = await page.locator('.panel-content').first().innerText().catch(() => '');
    if (panelText.includes('MediaBox') || panelText.includes('página completa')) {
      console.log('✅ Sem TrimBox: painel mostra nota "MediaBox" em vez de bloquear');
    } else if (panelText.includes('Caixas de página') && panelText.includes('Nenhum TrimBox')) {
      console.log('❌ Ainda bloqueando sem TrimBox (mensagem de erro antiga)');
    } else {
      console.log('⚠️  Painel Imposição com PDF sem TrimBox:', panelText.slice(0, 120));
    }
  } else {
    console.log('⚠️  Aba Imposição não encontrada — verificar seletor');
    // Tirar screenshot para inspecionar a UI
    await page.screenshot({ path: SHOT('03_imposicao_not_found') });
    // Listar todas as abas disponíveis
    const tabs = await page.locator('button[data-tab], .tab-btn, .ws-tab').all();
    for (const t of tabs) {
      console.log('  aba:', await t.innerText().catch(() => '?'));
    }
  }

  // ── TESTE 2: Carregar PDF COM TrimBox (logo) ─────────────────────────────
  console.log('\n=== PASSO 3: Carregar PDF COM TrimBox ===');
  // Abrir novo documento ou usar o input de arquivo novamente
  // Tentar pelo botão "Abrir" ou drag-drop
  const openBtn = page.locator('button:has-text("Abrir"), label:has-text("Abrir")').first();
  if (await openBtn.isVisible()) {
    await openBtn.click();
    await delay(300);
  }
  const input2 = await page.locator('input[type="file"]').first();
  await input2.setInputFiles(PDF_WITH_TRIMBOX);
  await delay(2500);
  await page.screenshot({ path: SHOT('04_pdf_with_trimbox') });
  console.log('✅ PDF com TrimBox carregado');

  // Navegar para Imposição
  const impTab2 = page.locator('[data-tab="imposicao"], button:has-text("Imposição")').first();
  if (await impTab2.isVisible()) {
    await impTab2.click();
    await delay(500);
    await page.screenshot({ path: SHOT('05_imposicao_with_trimbox') });
  }

  // ── TESTE 3: Gap — verificar que startX muda na UI ───────────────────────
  console.log('\n=== PASSO 4: Teste do gap — verificar startX na UI ===');

  // Lê o startX com gap=0
  const infoText0 = await page.locator('.panel-content .info-list, .info-list').first().innerText().catch(() => '');
  console.log('Info com gap atual:', infoText0.replace(/\n/g, ' | ').slice(0, 200));

  // Encontrar input do gap
  const gapInput = page.locator('input[type="number"]').filter({ hasText: '' }).nth(1); // segundo input numérico (margin é 1º)
  // Tentar achar por label próxima
  const gapLabel = page.locator('label:has-text("Gap"), .crop-field:has-text("Gap") input').first();
  const gapField = await page.locator('.crop-field').filter({ hasText: 'Gap entre artes' }).locator('input').first();

  let gapEl = null;
  if (await gapField.count() > 0) {
    gapEl = gapField;
    console.log('✅ Input do gap encontrado via label "Gap entre artes"');
  } else {
    console.log('⚠️  Input do gap não encontrado via label — usando nth(1)');
    gapEl = page.locator('.panel-content input[type="number"]').nth(1);
  }

  // Captura o startX antes
  const startXBefore = await page.locator('.panel-content').first().innerText().catch(() => '');
  const matchBefore  = startXBefore.match(/Início do grid[\s\S]{0,30}X\s*([\d,.]+)/);
  const startXVal0   = matchBefore ? matchBefore[1] : '?';
  console.log('  startX com gap=0:', startXVal0, 'mm');

  // Muda gap para 10
  await gapEl.triple_click?.() || await gapEl.click({ clickCount: 3 });
  await gapEl.fill('10');
  await gapEl.press('Tab');
  await delay(400);

  const startXAfter = await page.locator('.panel-content').first().innerText().catch(() => '');
  const matchAfter  = startXAfter.match(/Início do grid[\s\S]{0,30}X\s*([\d,.]+)/);
  const startXVal10 = matchAfter ? matchAfter[1] : '?';
  console.log('  startX com gap=10:', startXVal10, 'mm');

  if (startXVal0 !== startXVal10) {
    console.log('✅ Gap afeta o plano na UI — startX mudou de', startXVal0, '→', startXVal10);
  } else {
    console.log('❌ startX NÃO mudou com gap — possível bug de binding');
  }

  // Capturar cutX com gap=10 vs 0
  const cutXMatch = startXAfter.match(/Cortes X\s*([\d,. ·]+)/);
  console.log('  cutX com gap=10:', cutXMatch ? cutXMatch[1].trim() : '?');

  await page.screenshot({ path: SHOT('06_gap_10') });

  // ── TESTE 4: Gerar PDF imposto e verificar log ────────────────────────────
  console.log('\n=== PASSO 5: Gerar PDF imposto (gap=10) e verificar log ===');
  const gerarBtn = page.locator('button:has-text("Gerar PDF")').first();
  const canGen   = await gerarBtn.isEnabled().catch(() => false);
  console.log('  Botão Gerar habilitado:', canGen);

  if (canGen) {
    // Interceptar o console.log do gap antes de gerar
    const logsBeforeCount = logs.length;
    await gerarBtn.click();
    await delay(4000); // wait for generation
    await page.screenshot({ path: SHOT('07_apos_gerar') });

    const newLogs = logs.slice(logsBeforeCount).filter(l => l.text.includes('[PDFall'));
    if (newLogs.length > 0) {
      console.log('✅ Logs de geração capturados:');
      newLogs.forEach(l => console.log('  ', l.text));
      const gapLog = newLogs.find(l => l.text.includes('gap='));
      if (gapLog) {
        const gapMatch = gapLog.text.match(/gap=([\d.]+)mm/);
        if (gapMatch) {
          const gapValue = parseFloat(gapMatch[1]);
          if (gapValue === 10) {
            console.log('✅ gap=10mm chegou corretamente à função de geração');
          } else {
            console.log(`❌ gap esperado=10mm, chegou=${gapValue}mm — BUG CONFIRMADO`);
          }
        }
      }
    } else {
      console.log('⚠️  Nenhum log [PDFall] capturado — verificar se console.log foi adicionado');
    }

    // Verificar nova aba de documento
    const docTabs = await page.locator('.doc-tab, [data-doc-tab]').count();
    console.log('  Abas de documento após geração:', docTabs);
  } else {
    console.log('⚠️  Botão desabilitado — plano inválido ou sem PDF');
    const panelContent = await page.locator('.panel-content').first().innerText().catch(() => '');
    console.log('  Conteúdo do painel:', panelContent.slice(0, 300));
  }

  // ── TESTE 5: Mudar gap 10→20 e verificar PDF diferente ───────────────────
  console.log('\n=== PASSO 6: Gap 10→20 — posições devem mudar ===');
  await gapEl.click({ clickCount: 3 });
  await gapEl.fill('20');
  await gapEl.press('Tab');
  await delay(400);

  const startX20 = await page.locator('.panel-content').first().innerText().catch(() => '');
  const matchX20 = startX20.match(/Início do grid[\s\S]{0,30}X\s*([\d,.]+)/);
  const startXV20 = matchX20 ? matchX20[1] : '?';
  console.log('  startX com gap=20:', startXV20, 'mm (was', startXVal10, 'com gap=10)');

  if (startXVal10 !== startXV20) {
    console.log('✅ Gap 10→20 muda startX corretamente');
  } else {
    console.log('❌ startX não mudou entre gap=10 e gap=20');
  }
  await page.screenshot({ path: SHOT('08_gap_20') });

  // ── TESTE 6: Aba Redimensionar ainda funciona ─────────────────────────────
  console.log('\n=== PASSO 7: Regressão — aba Redimensionar ===');
  const nupTab = page.locator('[data-tab="nup"], button:has-text("Redimensionar")').first();
  if (await nupTab.isVisible()) {
    await nupTab.click();
    await delay(400);
    const nupContent = await page.locator('.panel-content').first().innerText().catch(() => '');
    if (nupContent.includes('Redimensionar') || nupContent.includes('destino') || nupContent.includes('TrimBox')) {
      console.log('✅ Aba Redimensionar funciona');
    } else {
      console.log('⚠️  Redimensionar — conteúdo:', nupContent.slice(0, 120));
    }
    await page.screenshot({ path: SHOT('09_redimensionar') });
  } else {
    console.log('⚠️  Aba Redimensionar não encontrada');
  }

  // ── TESTE 7: Step & Repeat ainda funciona ────────────────────────────────
  console.log('\n=== PASSO 8: Regressão — Step & Repeat ===');
  const srTab = page.locator('[data-tab="step-repeat"], [data-tab="stepRepeat"], button:has-text("Step")').first();
  if (await srTab.isVisible()) {
    await srTab.click();
    await delay(400);
    const srContent = await page.locator('.panel-content').first().innerText().catch(() => '');
    console.log('✅ Aba Step & Repeat:', srContent.slice(0, 80).replace(/\n/g,' '));
    await page.screenshot({ path: SHOT('10_step_repeat') });
  } else {
    console.log('⚠️  Aba Step & Repeat não encontrada');
  }

  // Done
  console.log('\n=== SCREENSHOTS salvas em: C:\\Users\\luizf\\Desktop\\PDFall\\pdfall\\ ===');
  await delay(1500);
  await browser.close();
}

run().catch(e => { console.error('ERRO:', e); process.exit(1); });
