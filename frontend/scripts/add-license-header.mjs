// Insere o cabeçalho de copyright no topo de cada .js/.jsx de src/.
// Idempotente: pula arquivos que já têm o cabeçalho. Uso: node scripts/add-license-header.mjs
import { readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HEADER = '/* PDFall — © 2026 Dayall. Todos os direitos reservados. */';
const MARKER = 'PDFall — © 2026 Dayall';          // detecção de duplicata
const ROOT   = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(js|jsx)$/.test(name)) out.push(full);
  }
  return out;
}

let added = 0, skipped = 0;
for (const file of walk(ROOT)) {
  const src = readFileSync(file, 'utf8');
  if (src.slice(0, 200).includes(MARKER)) { skipped++; continue; }
  writeFileSync(file, HEADER + '\n' + src, 'utf8');
  added++;
}
console.log(`Cabeçalho: ${added} adicionado(s), ${skipped} já tinha(m).`);
