// Roda toda a suíte em sequência. Uso: npm test
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const dir = path.dirname(fileURLToPath(import.meta.url));
let fail = 0;
for (const t of ['test-math.mjs', 'test-orientation.mjs', 'test-automation-folders.mjs', 'test-gang.mjs', 'test-generation.mjs', 'test-duplex.mjs', 'test-bleed.mjs', 'test-bleed-mixed.mjs', 'test-bleed-strips.mjs', 'test-normalize-qpdf.mjs', 'test-vector-cmyk.mjs', 'test-fonts-curves.mjs', 'test-integration-chain.mjs', 'test-trimbox-imposed.mjs', 'test-doc-ops.mjs', 'test-page-utils.mjs', 'test-bleed-real.mjs', 'test-repair.mjs', 'test-share-split.mjs', 'test-booklet-reading.mjs', 'test-fidelity.mjs']) {
  console.log(`\n════════ ${t} ════════`);
  const r = spawnSync(process.execPath, [path.join(dir, t)], { stdio: 'inherit' });
  if (r.status !== 0) fail++;
}
console.log(fail === 0 ? '\n████ SUÍTE COMPLETA: OK ████' : `\n████ ${fail} SCRIPT(S) COM FALHA ████`);
process.exit(fail ? 1 : 0);
