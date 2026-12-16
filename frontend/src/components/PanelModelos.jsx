/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import Icon from './Icon.jsx';
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  useDraggable, useDroppable,
} from '@dnd-kit/core';
import { useAuth } from '../lib/AuthContext.jsx';
import { fetchGlobalLibrary, saveGlobalLibrary, normalizeTree } from '../lib/globalLibrary.js';
import { fetchUserLibrary, saveUserLibrary } from '../lib/userLibrary.js';
import { listPresets, deletePreset, exportPresets, importPresets, validateImport, summarize } from '../utils/presetStore.js';
import {
  listAutomations, listFolders, getAutomation, saveAutomation, deleteAutomation,
  createFolder, deleteFolder, renameFolder, moveFolder, reorderFolder, setAutomationFolder,
  exportAutomations, importAutomations, replaceAllAutomations, dedupeEmptyFolders,
} from '../utils/automationStore.js';
import { runAutomation, STEP_TOOLS, NUP_SIZE_PRESETS, IMPOSITION_SHEETS } from '../utils/automationRunner.js';

const TOOL_LABELS = {
  nup: 'Redimensionar', imposicao: 'Imposição',
  steprepeat: 'Step & Repeat', booklet: 'Booklet', corte: 'Corte e empilha',
};

function isValidExport(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (payload.format === 'pdfall-export') return true;
  if (payload.format === 'pdfall-presets' && payload.tools !== undefined) return true;
  // raw automations dump (folderOrder + automations keys)
  if (payload.automations && typeof payload.automations === 'object') return true;
  return false;
}

function summarizeExport(payload) {
  // resolve presets from either format
  const toolsMap = payload.presets ?? (payload.format === 'pdfall-presets' ? payload.tools : null) ?? {};
  const presetSummary = summarize({ tools: toolsMap });
  // automations can come from combined format OR from a raw automationStore dump
  const autoMap = payload.automations?.automations ?? (payload.automations ?? {});
  const autoCount = autoMap && typeof autoMap === 'object' ? Object.keys(autoMap).length : 0;
  return { ...presetSummary, autoCount };
}

function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const IconDrag = (
  <svg width="10" height="14" viewBox="0 0 10 14" fill="currentColor" style={{ opacity: 0.4 }}>
    <circle cx="3" cy="2.5" r="1.4"/><circle cx="7" cy="2.5" r="1.4"/>
    <circle cx="3" cy="7"   r="1.4"/><circle cx="7" cy="7"   r="1.4"/>
    <circle cx="3" cy="11.5" r="1.4"/><circle cx="7" cy="11.5" r="1.4"/>
  </svg>
);

const IconBolt = (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
    <path d="M10.5 2L4 10h5.5L8 17l8.5-9.5H11L13 2z"/>
  </svg>
);

const IconBoltSm = (
  <svg width="12" height="12" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
    <path d="M10.5 2L4 10h5.5L8 17l8.5-9.5H11L13 2z"/>
  </svg>
);

// Selo de origem: 'global' (publicada pela Dayall) vs 'private' (criada pelo
// usuário). A lógica de publicação virá depois; aqui é só a distinção VISUAL.
function OriginBadge({ origin }) {
  const isGlobal = origin === 'global';
  return (
    <span
      className={`auto-badge ${isGlobal ? 'auto-badge-global' : 'auto-badge-private'}`}
      title={isGlobal ? 'Automação oficial da Dayall' : 'Criada por você'}
    >
      {isGlobal ? 'Global' : 'Sua'}
    </span>
  );
}

// Rótulos dos passos de uma automação, ex.: "Redimensionar → Sangria".
function StepTrail({ steps }) {
  const labels = (steps ?? []).map(s => STEP_TOOLS.find(t => t.id === s.tool)?.label ?? s.tool);
  if (!labels.length) return null;
  return <span className="auto-item-steps">{labels.join(' → ')}</span>;
}

// ── Step config editors ───────────────────────────────────────────────────────
function StepConfigNUp({ cfg, onChange }) {
  const set = (k, v) => onChange({ ...cfg, [k]: v });
  const isSource = (cfg.targetId ?? 'a4') === 'source';
  const sizePreset = NUP_SIZE_PRESETS.find(p => p.id === (cfg.targetId ?? 'a4'));
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Tamanho</label>
        <select value={cfg.targetId ?? 'a4'} onChange={e => set('targetId', e.target.value)}>
          <option value="source">Manter formato original</option>
          {NUP_SIZE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name} — {p.w}×{p.h} mm</option>)}
          <option value="custom">Personalizado…</option>
        </select>
      </div>
      {!isSource && cfg.targetId === 'custom' && (
        <div className="auto-step-row">
          <label>Dim. (mm)</label>
          <input type="number" value={cfg.customW ?? '210'} onChange={e => set('customW', e.target.value)} style={{ width: 60 }} />
          <span style={{ color: 'var(--muted)', fontSize: 11 }}>×</span>
          <input type="number" value={cfg.customH ?? '297'} onChange={e => set('customH', e.target.value)} style={{ width: 60 }} />
        </div>
      )}
      {!isSource && (cfg.targetId === 'custom' || sizePreset) && (
        <div className="auto-step-row">
          <label>Orientação</label>
          <select
            value={cfg.orientation ?? (cfg.landscape === true ? 'landscape' : cfg.landscape === false ? 'portrait' : 'auto')}
            onChange={e => set('orientation', e.target.value)}
          >
            <option value="auto">Manter orientação do arquivo</option>
            <option value="portrait">Retrato</option>
            <option value="landscape">Paisagem</option>
          </select>
        </div>
      )}
      {!isSource && (
        <div className="auto-step-row">
          <label>Modo</label>
          <select value={cfg.scaleMode ?? 'letterbox'} onChange={e => set('scaleMode', e.target.value)}>
            <option value="letterbox">Proporcional</option>
            <option value="trimwhite">Proporcional sem borda</option>
            <option value="stretch">Distorcer proporção</option>
          </select>
        </div>
      )}
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.addBleedEnabled ?? false} onChange={e => set('addBleedEnabled', e.target.checked)} />
        <span>Adicionar sangria de saída</span>
        {cfg.addBleedEnabled && (
          <input type="number" min="0.5" max="30" step="0.5" value={cfg.addBleedMM ?? 3}
            onChange={e => set('addBleedMM', e.target.value)} style={{ width: 52, marginLeft: 6 }} />
        )}
        {cfg.addBleedEnabled && <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>}
      </label>

      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.cropMarks ?? false} onChange={e => set('cropMarks', e.target.checked)} />
        <span>Marcas de corte</span>
      </label>
    </div>
  );
}

function StepConfigAutoBleed({ cfg, onChange }) {
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Sangria por lado</label>
        <input type="number" min="0.5" max="20" step="0.5" value={cfg.bleedMM ?? 3}
          onChange={e => onChange({ ...cfg, bleedMM: e.target.value })} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
    </div>
  );
}

