/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useCallback, useRef } from 'react';
import {
  DndContext, closestCenter,
  PointerSensor, useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy, arrayMove,
} from '@dnd-kit/sortable';
import { fileToItem, combineItems } from '../../utils/combineFiles.js';
import { SortableFileItem } from '../SortableFileItem.jsx';

export default function PanelCombinar({ onNewDoc }) {
  const [items,     setItems]     = useState([]);
  const [adding,    setAdding]    = useState(false);
  const [combining, setCombining] = useState(false);
  const [error,     setError]     = useState(null);
  const fileInputRef = useRef(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const handleAddFiles = useCallback(async fileList => {
    setAdding(true);
    setError(null);
    try {
      const newItems = [];
      for (const file of fileList) {
        const item = await fileToItem(file);
        newItems.push(item);
      }
      setItems(prev => [...prev, ...newItems]);
    } catch (e) {
      console.error('[PDFall Combinar] Erro:', e);
      setError('Erro ao processar arquivo: ' + (e?.message ?? e));
    } finally {
      setAdding(false);
    }
  }, []);

  const handleRemove = useCallback(id => {
    setItems(prev => prev.filter(it => it.id !== id));
  }, []);

  const handleDragEnd = useCallback(({ active, over }) => {
    if (!over || active.id === over.id) return;
    setItems(prev => {
      const oldIdx = prev.findIndex(it => it.id === active.id);
      const newIdx = prev.findIndex(it => it.id === over.id);
      return arrayMove(prev, oldIdx, newIdx);
    });
  }, []);

  const handleCombine = useCallback(async () => {
    if (items.length === 0) return;
    setCombining(true);
    setError(null);
    try {
      const bytes    = await combineItems(items);
      const baseName = items.length === 1
        ? items[0].fileName.replace(/\.[^.]+$/, '')
        : items.map(it => it.fileName.replace(/\.[^.]+$/, '')).join('+').slice(0, 60);
      onNewDoc?.(bytes, `${baseName}_combinado.pdf`);
    } catch (e) {
      console.error('[PDFall Combinar] Erro ao gerar PDF:', e);
      setError('Erro ao combinar: ' + (e?.message ?? e));
    } finally {
      setCombining(false);
    }
  }, [items, onNewDoc]);

  const totalPages = items.reduce((s, it) => s + it.pageCount, 0);

  return (
    <div className="panel-content" id="panel-combinar">
      <div className="panel-section-title">Combinar arquivos</div>
      <p style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>
        Adicione PDFs e imagens (PNG/JPG) para gerar um único documento. Arraste para reordenar.
      </p>

      <button
        className="combine-add-btn"
        onClick={() => fileInputRef.current?.click()}
        disabled={adding}
      >
        {adding ? 'Carregando…' : '+ Adicionar arquivos'}
      </button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.jpg,.jpeg,.png"
        multiple
        style={{ display: 'none' }}
        onChange={e => {
          if (e.target.files?.length) handleAddFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />

      {error && <div className="combine-error">{error}</div>}

      {items.length === 0 && !adding && (
        <div className="combine-empty">Nenhum arquivo adicionado.</div>
      )}

      {items.length > 0 && (
        <>
          <div className="combine-summary">
            {items.length} arquivo(s) · {totalPages} página(s) no total
          </div>

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map(it => it.id)} strategy={verticalListSortingStrategy}>
              <div className="combine-list">
                {items.map(item => (
                  <SortableFileItem key={item.id} item={item} onRemove={handleRemove} />
                ))}
              </div>
            </SortableContext>
          </DndContext>

          <button
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center', marginTop: 4 }}
            onClick={handleCombine}
            disabled={combining}
          >
            {combining ? 'Combinando…' : `Combinar ${totalPages} página(s) →`}
          </button>
        </>
      )}
    </div>
  );
}
