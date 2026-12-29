import type { SubtitleSearch, SubtitleStyle } from '@sofiflix/shared';
import { Check, FileUp, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Spinner } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { cn, formatClock } from '@/lib/utils';
import { rowsOf } from './lines';
import { useShown } from './subtitle-layer';
import { Row, Stepper, StyleEditor } from './subtitle-style';
import { formatDelay, preferred, type SubtitleChoice, type Subtitles } from './use-subtitles';

/** The search of the add-ons, which runs while the film plays. */
export interface SubtitleLookup { data: SubtitleSearch | undefined; error: Error | null; isFetching: boolean; refetch: () => unknown }

/** Who was asked and what they had, so that an empty list explains itself. */
function Asked({ lookup, empty }: { lookup: SubtitleLookup; empty: boolean }) {
  const { data, error, isFetching, refetch } = lookup;
  if (isFetching) return <p className="flex items-center gap-2.5 px-3.5 py-4 text-sm text-faint"><Spinner className="size-4" label="Searching" />Asking your add-ons</p>;
  const asked = data?.asked ?? [];
  if (!empty && asked.every(({ found }) => found > 0)) return null;
  return (
    <div className="px-3.5 py-4 text-sm leading-relaxed text-faint">
      {error && <p>{error.message}</p>}
      {!error && !asked.length && <p>None of your add-ons brings subtitles. You can get one under Engine, Marketplace.</p>}
      {asked.map(({ name, found, problem }) => <p key={name}><span className="text-soft">{name}:</span> {problem ?? (found ? `${found} found` : 'found none')}</p>)}
      <Button size="sm" className="mt-3" onClick={() => void refetch()}><RotateCcw />Look again</Button>
    </div>
  );
}

type Part = 'languages' | 'list' | 'style';
const LAST = ['Unknown language', 'Your files'];

const Option = ({ chosen, onClick, children, className }: { chosen: boolean; onClick: () => void; children: ReactNode; className?: string }) => (
  <button type="button" aria-pressed={chosen} onClick={onClick} className={cn('flex w-full items-center gap-3 px-3.5 text-left text-[15px] transition-colors', chosen ? 'bg-ink text-ground' : 'text-soft hover:bg-white/10 hover:text-ink', className)}>{children}</button>
);

function Column({ title, part, open, children }: { title: string; part: Part; open: Part; children: ReactNode }) {
  return (
    <section aria-label={title} className={cn('min-h-0 flex-col', open === part ? 'flex' : 'hidden lg:flex')}>
      <h3 className="mb-3 text-sm text-faint max-lg:sr-only">{title}</h3>
      <div className="min-h-0 grow overflow-y-auto overscroll-contain pb-6 lg:pr-3">{children}</div>
    </section>
  );
}