function StepConfigBooklet({ cfg, onChange }) {
  const set = (k, v) => onChange({ ...cfg, [k]: v });
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Encadernação</label>
        <select value={cfg.binding ?? 'saddle'} onChange={e => set('binding', e.target.value)}>
          <option value="saddle">Grampo (dobra no meio)</option>
          <option value="perfect">Lombada quadrada (cadernos)</option>
        </select>
      </div>
      {cfg.binding === 'perfect' && (
        <div className="auto-step-row">
          <label>Caderno</label>
          <select value={cfg.sigPages ?? 16} onChange={e => set('sigPages', Number(e.target.value))}>
            {[4, 8, 12, 16, 20, 24, 28, 32].map(n => <option key={n} value={n}>{n} páginas</option>)}
          </select>
        </div>
      )}
      <div className="auto-step-row">
        <label>Margem</label>
        <input type="number" min="0" step="1" value={cfg.margin ?? 15}
          onChange={e => set('margin', e.target.value)} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.cropMarks ?? true} onChange={e => set('cropMarks', e.target.checked)} />
        <span>Marcas de corte</span>
      </label>
    </div>
  );
}

function StepConfigStepRepeat({ cfg, onChange }) {
  const set = (k, v) => onChange({ ...cfg, [k]: v });
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Folha</label>
        <select value={cfg.sheetId ?? 'sra3'} onChange={e => set('sheetId', e.target.value)}>
          {IMPOSITION_SHEETS.map(s => <option key={s.id} value={s.id}>{s.name} — {s.w}×{s.h} mm</option>)}
          <option value="custom">Personalizado…</option>
        </select>
      </div>
      {cfg.sheetId === 'custom' && (
        <div className="auto-step-row">
          <label>Dim. (mm)</label>
          <input type="number" min="10" value={cfg.customW ?? '320'} onChange={e => set('customW', e.target.value)} style={{ width: 60 }} />
          <span style={{ color: 'var(--muted)', fontSize: 11 }}>×</span>
          <input type="number" min="10" value={cfg.customH ?? '450'} onChange={e => set('customH', e.target.value)} style={{ width: 60 }} />
        </div>
      )}
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.landscape ?? false} onChange={e => set('landscape', e.target.checked)} />
        <span>Paisagem</span>
      </label>
      <div className="auto-step-row">
        <label>Rotação</label>
        <select value={cfg.rotationMode ?? 'auto'} onChange={e => set('rotationMode', e.target.value)}>
          <option value="auto">Auto</option>
          <option value="0">0°</option>
          <option value="90">90°</option>
        </select>
      </div>
      <div className="auto-step-row">
        <label>Margem</label>
        <input type="number" min="0" step="1" value={cfg.margin ?? 7}
          onChange={e => set('margin', e.target.value)} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
      <div className="auto-step-row">
        <label>Gap entre cópias</label>
        <input type="number" min="0" step="0.5" value={cfg.gap ?? 0}
          onChange={e => set('gap', e.target.value)} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
    </div>
  );
}

function StepConfigImposicao({ cfg, onChange }) {
  const set = (k, v) => onChange({ ...cfg, [k]: v });
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Folha</label>
        <select value={cfg.sheetId ?? 'sra3'} onChange={e => set('sheetId', e.target.value)}>
          {IMPOSITION_SHEETS.map(s => <option key={s.id} value={s.id}>{s.name} — {s.w}×{s.h} mm</option>)}
          <option value="custom">Personalizado…</option>
        </select>
      </div>
      {cfg.sheetId === 'custom' && (
        <div className="auto-step-row">
          <label>Dim. (mm)</label>
          <input type="number" min="10" value={cfg.customW ?? '320'} onChange={e => set('customW', e.target.value)} style={{ width: 60 }} />
          <span style={{ color: 'var(--muted)', fontSize: 11 }}>×</span>
          <input type="number" min="10" value={cfg.customH ?? '450'} onChange={e => set('customH', e.target.value)} style={{ width: 60 }} />
        </div>
      )}
      <div className="auto-step-row">
        <label>Orientação</label>
        <select value={cfg.orientation ?? 'best'} onChange={e => set('orientation', e.target.value)}>
          <option value="best">Melhor encaixe</option>
          <option value="art">Manter orientação do arquivo</option>
          <option value="tall">Retrato</option>
          <option value="wide">Paisagem</option>
        </select>
      </div>
      <div className="auto-step-row">
        <label>Margem</label>
        <input type="number" min="0" step="1" value={cfg.margin ?? 0}
          onChange={e => set('margin', e.target.value)} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
      <div className="auto-step-row">
        <label>Gap entre artes</label>
        <input type="number" min="0" step="0.5" value={cfg.gap ?? 0}
          onChange={e => set('gap', e.target.value)} style={{ width: 60 }} />
        <span style={{ fontSize: 11, color: 'var(--muted)' }}>mm</span>
      </div>
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.cropMarks ?? true} onChange={e => set('cropMarks', e.target.checked)} />
        <span>Marcas de corte</span>
      </label>
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.duplex ?? false} onChange={e => set('duplex', e.target.checked)} />
        <span>Frente e verso (1F, 1V, 2F, 2V…)</span>
      </label>
    </div>
  );
}

function StepConfigCorte({ cfg, onChange }) {
  const set = (k, v) => onChange({ ...cfg, [k]: v });
  return (
    <div className="auto-step-config">
      <div className="auto-step-row">
        <label>Folha</label>
        <select value={cfg.sheetId ?? 'sra3'} onChange={e => set('sheetId', e.target.value)}>
          {IMPOSITION_SHEETS.map(s => <option key={s.id} value={s.id}>{s.name} — {s.w}×{s.h} mm</option>)}
          <option value="custom">Personalizado…</option>
        </select>
      </div>
      {cfg.sheetId === 'custom' && (
        <div className="auto-step-row">
          <label>Dim. (mm)</label>
          <input type="number" min="10" value={cfg.customW ?? '320'} onChange={e => set('customW', e.target.value)} style={{ width: 60 }} />
          <span style={{ color: 'var(--muted)', fontSize: 11 }}>×</span>
          <input type="number" min="10" value={cfg.customH ?? '450'} onChange={e => set('customH', e.target.value)} style={{ width: 60 }} />
        </div>
      )}
      <div className="auto-step-row">
        <label>Orientação</label>
        <select value={cfg.orientation ?? 'best'} onChange={e => set('orientation', e.target.value)}>
          <option value="best">Melhor encaixe</option>
          <option value="art">Manter orientação do arquivo</option>
          <option value="tall">Retrato</option>
          <option value="wide">Paisagem</option>
        </select>
      </div>
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.duplex ?? false} onChange={e => set('duplex', e.target.checked)} />
        <span>Frente e verso (páginas alternadas 1F, 1V, 2F, 2V…)</span>
      </label>
      <label className="auto-step-row auto-step-check">
        <input type="checkbox" checked={cfg.cropMarks ?? true} onChange={e => set('cropMarks', e.target.checked)} />
        <span>Marcas de corte</span>
      </label>
      <p style={{ fontSize: 10.5, color: 'var(--muted)', margin: '2px 0 0', lineHeight: 1.5 }}>
        Grade automática · margem 7 mm · gap 5 mm · marca 3 mm de recuo.
      </p>
    </div>
  );
}

