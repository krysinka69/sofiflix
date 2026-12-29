import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { messages, type Note } from '@/lib/toast';

/** Leaves when its line has run out, which waits while it is pointed at or focused. */
function Message({ note }: { note: Note }) {
  const [held, setHeld] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (held || leaving) return;
    const timer = setTimeout(() => setLeaving(true), note.duration);
    return () => clearTimeout(timer);
  }, [held, leaving, note]);
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => messages.remove(note.id), 260);
    return () => clearTimeout(timer);
  }, [leaving, note.id]);
  return (
    <div
      role={note.tone === 'problem' ? 'alert' : 'status'} data-tone={note.tone} data-leaving={leaving || undefined} className="message"
      onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}
      // An open dialog closes when something outside it is pressed. This is not outside.
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="message-text flex min-w-0 grow flex-wrap items-center gap-x-4 gap-y-1">
        <i aria-hidden className="h-[3px] w-6 shrink-0 bg-(--edge)" />
        <p className="display min-w-0 text-lg leading-6">{note.text}</p>
        {note.detail && <p className="min-w-0 text-[15px] leading-snug text-soft wrap-anywhere max-sm:basis-full">{note.detail}</p>}
      </div>
      {note.action && <button type="button" onClick={() => { note.action!.onClick(); setLeaving(true); }} className="caps h-9 shrink-0 border border-field px-4 transition hover:border-ink hover:bg-ink hover:text-ground">{note.action.label}</button>}
      <button type="button" aria-label="Dismiss" onClick={() => setLeaving(true)} className="grid size-10 shrink-0 place-items-center text-soft hover:text-ink"><X className="size-4.5" /></button>
      <i key={String(held)} aria-hidden className="message-line" style={held ? { animation: 'none' } : { animationDuration: `${note.duration}ms` }} />
    </div>
  );
}

/** Messages come out from under the top bar and look like a part of it. */
export function Messages() {
  const notes = useSyncExternalStore(messages.subscribe, messages.current);
  const box = useRef<HTMLDivElement>(null);
  // As a popover, they are seen above dialogs and above a film in full screen. Opening it again puts it on top of what opened since.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element?.showPopover) return;
    if (element.matches(':popover-open')) element.hidePopover();
    if (notes.length) element.showPopover();
  }, [notes]);
  return <div ref={box} popover="manual" className="messages">{notes.map((note) => <Message key={note.id} note={note} />)}</div>;
}
