/* Short messages. They are shown by <Messages>, one at a time, except that a problem stays until it was seen. */
export interface Note {
  id: number;
  text: string;
  detail?: string | undefined;
  tone: 'plain' | 'good' | 'problem';
  /** Milliseconds on screen. */
  duration: number;
  action?: { label: string; onClick: () => void } | undefined;
  /** A later message with the same key takes this one's place. */
  key?: string | undefined;
}
type Options = Partial<Pick<Note, 'detail' | 'duration' | 'action' | 'key'>>;

let notes: Note[] = [];
let next = 0;
const listeners = new Set<() => void>();
const show = (list: Note[]) => { notes = list; listeners.forEach((listener) => listener()); };

const add = (tone: Note['tone'], usual: number) => (text: string, options: Options = {}) => {
  const note: Note = { id: (next += 1), text, tone, duration: options.action ? Math.max(usual, 6000) : usual, ...options };
  const waiting = notes.filter((other) => other.tone === 'problem' && other.detail !== note.detail && (note.key === undefined || other.key !== note.key));
  show([...waiting.slice(-1), note]);
};

const problem = add('problem', 9000);
export const toast = Object.assign(add('plain', 3500), {
  success: add('good', 5000),
  /** Takes the reason. */
  error: (reason: string, options: Options = {}) => problem('That did not work', { ...options, detail: reason }),
  dismiss: (key: string) => { if (notes.some((note) => note.key === key)) show(notes.filter((note) => note.key !== key)); },
});

export const messages = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  current: () => notes,
  remove: (id: number) => show(notes.filter((note) => note.id !== id)),
};