/** Language, then subtitle, then how it looks. The film goes on behind it. */
export function SubtitlesScreen({ subtitles, lookup, video, style, onStyle, onClose }: { subtitles: Subtitles; lookup: SubtitleLookup; video: RefObject<HTMLVideoElement | null>; style: SubtitleStyle; onStyle: (changes: Partial<SubtitleStyle>) => void; onClose: () => void }) {
  const { choices, chosen, current, choose, lines, loading, failed, delay, setDelay, addFile, others, canMatch, match, matching } = subtitles;
  const [part, setPart] = useState<Part>('languages');
  const [browsing, setBrowsing] = useState<string | null>(null);
  /** When a line was heard, while its words are being looked for. */
  const [heard, setHeard] = useState<number | null>(null);
  const shown = useShown(video, lines, delay);
  const example = shown.find((line) => !line.top)?.text ?? shown[0]?.text;
  const lastExample = useRef<string>(undefined);
  useEffect(() => { if (example) lastExample.current = example; }, [example]);
  useEffect(() => { setHeard(null); lastExample.current = undefined; }, [chosen]);

  const languages = useMemo(() => {
    const groups = new Map<string, SubtitleChoice[]>();
    for (const choice of choices) groups.set(choice.languageLabel, [...(groups.get(choice.languageLabel) ?? []), choice]);
    return [...groups].sort(([a], [b]) => LAST.indexOf(a) - LAST.indexOf(b) || a.localeCompare(b));
  }, [choices]);
  const language = browsing ?? current?.languageLabel ?? null;
  const listed = languages.find(([label]) => label === language)?.[1] ?? [];

  const start = useRef<HTMLDivElement>(null);
  // Opened on the language in use, however far down it is.
  useEffect(() => { start.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' }); }, []);

  const openLanguage = (label: string, group: SubtitleChoice[]) => {
    setBrowsing(label);
    setPart('list');
    if (current?.languageLabel === label) return;
    const best = preferred(group, { language: null, languageLabel: label }) ?? group[0];
    if (best) choose(best.id);
  };
  const near = heard === null ? [] : lines.filter((line) => Math.abs(line.start - heard) < 90 || Math.abs(line.start + delay - heard) < 45).slice(0, 80);
  const closest = near.reduce<number>((best, line, index) => (Math.abs(line.start + delay - heard!) < Math.abs(near[best]!.start + delay - heard!) ? index : best), 0);

  return (
    <div className="absolute inset-0 z-20 flex animate-fade flex-col bg-black/85 px-4 pt-4 select-text lg:px-10 lg:pt-8">
      <header className="mb-4 flex items-center justify-between gap-4 lg:mb-7">
        <h2 className="display text-2xl lg:text-[30px]">Subtitles</h2>
        <div className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm"><label className="cursor-pointer focus-within:outline-2 focus-within:outline-focus"><FileUp />Add a file<input type="file" accept=".srt,.vtt" className="sr-only" onChange={(event) => { void addFile(event.target.files?.[0]); event.target.value = ''; setBrowsing(null); setPart('list'); }} /></label></Button>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
      </header>
      <div className="mb-3 lg:hidden"><Segmented label="Part" value={part} onChange={setPart} options={[{ value: 'languages', label: 'Language' }, { value: 'list', label: 'Subtitles' }, { value: 'style', label: 'Timing and look' }]} /></div>

      <div className="grid min-h-0 grow lg:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)_minmax(20rem,1.35fr)] lg:gap-8 xl:gap-12">
        <Column title="Language" part="languages" open={part}>
          <div ref={start}>
            <Option chosen={!chosen} onClick={() => { setBrowsing(null); choose(null); }} className="h-12 font-medium">Off</Option>
            {languages.map(([label, group]) => (
              <Option key={label} chosen={!!chosen && label === language} onClick={() => openLanguage(label, group)} className="h-12 font-medium">
                <span className="min-w-0 grow truncate">{label}</span><span className="text-sm opacity-60">{group.length}</span>
              </Option>
            ))}
          </div>
          <Asked lookup={lookup} empty={!languages.length} />
        </Column>

        <Column title={heard === null ? 'Subtitles' : 'Which line was it?'} part="list" open={part}>
          {heard !== null ? (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><p className="text-[15px] text-soft">Pick the words you heard at {formatClock(heard)}.</p><Button size="sm" variant="ghost" onClick={() => setHeard(null)}>Cancel</Button></div>
              {near.map((line, index) => (
                <button
                  key={`${line.start}-${index}`} type="button" ref={index === closest ? (element) => element?.scrollIntoView({ block: 'center' }) : undefined}
                  onClick={() => { setDelay(heard - line.start); setHeard(null); setPart('style'); }} className="flex w-full gap-4 px-3.5 py-2.5 text-left text-[15px] leading-snug text-soft transition-colors hover:bg-ink hover:text-ground"
                >
                  <span className="w-14 shrink-0 text-sm leading-snug opacity-60">{formatClock(line.start)}</span><span>{rowsOf(line.text).map((row) => row.map(({ text }) => text).join('')).join(' ')}</span>
                </button>
              ))}
              {!near.length && <p className="px-3.5 text-[15px] text-faint">There are no lines around this moment. Try again when someone speaks.</p>}
            </>
          ) : (
            <>
              {listed.map((choice) => (
                <Option key={choice.id} chosen={choice.id === chosen} onClick={() => choose(choice.id)} className="min-h-16 py-2.5">
                  <span className="min-w-0 grow">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{choice.from}</span>
                      {choice.best && <Mark>Best match</Mark>}{choice.forced && <Mark>Foreign parts only</Mark>}{choice.deaf && <Mark>With sounds described</Mark>}
                    </span>
                    <span className="mt-0.5 block text-sm leading-snug wrap-anywhere opacity-65">{failed.has(choice.id) ? 'Could not be loaded' : choice.name ?? choice.languageLabel}</span>
                  </span>
                  {choice.id === chosen && (loading ? <Spinner className="size-5 border-ground/30 border-t-ground" label="Loading" /> : <Check aria-label="Chosen" className="size-5 shrink-0" />)}
                </Option>
              ))}
              {!listed.length && <p className="px-3.5 py-3 text-[15px] leading-relaxed text-faint">{languages.length ? 'Choose a language to see its subtitles.' : 'Nothing here yet.'}</p>}
              {others > 0 && <p className="px-3.5 pt-4 text-sm leading-relaxed text-faint">{others === 1 ? 'One more subtitle in this file is' : `${others} more subtitles in this file are`} stored in a way that cannot be shown here, usually as pictures.</p>}
            </>
          )}
        </Column>

        <Column title="Timing and look" part="style" open={part}>
          <div className={cn('mb-7 border-b border-line', !chosen && 'pointer-events-none opacity-40')} inert={!chosen}>
            <Row label="Delay">
              <div className="flex items-center gap-1">
                {delay !== 0 && <Button variant="ghost" size="icon-sm" aria-label="Reset the delay" onClick={() => setDelay(0)}><RotateCcw /></Button>}
                <Stepper label="Delay" text={formatDelay(delay)} onStep={(direction) => setDelay((old) => old + direction * 0.1)} />
              </div>
            </Row>
            <div className="border-t border-line py-3.5">
              <p className="text-[15px] font-medium">Out of step with the sound?</p>
              <p className="mt-1 text-sm leading-relaxed text-faint">{canMatch ? 'This film has subtitles of its own, so the timing can be taken from them.' : 'Press the button the moment someone starts to speak, then pick what they said.'}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {canMatch && <Button size="sm" onClick={() => void match()} disabled={matching}>{matching ? 'Comparing' : 'Fix it for me'}</Button>}
                <Button size="sm" variant={canMatch ? 'ghost' : 'outline'} disabled={!lines.length} onClick={() => { setHeard(video.current?.currentTime ?? 0); setPart('list'); }}>Someone speaks now</Button>
              </div>
            </div>
          </div>
          <StyleEditor style={style} onChange={onStyle} example={example ?? lastExample.current} sticky />
        </Column>
      </div>
    </div>
  );
}
const Mark = ({ children }: { children: ReactNode }) => <span className="border border-current/30 px-1.5 py-px text-[12px] leading-tight opacity-80">{children}</span>;
