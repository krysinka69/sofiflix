import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent, type UniqueIdentifier } from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SortableListProps<T> {
  items: readonly T[];
  idOf: (item: T) => string;
  /** How the item is called when it is read aloud. */
  nameOf: (item: T) => string;
  onMove: (items: T[]) => void;
  /** "chips" wrap onto several lines. */
  layout?: 'list' | 'chips';
  className?: string;
  /** Put `handle` wherever the item should be picked up. */
  children: (item: T, handle: ReactNode, index: number) => ReactNode;
}

function Item({ id, name, compact, children }: { id: string; name: string; compact: boolean; children: (handle: ReactNode) => ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const handle = (
    <button
      type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${name}`}
      className={cn('grid shrink-0 cursor-grab touch-none place-items-center text-faint transition hover:text-ink active:cursor-grabbing', compact ? 'h-8 w-5' : 'h-10 w-7')}
    >
      <GripVertical aria-hidden className={compact ? 'size-3.5' : 'size-5'} />
    </button>
  );
  return <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={cn('relative', isDragging && 'z-10 shadow-2xl')}>{children(handle)}</li>;
}

/** A list that is put in order by dragging, or with the keyboard: Space, arrows, Space. */
export function SortableList<T>({ items, idOf, nameOf, onMove, layout = 'list', className, children }: SortableListProps<T>) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const ids = items.map(idOf);
  const indexOf = (id: UniqueIdentifier) => ids.indexOf(String(id));
  const name = (id: UniqueIdentifier) => { const item = items[indexOf(id)]; return item === undefined ? '' : nameOf(item); };
  const place = (id: UniqueIdentifier) => `${indexOf(id) + 1} of ${ids.length}`;
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${name(active.id)}, ${place(active.id)}.`, onDragOver: ({ active, over }) => (over ? `${name(active.id)} is now ${place(over.id)}.` : undefined),
    onDragEnd: ({ active, over }) => (over ? `${name(active.id)} was put down as ${place(over.id)}.` : `${name(active.id)} was put back.`), onDragCancel: ({ active }) => `${name(active.id)} was put back.`,
  };
  const end = ({ active, over }: DragEndEvent) => { if (over && active.id !== over.id) onMove(arrayMove([...items], indexOf(active.id), indexOf(over.id))); };
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={end} accessibility={{ announcements, screenReaderInstructions: { draggable: 'Press Space to pick this up, the arrow keys to move it, and Space again to put it down. Escape cancels.' } }}>
      <SortableContext items={ids} strategy={layout === 'chips' ? rectSortingStrategy : verticalListSortingStrategy}>
        <ul className={cn(layout === 'chips' ? 'flex flex-wrap gap-1.5' : '-space-y-px', className)}>
          {items.map((item, index) => <Item key={ids[index]} id={ids[index]!} name={nameOf(item)} compact={layout === 'chips'}>{(handle) => children(item, handle, index)}</Item>)}
        </ul>
      </SortableContext>
    </DndContext>
  );
}
