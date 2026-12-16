/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useState, useCallback } from 'react';
import {
  DndContext, closestCenter,
  PointerSensor, useSensor, useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy, arrayMove,
} from '@dnd-kit/sortable';
import { SortableFileItem } from './SortableFileItem.jsx';

export default function MultiFileModal({ items: initialItems, onOpenSeparately, onCombine, onCancel }) {
  const [items, setItems] = useState(initialItems);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const handleDragEnd = useCallback(({ active, over }) => {
    if (!over || active.id === over.id) return;
    setItems(prev => {
      const oldIdx = prev.findIndex(it => it.id === active.id);
      const newIdx = prev.findIndex(it => it.id === over.id);
      return arrayMove(prev, oldIdx, newIdx);
    });
  }, []);

  const handleRemove = useCallback(id => {
    setItems(prev => prev.filter(it => it.id !== id));
  }, []);

  const totalPages = items.reduce((s, it) => s + it.pageCount, 0);
  const canAct = items.length > 0;

  return (
    <div className="overlay open">
      <div className="modal multifile-modal">
        <div className="corner" />
        <h3>Múltiplos arquivos</h3>
        <p className="sub">
          {items.length} arquivo(s) · {totalPages} página(s). Reordene arrastando e escolha como abrir.
        </p>

        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={items.map(it => it.id)} strategy={verticalListSortingStrategy}>
            <div className="multifile-list">
              {items.map(item => (
                <SortableFileItem key={item.id} item={item} onRemove={items.length > 1 ? handleRemove : null} />
              ))}
            </div>
          </SortableContext>
        </DndContext>

        <div className="modal-actions multifile-actions">
          <button className="btn" onClick={onCancel}>Cancelar</button>
          <button
            className="btn"
            onClick={() => onOpenSeparately(items)}
            disabled={!canAct}
          >
            Abrir separadamente
          </button>
          <button
            className="btn primary"
            onClick={() => onCombine(items)}
            disabled={!canAct}
          >
            Combinar num só →
          </button>
        </div>
      </div>
    </div>
  );
}
