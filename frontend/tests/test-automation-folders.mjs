// Pastas ANINHADAS de automação: migração v1→v2, criar subpasta, excluir com
// reparent, mover sem ciclo. Lógica pura de árvore — mocka localStorage.

const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

let fail = 0;
const check = (l, c) => { console.log(`${c ? '✓' : '✗ FALHOU'} ${l}`); if (!c) fail++; };

const KEY = 'pdfall-automations:v1';
const {
  listFolders, createFolder, deleteFolder, moveFolder, isDescendant,
  saveAutomation, getAutomation, setAutomationFolder,
} = await import('../src/utils/automationStore.js');

// ── Migração v1 → v2 ──────────────────────────────────────────────
store.set(KEY, JSON.stringify({
  folderOrder: ['Cartões', 'Livretos'],
  automations: {
    'Cartão 9x5': { steps: [{ tool: 'nup' }], folder: 'Cartões' },
    'Solto':      { steps: [{ tool: 'nup' }] },
  },
}));
let folders = listFolders();
check('migração: 2 pastas raiz', folders.length === 2 && folders.every(f => f.parentId === null));
check('migração: automação mantém pasta (folderId)', getAutomation('Cartão 9x5')?.folderId === 'Cartões');
check('migração: automação solta fica sem pasta', getAutomation('Solto')?.folderId == null);

// ── Criar pasta e subpasta ────────────────────────────────────────
store.clear();
const fech = createFolder('Fechamento Gráfica');
const liv  = createFolder('Livreto', fech);          // subpasta de Fechamento
const a6   = createFolder('A6', liv);                // sub-subpasta
folders = listFolders();
check('criou 3 pastas aninhadas', folders.length === 3);
check('Livreto é filha de Fechamento', folders.find(f => f.id === liv)?.parentId === fech);
check('A6 é filha de Livreto (3 níveis)', folders.find(f => f.id === a6)?.parentId === liv);
check('A6 é descendente de Fechamento', isDescendant(folders, a6, fech) === true);

// automação dentro da subpasta mais profunda
saveAutomation('Livreto A6', [{ tool: 'booklet' }], a6, { description: 'A6 no fechamento' });
check('automação salva na subpasta profunda', getAutomation('Livreto A6')?.folderId === a6);

// ── Mover: impedir ciclo ──────────────────────────────────────────
check('não move Fechamento para dentro da própria neta (ciclo)', moveFolder(fech, a6) === false);
check('move A6 para raiz (ok)', moveFolder(a6, null) === true);
check('após mover, A6 é raiz', listFolders().find(f => f.id === a6)?.parentId === null);

// ── Excluir pasta: filhas e automações sobem para a pai ───────────
store.clear();
const p1 = createFolder('Pai');
const p2 = createFolder('Filha', p1);
saveAutomation('AutoNaFilha', [{ tool: 'nup' }], p2);
deleteFolder(p1);   // exclui a pai; Filha e conteúdo sobem para raiz (pai era raiz → null)
folders = listFolders();
check('excluir pai: filha sobe (vira raiz)', folders.length === 1 && folders[0].id === p2 && folders[0].parentId === null);
check('excluir pai: automação da filha preservada', getAutomation('AutoNaFilha')?.folderId === p2);

console.log(fail === 0
  ? '\n══ PASTAS ANINHADAS: TODOS PASSARAM ══'
  : `\n══ ${fail} FALHA(S) ══`);
process.exit(fail ? 1 : 0);