function StepEditor({ step, idx, onChange, onRemove }) {
  const cfg = step.config ?? {};
  return (
    <div className="auto-step">
      <div className="auto-step-header">
        <span className="auto-step-num">{idx + 1}</span>
        <select value={step.tool} onChange={e => onChange({ ...step, tool: e.target.value, config: {} })}>
          {STEP_TOOLS.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
        <button className="preset-icon-btn" onClick={onRemove} title="Remover passo">×</button>
      </div>
      {step.tool === 'nup'        && <StepConfigNUp        cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
      {step.tool === 'autoBleed'  && <StepConfigAutoBleed  cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
      {step.tool === 'booklet'    && <StepConfigBooklet    cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
      {step.tool === 'steprepeat' && <StepConfigStepRepeat cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
      {step.tool === 'imposicao'  && <StepConfigImposicao  cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
      {step.tool === 'corte'      && <StepConfigCorte      cfg={cfg} onChange={c => onChange({ ...step, config: c })} />}
    </div>
  );
}

// ── Automação arrastável ──────────────────────────────────────────────────────
function DraggableAutoItem({ name, steps, description, origin, onRun, onEdit, onDelete, running, hasPdfBytes, editable = true }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: `auto:${name}`, disabled: !editable });
  return (
    <div
      ref={setNodeRef}
      className="auto-item"
      style={{
        transform: transform ? `translate3d(${transform.x}px,${transform.y}px,0)` : undefined,
        opacity: isDragging ? 0.25 : 1,
        zIndex: isDragging ? 999 : undefined,
      }}
    >
      {editable ? (
        <div className="auto-drag-handle" {...listeners} {...attributes} title="Arrastar para uma pasta">
          {IconDrag}
        </div>
      ) : <div className="auto-drag-handle" style={{ opacity: 0, pointerEvents: 'none' }}>{IconDrag}</div>}
      <div className="auto-item-icon">{IconBoltSm}</div>
      <div className="auto-item-info">
        <span className="auto-item-title-row">
          <span className="auto-item-name">{name}</span>
          <OriginBadge origin={origin} />
        </span>
        {description && <span className="auto-item-desc">{description}</span>}
        <StepTrail steps={steps} />
      </div>
      <div className="auto-item-actions">
        {editable && (
          <button className="btn" style={{ fontSize: 11, padding: '4px 10px' }}
            onClick={() => onEdit(name)}>Editar</button>
        )}
        <button className="btn-primary" style={{ fontSize: 11, padding: '4px 10px' }}
          disabled={running || !hasPdfBytes}
          onClick={() => onRun(name)}>▶ Executar</button>
        {editable && (
          <button className="preset-icon-btn" title="Excluir" onClick={() => onDelete(name)}><Icon name="trash" size={13} /></button>
        )}
      </div>
    </div>
  );
}

// ── Item global (só leitura): mesmo visual, sem arrastar/editar/excluir ───────
function ReadOnlyAutoItem({ name, steps, description, onRun, running, hasPdfBytes }) {
  return (
    <div className="auto-item auto-item-ro">
      <div className="auto-item-icon">{IconBoltSm}</div>
      <div className="auto-item-info">
        <span className="auto-item-title-row">
          <span className="auto-item-name">{name}</span>
          <OriginBadge origin="global" />
        </span>
        {description && <span className="auto-item-desc">{description}</span>}
        <StepTrail steps={steps} />
      </div>
      <div className="auto-item-actions">
        <button className="btn-primary" style={{ fontSize: 11, padding: '4px 10px' }}
          disabled={running || !hasPdfBytes} onClick={() => onRun(name)}>▶ Executar</button>
      </div>
    </div>
  );
}

// ── Pasta (aninhável) com drop zone ───────────────────────────────────────────
function FolderSection({
  folder, depth, count, expanded, onToggle, onDelete, onRename, onAddSub,
  onMove, onReorder, canUp, canDown, moveTargets, children, readOnly = false,
  selectable = false, isSelected = false, onSelect,
}) {
  const { isOver, setNodeRef } = useDroppable({ id: `folder:${folder.id}`, disabled: readOnly || selectable });
  return (
    <div
      ref={setNodeRef}
      className={`auto-folder-section${isOver ? ' folder-drop-over' : ''}${depth > 0 ? ' auto-folder-nested' : ''}${isSelected ? ' folder-selected' : ''}`}
      style={{ marginLeft: depth * 16 }}
    >
      <div className="auto-folder-header">
        {selectable && (
          <input type="checkbox" className="auto-folder-check" checked={isSelected}
            onChange={() => onSelect(folder.id)} title="Selecionar pasta" />
        )}
        {!readOnly && !selectable && (
          <div className="auto-folder-reorder">
            <button className="auto-folder-move" onClick={() => onReorder(folder.id, -1)} disabled={!canUp} title="Mover para cima">↑</button>
            <button className="auto-folder-move" onClick={() => onReorder(folder.id, 1)} disabled={!canDown} title="Mover para baixo">↓</button>
          </div>
        )}
        <button className="auto-folder-toggle" onClick={() => onToggle(folder.id)} title={expanded ? 'Recolher' : 'Expandir'}>
          {expanded ? '▾' : '▸'}
        </button>
        <span className="auto-folder-name" title={readOnly ? folder.name : 'Duplo clique para renomear'}
          onDoubleClick={() => !readOnly && onRename(folder.id, folder.name)}>{folder.name}</span>
        {readOnly && <OriginBadge origin="global" />}
        <span className="auto-folder-count">{count}</span>
        {!readOnly && !selectable && (
          <div className="auto-folder-tools">
            <button className="preset-icon-btn" title="Nova subpasta aqui" onClick={() => onAddSub(folder.id)}>＋</button>
            <select className="auto-folder-movesel" title="Mover esta pasta para…" value=""
              onChange={e => {
                const v = e.target.value;
                if (v !== '') onMove(folder.id, v === '__root' ? null : v);
                e.target.value = '';
              }}>
              <option value="">⇄</option>
              <option value="__root">→ Raiz</option>
              {moveTargets.map(t => <option key={t.id} value={t.id}>→ {t.label}</option>)}
            </select>
            <button className="preset-icon-btn" title="Excluir pasta (conteúdo sobe)" onClick={() => onDelete(folder.id)}><Icon name="trash" size={13} /></button>
          </div>
        )}
      </div>
      {expanded && (
        <div className={`auto-folder-body${isOver ? ' drop-active' : ''}`}>
          {children}
        </div>
      )}
    </div>
  );
}

// ── Zona "Sem pasta" (droppable) ──────────────────────────────────────────────
function UngroupedZone({ showHeader, children }) {
  const { isOver, setNodeRef } = useDroppable({ id: 'folder:ungrouped' });
  return (
    <div ref={setNodeRef} className={`auto-ungrouped${isOver ? ' folder-drop-over' : ''}`}>
      {showHeader && (
        <div className="auto-folder-header auto-ungrouped-header">
          <span className="auto-folder-name" style={{ opacity: 0.5, paddingLeft: 8 }}>Sem pasta</span>
        </div>
      )}
      {children}
    </div>
  );
}

// ── PanelModelos ──────────────────────────────────────────────────────────────
export default function PanelModelos({ state, onNewDoc, simple = false }) {
  const [section, setSection] = useState('automacoes');
  const [presetTick, setPresetTick] = useState(0);
  const [autoTick,   setAutoTick]   = useState(0);

  const [newFolderName,   setNewFolderName]   = useState('');
  const [expandedFolders, setExpandedFolders] = useState({});
  const [activeAutoId,    setActiveAutoId]    = useState(null);
  const [selMode,         setSelMode]         = useState(false);
  const [selFolders,      setSelFolders]      = useState(() => new Set());

  const [newAutoName,  setNewAutoName]  = useState('');
  const [newAutoDesc,  setNewAutoDesc]  = useState('');
  const [newAutoSteps, setNewAutoSteps] = useState([{ tool: 'nup', config: {} }]);
  const [editingAuto,  setEditingAuto]  = useState(null);

  const [running,  setRunning]  = useState(false);
  const [runMsg,   setRunMsg]   = useState('');
  const [runError, setRunError] = useState('');

  const [pending,  setPending]  = useState(null);
  const [conflict, setConflict] = useState('rename');
  const [ioResult, setIoResult] = useState(null);
  const fileRef = useRef(null);

  const refreshPresets = useCallback(() => setPresetTick(t => t + 1), []);
  const refreshAuto    = useCallback(() => setAutoTick(t => t + 1), []);

  // ── Biblioteca GLOBAL (nuvem) vs LOCAL — dois conjuntos SEPARADOS ──────────
  // GLOBAL: árvore publicada (só leitura p/ quem não é dev). LOCAL: automações
  // neste navegador (editáveis). Prefixo 'g:' isola ids globais dos locais.
  const { user, isDev } = useAuth();
  const [gTree,  setGTree]  = useState({ folders: [], automations: {} });
  const [pubMsg, setPubMsg] = useState('');
  const PFX = 'g:';

  useEffect(() => {
    let alive = true;
    fetchGlobalLibrary().then(t => { if (alive && t) setGTree(normalizeTree(t)); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTick]);

  // ── Sync das "Suas automações" na NUVEM (por usuário) ─────────────────────
  // localStorage é o cache de trabalho; quando logado, hidrata da nuvem ao
  // entrar e salva (debounce) a cada mudança. Anônimo continua 100% local.
  const hydratedFor = useRef(null);
  const saveTimer   = useRef(null);

  useEffect(() => {
    if (!user) { hydratedFor.current = null; return; }
    if (hydratedFor.current === user.id) return;
    let alive = true;
    (async () => {
      const cloud = await fetchUserLibrary(user.id);
      if (!alive) return;
      const hasCloud = cloud && (Object.keys(cloud.automations ?? {}).length || (cloud.folders ?? []).length);
      if (hasCloud) {
        // A conta é a fonte da verdade: SUBSTITUI (não mescla). Usar import aqui
        // re-gerava ids e duplicava a árvore de pastas a cada montagem.
        replaceAllAutomations(cloud);
        dedupeEmptyFolders();                     // limpa duplicatas antigas do bug
        refreshAuto();
      } else {
        const localTree = exportAutomations();    // 1ª vez: sobe o que houver local
        if (Object.keys(localTree.automations).length || localTree.folders.length) {
          saveUserLibrary(user.id, localTree);
        }
      }
      hydratedFor.current = user.id;
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  useEffect(() => {
    if (!user || hydratedFor.current !== user.id) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveUserLibrary(user.id, exportAutomations());
    }, 800);
    return () => clearTimeout(saveTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTick, user]);


  // GLOBAL (só leitura)
  const globalFolders = useMemo(() => (gTree.folders ?? []).map(f => ({
    id: PFX + f.id, name: f.name, parentId: f.parentId != null ? PFX + f.parentId : null, _global: true,
  })), [gTree]);
  const globalAutos = useMemo(() => {
    const out = {};
    for (const [name, a] of Object.entries(gTree.automations ?? {})) {
      out[name] = { ...a, folderId: a.folderId != null ? PFX + a.folderId : null, origin: 'global', _global: true };
    }
    return out;
  }, [gTree]);
  const globalAutoNames = useMemo(
    () => Object.keys(globalAutos).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [globalAutos]
  );

  // LOCAL (editável)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const localFolders   = useMemo(() => listFolders(),    [autoTick]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const localAutoNames = useMemo(() => listAutomations(), [autoTick]);

  // Agrupa nomes por pasta (id), com "ungrouped" para os sem pasta.
  const buildByFolder = (folderList, names, getFid) => {
    const map = { ungrouped: [] };
    for (const f of folderList) map[f.id] = [];
    for (const name of names) {
      const fid = getFid(name);
      if (fid && map[fid] !== undefined) map[fid].push(name);
      else map.ungrouped.push(name);
    }
    return map;
  };
  const localByFolder = useMemo(
    () => buildByFolder(localFolders, localAutoNames, n => getAutomation(n)?.folderId ?? null),
    [localFolders, localAutoNames]
  );
  const globalByFolder = useMemo(
    () => buildByFolder(globalFolders, globalAutoNames, n => globalAutos[n]?.folderId ?? null),
    [globalFolders, globalAutoNames, globalAutos]
  );

  const childrenIn = (folderList, pid) => folderList.filter(f => (f.parentId ?? null) === (pid ?? null));

  // Total de automações dentro de uma pasta, incluindo TODAS as subpastas.
  // (antes a contagem mostrava só as soltas na própria pasta → pasta que só tem
  //  subpastas aparecia como 0, sem indicar que tem conteúdo dentro).
  const countNested = (folderList, byFolder, pid) => {
    let n = byFolder[pid]?.length ?? 0;
    for (const f of childrenIn(folderList, pid)) n += countNested(folderList, byFolder, f.id);
    return n;
  };

  const hasGlobal    = globalAutoNames.length > 0 || globalFolders.length > 0;
  const totalAutos   = localAutoNames.length + globalAutoNames.length;

  // Resolve por nome (local tem prioridade), usado no Run.
  const resolveAuto = useCallback(
    name => getAutomation(name) ?? globalAutos[name] ?? null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [globalAutos, autoTick]
  );

  // ── Helpers de árvore (edição LOCAL) ──────────────────────────────────────
  const isDesc = useCallback((nodeId, ancestorId) => {
    const byId = new Map(localFolders.map(f => [f.id, f]));
    let cur = byId.get(nodeId); const seen = new Set();
    while (cur && cur.parentId != null && !seen.has(cur.id)) {
      if (cur.parentId === ancestorId) return true;
      seen.add(cur.id); cur = byId.get(cur.parentId);
    }
    return false;
  }, [localFolders]);
  const folderPath = useCallback(id => {
    const byId = new Map(localFolders.map(f => [f.id, f]));
    const parts = []; let cur = byId.get(id); const seen = new Set();
    while (cur && !seen.has(cur.id)) { parts.unshift(cur.name); seen.add(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : null; }
    return parts.join(' / ');
  }, [localFolders]);
  const moveTargetsFor = useCallback(
    id => localFolders.filter(f => f.id !== id && !isDesc(f.id, id)).map(f => ({ id: f.id, label: folderPath(f.id) })),
    [localFolders, isDesc, folderPath]
  );

  const allPresets = Object.entries(
    ['nup', 'imposicao', 'steprepeat', 'booklet', 'corte'].reduce((acc, kind) => {
      const names = listPresets(kind);
      if (names.length) acc[kind] = names;
      return acc;
    }, {})
  );

  // ── Run ───────────────────────────────────────────────────────────────────
  const handleRunAutomation = useCallback(async name => {
    if (!state?.pdfBytes) { setRunError('Abra um PDF antes de executar a automação.'); return; }
    const auto = resolveAuto(name);
    if (!auto?.steps?.length) { setRunError('Automação sem passos.'); return; }
    setRunning(true); setRunError(''); setRunMsg('Iniciando…');
    try {
      const { bytes } = await runAutomation(auto.steps, state.pdfBytes, state, msg => setRunMsg(msg));
      onNewDoc(bytes, `${(state.fileName ?? 'documento').replace(/\.pdf$/i, '')} — ${name}.pdf`);
    } catch (e) {
      setRunError('Erro: ' + (e?.message ?? e));
    } finally {
      setRunning(false); setRunMsg('');
    }
  }, [state, onNewDoc, resolveAuto]);

  // ── Publicar biblioteca global (só dev) ───────────────────────────────────
  const handlePublishGlobal = async () => {
    setPubMsg('Publicando…');
    const { error } = await saveGlobalLibrary(exportAutomations(), user?.id);
    if (error) { setPubMsg('Erro ao publicar: ' + (error.message ?? error)); return; }
    setGTree(normalizeTree(exportAutomations()));
    setPubMsg('✓ Publicado! Todos os usuários já veem estas automações.');
  };

  const handlePullGlobal = async () => {
    if (!window.confirm('Puxar a biblioteca publicada para editar? Isso SUBSTITUI as suas automações atuais pela versão publicada.')) return;
    const t = await fetchGlobalLibrary();
    if (!t) { setPubMsg('Nada publicado ainda.'); return; }
    replaceAllAutomations(t);   // substitui — mesclar re-gerava ids e duplicava pastas
    refreshAuto();
    setPubMsg('✓ Biblioteca publicada carregada para edição.');
  };

  // ── Save / edit ───────────────────────────────────────────────────────────
  const resetBuilder = () => {
    setNewAutoName(''); setNewAutoDesc(''); setNewAutoSteps([{ tool: 'nup', config: {} }]);
    setEditingAuto(null);
  };

  const handleSaveAuto = () => {
    const name = newAutoName.trim();
    if (!name || !newAutoSteps.length) return;
    saveAutomation(name, newAutoSteps, getAutomation(name)?.folderId ?? null,
      { description: newAutoDesc.trim() });
    resetBuilder(); refreshAuto();
  };

  const startEdit = name => {
    const auto = getAutomation(name);
    if (!auto) return;
    setEditingAuto(name); setNewAutoName(name);
    setNewAutoDesc(auto.description ?? ''); setNewAutoSteps(auto.steps ?? []);
    setSection('automacoes');
  };

  const handleDeleteAuto = name => {
    deleteAutomation(name);
    if (editingAuto === name) resetBuilder();
    refreshAuto();
  };

  // ── Folders (aninhadas) ───────────────────────────────────────────────────
  const handleCreateFolder = () => {
    const name = newFolderName.trim();
    if (!name) return;
    const id = createFolder(name, null);
    setNewFolderName('');
    if (id) setExpandedFolders(prev => ({ ...prev, [id]: true }));
    refreshAuto();
  };

  const handleAddSubfolder = pid => {
    const name = window.prompt('Nome da nova subpasta:');
    if (!name || !name.trim()) return;
    const id = createFolder(name.trim(), pid);
    setExpandedFolders(prev => ({ ...prev, [pid]: true, ...(id ? { [id]: true } : {}) }));
    refreshAuto();
  };

  const handleRenameFolder = (id, current) => {
    const name = window.prompt('Renomear pasta:', current);
    if (name == null || !name.trim()) return;
    renameFolder(id, name.trim()); refreshAuto();
  };

  const handleDeleteFolder = id => {
    if (!window.confirm('Excluir esta pasta? As subpastas e automações dentro dela sobem para a pasta acima.')) return;
    deleteFolder(id); refreshAuto();
  };

  const handleMoveFolder = (id, parentId) => { moveFolder(id, parentId); refreshAuto(); };
  const handleReorderFolder = (id, dir) => { reorderFolder(id, dir); refreshAuto(); };

  // ── Seleção múltipla de pastas (excluir várias de uma vez) ────────────────
  const toggleSelFolder = id =>
    setSelFolders(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const exitSelMode = () => { setSelMode(false); setSelFolders(new Set()); };

  const handleDeleteSelected = () => {
    const ids = [...selFolders];
    if (!ids.length) return;
    const withContent = ids.filter(id =>
      (localByFolder[id]?.length ?? 0) > 0 || localFolders.some(f => f.parentId === id));
    const msg = withContent.length
      ? `Excluir ${ids.length} pasta(s)? ${withContent.length} tem conteúdo — as automações e subpastas dentro SOBEM para a pasta acima (nada é apagado).`
      : `Excluir ${ids.length} pasta(s) vazia(s)?`;
    if (!window.confirm(msg)) return;
    for (const id of ids) deleteFolder(id);
    exitSelMode();
    refreshAuto();
  };

  const handleCleanEmpties = () => {
    const n = dedupeEmptyFolders();
    refreshAuto();
    window.alert(n ? `${n} pasta(s) duplicada(s) vazia(s) removida(s).` : 'Nenhuma duplicata vazia encontrada.');
  };

  // Pastas começam MINIMIZADAS por padrão (expandedFolders[id] undefined = fechada).
  const toggleFolder = id =>
    setExpandedFolders(prev => ({ ...prev, [id]: !prev[id] }));

  // ── Drag (automações → pastas) ────────────────────────────────────────────
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const handleDragEnd = useCallback(({ active, over }) => {
    setActiveAutoId(null);
    if (!over) return;
    const autoName = active.id.toString().replace(/^auto:/, '');
    const targetFolder = over.id === 'folder:ungrouped'
      ? null : over.id.toString().replace(/^folder:/, '');
    // Não permite mover para dentro de uma pasta GLOBAL (prefixo g:) — ela é
    // só leitura para quem não é dev; o dev organiza na própria árvore local.
    if (targetFolder && targetFolder.startsWith('g:')) return;
    setAutomationFolder(autoName, targetFolder);
    refreshAuto();
  }, [refreshAuto]);

  // ── Modo rápido (Um clique): duas seções — Globais e Suas — só leitura ────
  if (simple) {
    const hasPdf = !!state?.pdfBytes;

    const renderSimpleItem = (name, auto) => (
      <div key={(auto?._global ? 'g:' : '') + name} className="auto-simple-item">
        <div className="auto-item-icon">{IconBoltSm}</div>
        <div className="auto-simple-info">
          <span className="auto-item-title-row">
            <span className="auto-item-name">{name}</span>
            <OriginBadge origin={auto?.origin} />
          </span>
          {auto?.description && <span className="auto-item-desc">{auto.description}</span>}
          <StepTrail steps={auto?.steps} />
        </div>
        <button
          className="btn-primary"
          style={{ fontSize: 12, padding: '7px 14px', flexShrink: 0, whiteSpace: 'nowrap' }}
          disabled={running || !hasPdf}
          onClick={() => handleRunAutomation(name)}
        >
          ▶ Executar
        </button>
      </div>
    );

    // Árvore só-leitura para um conjunto (folders + agrupamento + resolvedor).
    const makeSimpleTree = (folderList, byFolder, getAuto) => {
      const folderHasAutos = folder =>
        (byFolder[folder.id]?.length > 0) || childrenIn(folderList, folder.id).some(folderHasAutos);
      const node = (folder, depth) => {
        if (!folderHasAutos(folder)) return null;
        const items = byFolder[folder.id] ?? [];
        const subs  = childrenIn(folderList, folder.id).filter(folderHasAutos);
        const isExpanded = expandedFolders[folder.id] === true;
        return (
          <div key={folder.id} className="auto-quick-folder" style={{ marginLeft: depth * 14 }}>
            <button className="auto-quick-folder-head" onClick={() => toggleFolder(folder.id)}>
              <span className="auto-quick-folder-caret">{isExpanded ? '▾' : '▸'}</span>
              <span className="auto-quick-folder-name">{folder.name}</span>
              <span className="auto-folder-count">{countNested(folderList, byFolder, folder.id)}</span>
            </button>
            {isExpanded && (
              <div className="auto-quick-folder-body">
                {subs.map(sf => node(sf, depth + 1))}
                {items.map(n => renderSimpleItem(n, getAuto(n)))}
              </div>
            )}
          </div>
        );
      };
      return (
        <div className="auto-simple-list">
          {childrenIn(folderList, null).map(f => node(f, 0))}
          {(byFolder['ungrouped'] ?? []).map(n => renderSimpleItem(n, getAuto(n)))}
        </div>
      );
    };

    return (
      <div className="panel-content">
        <div className="quick-panel-header">
          <div className="quick-panel-icon">{IconBolt}</div>
          <div>
            <div className="quick-panel-title">Um clique</div>
            <div className="quick-panel-sub">Aplique sequências de ferramentas instantaneamente</div>
          </div>
        </div>

        {running && (
          <div className="auto-running">
            <div className="nup-spin" style={{ width: 14, height: 14 }} />
            <span>{runMsg || 'Executando…'}</span>
          </div>
        )}
        {runError && <p className="auto-error">{runError}</p>}

        {totalAutos === 0 ? (
          <div className="auto-simple-empty">
            <div className="auto-simple-empty-icon">
              <svg width="24" height="24" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                <path d="M10.5 2L4 10h5.5L8 17l8.5-9.5H11L13 2z"/>
              </svg>
            </div>
            <p style={{ fontWeight: 600, fontSize: 13, color: 'var(--fg)', marginBottom: 6 }}>
              Nenhuma automação ainda
            </p>
            <p>
              Crie sua primeira na aba <strong>Ferramentas</strong> — escolha os passos, dê um nome e salve.
              Ela aparecerá aqui pronta para usar.
            </p>
          </div>
        ) : (
          <>
            {hasGlobal && (
              <div className="auto-simple-group">
                <div className="auto-simple-group-head">
                  <span>Globais</span><OriginBadge origin="global" />
                </div>
                {makeSimpleTree(globalFolders, globalByFolder, n => globalAutos[n])}
              </div>
            )}
            {localAutoNames.length > 0 && (
              <div className="auto-simple-group">
                <div className="auto-simple-group-head">
                  <span>Suas</span><OriginBadge origin="private" />
                </div>
                {makeSimpleTree(localFolders, localByFolder, n => getAutomation(n))}
              </div>
            )}
          </>
        )}

        <div className="panel-divider" />
        <p style={{ fontSize: 11, color: 'var(--muted-2)', lineHeight: 1.55 }}>
          Para criar, editar ou organizar automações, mude para <strong>Ferramentas</strong> no topo da página.
        </p>
      </div>
    );
  }

  // ── Import/export ─────────────────────────────────────────────────────────
  const handleExportAll = () => {
    const payload = {
      format: 'pdfall-export',
      version: 1,
      exportedAt: new Date().toISOString(),
      presets: exportPresets().tools ?? {},
      automations: exportAutomations(),
    };
    downloadJSON(payload, 'pdfall-dados.json');
  };

  const handleFile = async e => {
    const file = e.target.files?.[0];
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      console.log('[PDFall import] formato detectado:', payload?.format, '| chaves:', Object.keys(payload ?? {}));
      if (!isValidExport(payload)) {
        console.warn('[PDFall import] rejeitado — formato desconhecido');
        setIoResult({ error: 'Arquivo inválido. Certifique-se de usar um arquivo exportado pelo PDFall.' });
        return;
      }
      setPending({ payload, summary: summarizeExport(payload) });
      setIoResult(null);
    } catch (err) {
      console.error('[PDFall import] erro ao ler arquivo:', err);
      setIoResult({ error: 'Não foi possível ler o arquivo. Verifique se é um JSON válido.' });
    }
  };

  const confirmImport = () => {
    const p = pending.payload;
    let stat = { added: 0, overwritten: 0, renamed: 0, skipped: 0 };

    // Extrair presets (formato novo ou legado)
    const toolsMap = p.presets ?? (p.format === 'pdfall-presets' ? p.tools : null);
    if (toolsMap && typeof toolsMap === 'object' && Object.keys(toolsMap).length > 0) {
      const ps = importPresets({ format: 'pdfall-presets', version: 1, tools: toolsMap }, conflict);
      stat.added      += ps.added;
      stat.overwritten += ps.overwritten ?? 0;
      stat.renamed    += ps.renamed;
      stat.skipped    += ps.skipped;
    }

    // Extrair automações (formato combinado ou dump direto do automationStore)
    const autoData = p.automations;
    if (autoData && typeof autoData === 'object') {
      const as = importAutomations(autoData, conflict);
      stat.added   += as.added;
      stat.renamed += as.renamed;
      stat.skipped += as.skipped;
    }

    setIoResult({ stat }); setPending(null); refreshPresets(); refreshAuto();
  };

  const activeAutoName = activeAutoId ? activeAutoId.toString().replace(/^auto:/, '') : null;

  // Item LOCAL (editável, arrastável).
  const renderLocalItem = name => {
    const auto = getAutomation(name);
    return (
      <DraggableAutoItem key={name} name={name} steps={auto?.steps ?? []}
        description={auto?.description} origin={auto?.origin}
        onRun={handleRunAutomation} onEdit={startEdit} onDelete={handleDeleteAuto}
        running={running} hasPdfBytes={!!state?.pdfBytes}
        editable
      />
    );
  };

  // Item GLOBAL (só leitura).
  const renderGlobalItem = name => {
    const auto = globalAutos[name];
    return (
      <ReadOnlyAutoItem key={'g:' + name} name={name} steps={auto?.steps ?? []}
        description={auto?.description}
        onRun={handleRunAutomation} running={running} hasPdfBytes={!!state?.pdfBytes}
      />
    );
  };

  // Árvore LOCAL editável (dnd, pastas com controles).
  const renderFolderNode = (folder, depth, siblings, idx) => {
    const items = localByFolder[folder.id] ?? [];
    const subs  = childrenIn(localFolders, folder.id);
    const isExpanded = expandedFolders[folder.id] === true;
    return (
      <FolderSection
        key={folder.id}
        folder={folder}
        depth={depth}
        count={countNested(localFolders, localByFolder, folder.id)}
        expanded={isExpanded}
        onToggle={toggleFolder}
        onDelete={handleDeleteFolder}
        onRename={handleRenameFolder}
        onAddSub={handleAddSubfolder}
        onMove={handleMoveFolder}
        onReorder={handleReorderFolder}
        canUp={idx > 0}
        canDown={idx < siblings.length - 1}
        moveTargets={moveTargetsFor(folder.id)}
        selectable={selMode}
        isSelected={selFolders.has(folder.id)}
        onSelect={toggleSelFolder}
      >
        {subs.map((sf, i) => renderFolderNode(sf, depth + 1, subs, i))}
        {items.length === 0 && subs.length === 0
          ? <div className="auto-folder-empty">Arraste automações para cá ou crie uma subpasta</div>
          : items.map(renderLocalItem)}
      </FolderSection>
    );
  };

  // Árvore GLOBAL só-leitura (colapsável, sem dnd/controles).
  const renderGlobalNode = (folder, depth) => {
    const items = globalByFolder[folder.id] ?? [];
    const subs  = childrenIn(globalFolders, folder.id);
    const isExpanded = expandedFolders[folder.id] === true;
    return (
      <div key={folder.id} className="auto-quick-folder" style={{ marginLeft: depth * 14 }}>
        <button className="auto-quick-folder-head" onClick={() => toggleFolder(folder.id)}>
          <span className="auto-quick-folder-caret">{isExpanded ? '▾' : '▸'}</span>
          <span className="auto-quick-folder-name">{folder.name}</span>
          <span className="auto-folder-count">{countNested(globalFolders, globalByFolder, folder.id)}</span>
        </button>
        {isExpanded && (
          <div className="auto-quick-folder-body">
            {subs.map(sf => renderGlobalNode(sf, depth + 1))}
            {items.map(renderGlobalItem)}
          </div>
        )}
      </div>
    );
  };

  const SECTIONS = [
    { id: 'automacoes', label: 'Automações'           },
    { id: 'modelos',    label: 'Meus modelos'        },
    { id: 'transfer',   label: 'Importar / Exportar' },
  ];

  return (
    <div className="panel-content">
      <div className="modelos-section-tabs">
        {SECTIONS.map(s => (
          <button key={s.id} className={`modelos-section-btn${section === s.id ? ' active' : ''}`}
            onClick={() => setSection(s.id)}>{s.label}</button>
        ))}
      </div>

      {/* ── Meus modelos ──────────────────────────────────────────────────── */}
      {section === 'modelos' && (
        <div>
          {allPresets.length === 0 ? (
            <div className="modelos-empty">
              <p>Nenhum modelo salvo ainda.</p>
              <p style={{ fontSize: 11, color: 'var(--muted-2)', marginTop: 4 }}>
                Salve configurações em cada ferramenta usando a seção "Meus modelos".
              </p>
            </div>
          ) : allPresets.map(([kind, names]) => (
            <div key={kind} className="modelos-group">
              <div className="modelos-group-title">{TOOL_LABELS[kind] ?? kind}</div>
              {names.map(name => (
                <div key={name} className="modelos-item">
                  <span className="modelos-item-name">{name}</span>
                  <button className="preset-icon-btn" title="Excluir modelo"
                    onClick={() => { deletePreset(kind, name); refreshPresets(); }}><Icon name="trash" size={13} /></button>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* ── Automações ────────────────────────────────────────────────────── */}
      {section === 'automacoes' && (
        <div>
          {running && (
            <div className="auto-running">
              <div className="nup-spin" style={{ width: 14, height: 14 }} />
              <span>{runMsg || 'Executando…'}</span>
            </div>
          )}
          {runError && <p className="auto-error">{runError}</p>}

          {/* ═══ Seção 1: AUTOMAÇÕES GLOBAIS (compartilhadas) ═══ */}
          <section className="auto-group">
            <div className="auto-group-head">
              <span className="auto-group-title">Automações globais</span>
              <OriginBadge origin="global" />
              <span className="auto-group-hint">todos os usuários veem</span>
            </div>

            {isDev && (
              <div className="auto-publish">
                <p className="auto-publish-desc">
                  Publique <strong>suas automações</strong> (abaixo) para todos — inclusive sem login — verem aqui e no Um clique.
                </p>
                <div className="auto-publish-actions">
                  <button className="btn-primary" style={{ fontSize: 11 }} onClick={handlePublishGlobal}>
                    ⇧ Publicar para todos
                  </button>
                  <button className="btn" style={{ fontSize: 11 }} onClick={handlePullGlobal}>
                    ⇩ Puxar publicada
                  </button>
                </div>
                {pubMsg && <p className="auto-publish-msg">{pubMsg}</p>}
              </div>
            )}

            {hasGlobal ? (
              <div className="auto-ro-list">
                {childrenIn(globalFolders, null).map(f => renderGlobalNode(f, 0))}
                {(globalByFolder['ungrouped'] ?? []).map(renderGlobalItem)}
              </div>
            ) : (
              <p className="auto-group-empty">
                {isDev
                  ? 'Nada publicado ainda. Organize suas automações abaixo e clique em “Publicar para todos”.'
                  : 'Nenhuma automação global no momento.'}
              </p>
            )}
          </section>

          {/* ═══ Seção 2: SUAS AUTOMAÇÕES (locais, editáveis) ═══ */}
          <section className="auto-group">
            <div className="auto-group-head">
              <span className="auto-group-title">Suas automações</span>
              <OriginBadge origin="private" />
              <span className="auto-group-hint">só neste navegador</span>
            </div>

            {/* Criar pasta + seleção múltipla */}
            {selMode ? (
              <div className="auto-selbar">
                <span className="auto-selbar-count">{selFolders.size} selecionada(s)</span>
                <button className="btn" style={{ fontSize: 11 }}
                  onClick={() => setSelFolders(new Set(localFolders.map(f => f.id)))}>Todas</button>
                <button className="btn" style={{ fontSize: 11 }} onClick={() => setSelFolders(new Set())}>Nenhuma</button>
                <button className="auto-selbar-del" disabled={!selFolders.size} onClick={handleDeleteSelected}>
                  <Icon name="trash" size={13} /> Excluir ({selFolders.size})
                </button>
                <button className="btn" style={{ fontSize: 11 }} onClick={exitSelMode}>Cancelar</button>
              </div>
            ) : (
              <>
                <div className="auto-folder-create">
                  <input className="preset-name-input" style={{ flex: 1 }}
                    placeholder="Nome da nova pasta…"
                    value={newFolderName}
                    onChange={e => setNewFolderName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder(); }}
                  />
                  <button className="btn" style={{ fontSize: 11, whiteSpace: 'nowrap' }}
                    onClick={handleCreateFolder}>+ Pasta</button>
                </div>
                {localFolders.length > 0 && (
                  <div className="auto-folder-actions">
                    <button className="btn" style={{ fontSize: 11 }} onClick={() => setSelMode(true)}>
                      <Icon name="checkSquare" size={13} /> Selecionar pastas
                    </button>
                    <button className="btn" style={{ fontSize: 11 }} onClick={handleCleanEmpties}
                      title="Remove pastas vazias com nome repetido no mesmo nível">
                      <Icon name="broom" size={13} /> Limpar duplicadas vazias
                    </button>
                  </div>
                )}
              </>
            )}

            <DndContext
              sensors={sensors}
              onDragStart={e => setActiveAutoId(e.active.id)}
              onDragEnd={handleDragEnd}
            >
              {childrenIn(localFolders, null).map((f, i) => renderFolderNode(f, 0, childrenIn(localFolders, null), i))}

              <UngroupedZone showHeader={localFolders.length > 0}>
                {localByFolder['ungrouped']?.length > 0
                  ? localByFolder['ungrouped'].map(renderLocalItem)
                  : localAutoNames.length === 0 && (
                      <p style={{ fontSize: 11.5, color: 'var(--muted)', padding: '4px 0' }}>
                        Nenhuma automação sua ainda. Crie uma abaixo.
                      </p>
                    )
                }
              </UngroupedZone>

              <DragOverlay>
                {activeAutoName && (
                  <div className="auto-item" style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.3)', cursor: 'grabbing' }}>
                    <div className="auto-drag-handle">{IconDrag}</div>
                    <div className="auto-item-info">
                      <span className="auto-item-name">{activeAutoName}</span>
                    </div>
                  </div>
                )}
              </DragOverlay>
            </DndContext>

          <div className="panel-divider" />

          {/* Builder */}
          <div className="panel-section-title">
            {editingAuto ? `Editando: ${editingAuto}` : 'Nova automação'}
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <input className="preset-name-input" style={{ flex: 1 }}
              placeholder="Nome da automação"
              value={newAutoName}
              onChange={e => setNewAutoName(e.target.value)}
            />
            {editingAuto && (
              <button className="btn" style={{ fontSize: 11 }} onClick={resetBuilder}>Cancelar</button>
            )}
          </div>
          <input className="preset-name-input" style={{ width: '100%', marginBottom: 10 }}
            placeholder="Descrição breve (opcional) — ex.: Cartão 9×5 cm com sangria e marcas"
            value={newAutoDesc}
            onChange={e => setNewAutoDesc(e.target.value)}
            maxLength={120}
          />

          <div className="auto-steps-list">
            {newAutoSteps.map((step, idx) => (
              <StepEditor key={idx} step={step} idx={idx}
                onChange={updated => setNewAutoSteps(prev => prev.map((s, i) => i === idx ? updated : s))}
                onRemove={() => setNewAutoSteps(prev => prev.filter((_, i) => i !== idx))}
              />
            ))}
          </div>

          <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
            <button className="btn" style={{ fontSize: 11 }}
              onClick={() => setNewAutoSteps(prev => [...prev, { tool: 'nup', config: {} }])}>
              + Adicionar passo
            </button>
            <button className="btn-primary" style={{ fontSize: 11, marginLeft: 'auto' }}
              disabled={!newAutoName.trim() || !newAutoSteps.length}
              onClick={handleSaveAuto}>
              Salvar automação
            </button>
          </div>

          <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 8, lineHeight: 1.5 }}>
            A automação processa o PDF aberto em sequência, do passo 1 ao último, gerando um novo documento.
          </p>
          </section>
        </div>
      )}

      {/* ── Importar / Exportar ───────────────────────────────────────────── */}
      {section === 'transfer' && (
        <div>
          <div className="transfer-card">
            <div className="transfer-card-icon">⇩</div>
            <div className="transfer-card-body">
              <div className="panel-section-title" style={{ marginBottom: 6 }}>Exportar modelos</div>
              <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10, lineHeight: 1.5 }}>
                Salva todos os modelos num arquivo .json para backup ou para usar em outro computador.
              </p>
              <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }}
                onClick={handleExportAll}>Exportar todos os modelos</button>
            </div>
          </div>

          <div className="panel-divider" />

          <div className="transfer-card">
            <div className="transfer-card-icon">⇧</div>
            <div className="transfer-card-body">
              <div className="panel-section-title" style={{ marginBottom: 6 }}>Importar modelos</div>
              <p style={{ fontSize: 11, color: 'var(--muted)', marginBottom: 10, lineHeight: 1.5 }}>
                Carrega um arquivo .json de modelos exportado anteriormente.
              </p>
              <input ref={fileRef} type="file" accept="application/json,.json"
                style={{ display: 'none' }} onChange={handleFile} />
              <button className="btn" style={{ width: '100%' }}
                onClick={() => fileRef.current?.click()}>Escolher arquivo…</button>

              {pending && (
                <div className="transfer-pending">
                  <p style={{ fontSize: 12, marginBottom: 8 }}>
                    Arquivo contém <strong>{pending.summary.total + (pending.summary.autoCount ?? 0)}</strong> item(s):
                  </p>
                  <ul style={{ fontSize: 11.5, color: 'var(--muted)', margin: '0 0 10px', paddingLeft: 16 }}>
                    {(pending.summary.autoCount ?? 0) > 0 && (
                      <li>Automações: {pending.summary.autoCount}</li>
                    )}
                    {pending.summary.perTool.map(t => (
                      <li key={t.kind}>{TOOL_LABELS[t.kind] ?? t.kind}: {t.count}</li>
                    ))}
                  </ul>
                  <div className="panel-section-title" style={{ marginBottom: 6 }}>Se o nome já existir</div>
                  <div className="imp-rot-group" style={{ marginBottom: 10 }}>
                    {[['rename','Manter os dois'],['overwrite','Substituir'],['skip','Pular']].map(([v, l]) => (
                      <button key={v} className={`imp-rot-btn${conflict === v ? ' active' : ''}`}
                        onClick={() => setConflict(v)}>{l}</button>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    <button className="btn" onClick={() => setPending(null)}>Cancelar</button>
                    <button className="btn-primary" onClick={confirmImport}>Importar</button>
                  </div>
                </div>
              )}
              {ioResult?.error && <p className="auto-error" style={{ marginTop: 8 }}>⚠ {ioResult.error}</p>}
              {ioResult?.stat && (
                <p style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 8 }}>
                  ✓ {ioResult.stat.added} importado(s){ioResult.stat.renamed ? `, ${ioResult.stat.renamed} renomeado(s)` : ''}{ioResult.stat.overwritten ? `, ${ioResult.stat.overwritten} substituído(s)` : ''}{ioResult.stat.skipped ? `, ${ioResult.stat.skipped} pulado(s)` : ''}.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
