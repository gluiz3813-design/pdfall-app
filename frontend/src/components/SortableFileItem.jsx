/* PDFall — © 2026 Dayall. Todos os direitos reservados. */
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const IconDrag = (
  <svg width="10" height="14" viewBox="0 0 10 14" fill="none">
    <circle cx="3" cy="3"  r="1.4" fill="currentColor"/>
    <circle cx="7" cy="3"  r="1.4" fill="currentColor"/>
    <circle cx="3" cy="7"  r="1.4" fill="currentColor"/>
    <circle cx="7" cy="7"  r="1.4" fill="currentColor"/>
    <circle cx="3" cy="11" r="1.4" fill="currentColor"/>
    <circle cx="7" cy="11" r="1.4" fill="currentColor"/>
  </svg>
);

export function SortableFileItem({ item, onRemove }) {
  const {
    attributes, listeners, setNodeRef,
    transform, transition, isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform:  CSS.Transform.toString(transform),
    transition: isDragging ? undefined : transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`combine-item${isDragging ? ' dragging' : ''}`}
    >
      <div className="combine-drag-handle" {...attributes} {...listeners} title="Arraste para reordenar">
        {IconDrag}
      </div>
      <div className="combine-thumb-wrap">
        {item.thumbUrl
          ? <img className="combine-thumb" src={item.thumbUrl} alt="" />
          : <div className="combine-thumb-placeholder" />
        }
      </div>
      <div className="combine-info">
        <div className="combine-filename" title={item.fileName}>{item.fileName}</div>
        <div className="combine-meta">
          <span className="combine-badge">{item.fileType === 'image' ? 'IMG' : 'PDF'}</span>
          <span>{item.pageCount} {item.pageCount === 1 ? 'pág.' : 'págs.'}</span>
        </div>
      </div>
      {onRemove && (
        <button className="combine-remove" onClick={() => onRemove(item.id)} title="Remover">×</button>
      )}
    </div>
  );
}
