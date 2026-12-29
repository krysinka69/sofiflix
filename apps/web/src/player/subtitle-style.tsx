import { DEFAULT_SUBTITLE_STYLE, SUBTITLE_FONTS, type SubtitleStyle } from '@sofiflix/shared';
import { Check, Minus, Plus, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/form';
import { usePreferences, useSavePreferences } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { FONTS, Words } from './subtitle-layer';

const COLORS: [value: string, name: string][] = [
  ['#ffffff', 'White'], ['#ffd400', 'Yellow'], ['#4fd8ff', 'Light blue'], ['#ff5147', 'Red'], ['#5df2b0', 'Mint'], ['#b28cff', 'Purple'], ['#ff9f2e', 'Orange'], ['#3ccf4e', 'Green'], ['#3d7dff', 'Blue'], ['#000000', 'Black'],
];
const SAVE_AFTER = 600;

/** Changes show at once. They are saved when nothing has changed for a moment. */
export function useSubtitleStyle() {
  const { subtitleStyle: saved } = usePreferences();
  const { mutate } = useSavePreferences();
  const [draft, setDraft] = useState<SubtitleStyle | null>(null);
  const latest = useRef(saved);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const save = useRef(() => {});
  useEffect(() => { if (!draft) latest.current = saved; }, [draft, saved]);
  useEffect(() => {
    save.current = () => {
      clearTimeout(timer.current);
      timer.current = undefined;
      mutate({ subtitleStyle: latest.current }, { onSettled: () => { if (timer.current === undefined) setDraft(null); } });
    };
  });
  useEffect(() => () => { if (timer.current !== undefined) save.current(); }, []);
  const change = useCallback((changes: Partial<SubtitleStyle>) => {
    latest.current = { ...latest.current, ...changes };
    setDraft(latest.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save.current(), SAVE_AFTER);
  }, []);
  return [draft ?? saved, change] as const;
}

/** Holding a button down repeats its step. */
function StepButton({ label, onStep, disabled, children }: { label: string; onStep: () => void; disabled?: boolean; children: ReactNode }) {
  const step = useRef(onStep);
  useEffect(() => { step.current = onStep; });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  useEffect(() => { if (disabled) stop(); }, [disabled]);
  const repeat = () => { step.current(); timer.current = setTimeout(repeat, 90); };
  return (
    <button
      type="button" aria-label={label} disabled={disabled} className="grid size-10 shrink-0 touch-manipulation place-items-center border border-field transition hover:border-ink hover:bg-ink hover:text-ground disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4"
      onPointerDown={(event) => { if (event.button !== 0) return; stop(); step.current(); timer.current = setTimeout(repeat, 450); }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      // A press of the pointer was counted when it went down. This is the keyboard.
      onClick={(event) => { if (event.detail === 0) step.current(); }}
    >
      {children}
    </button>
  );
}

export function Stepper({ label, text, onStep, min, max }: { label: string; text: string; onStep: (direction: 1 | -1) => void; /** At the end of the range. */ min?: boolean; max?: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex items-center">
      <StepButton label={`${label}: less`} onStep={() => onStep(-1)} disabled={!!min}><Minus /></StepButton>
      <output className="min-w-20 px-2 text-center text-[15px] font-medium">{text}</output>
      <StepButton label={`${label}: more`} onStep={() => onStep(1)} disabled={!!max}><Plus /></StepButton>
    </div>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line py-2"><span className="text-[15px] font-medium">{label}</span>{children}</div>;
}

function Colors({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="border-t border-line py-3.5">
      <p className="mb-2.5 text-[15px] font-medium">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid max-w-96 grid-cols-10 gap-2">
        {COLORS.map(([color, name]) => (
          <button
            key={color} type="button" role="radio" aria-checked={color === value} aria-label={name} title={name} onClick={() => onChange(color)} style={{ background: color }}
            className={cn('grid aspect-square place-items-center border border-white/25 outline-offset-2 transition', color === value ? 'outline-2 outline-ink' : 'hover:border-ink')}
          >
            {color === value && <Check aria-hidden className={cn('size-4', color === '#000000' || color === '#3d7dff' ? 'text-white' : 'text-black')} strokeWidth={3} />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Every setting for how subtitles look, with an example on top. */
export function StyleEditor({ style, onChange, example, sticky }: { style: SubtitleStyle; onChange: (changes: Partial<SubtitleStyle>) => void; example?: string | undefined; sticky?: boolean }) {
  const amount = (key: 'size' | 'opacity' | 'backgroundOpacity' | 'offset', label: string, step: number, min: number, max: number) => (
    <Row label={label}>
      <Stepper label={label} text={`${style[key]} %`} min={style[key] <= min} max={style[key] >= max} onStep={(direction) => onChange({ [key]: Math.min(max, Math.max(min, style[key] + direction * step)) })} />
    </Row>
  );
  const toggle = (key: 'bold' | 'outline' | 'shadow', label: string) => <Row label={label}><Switch label={label} checked={style[key]} onChange={(checked) => onChange({ [key]: checked })} /></Row>;
  const untouched = Object.entries(DEFAULT_SUBTITLE_STYLE).every(([key, value]) => style[key as keyof SubtitleStyle] === value);
  return (
    <>
      <div className={cn('mb-4 grid h-32 place-items-center overflow-hidden bg-linear-to-br from-[#5b6b78] via-[#3a4650] to-[#8a7360] px-3 text-center', sticky && 'sticky top-0 z-10')}>
        <Words text={example || 'This is how your\nsubtitles will look'} style={style} base="1.35rem" />
      </div>
      <div className="border-b border-line">
        <div className="border-t border-line py-3.5">
          <p className="mb-2.5 text-[15px] font-medium">Font</p>
          <div role="radiogroup" aria-label="Font" className="flex flex-wrap gap-1.5">
            {SUBTITLE_FONTS.map((font) => (
              <button key={font} type="button" role="radio" aria-checked={font === style.font} onClick={() => onChange({ font })} style={{ fontFamily: FONTS[font][1] }} className={cn('min-h-10 border px-3 text-[15px] font-medium transition', font === style.font ? 'border-ink bg-ink text-ground' : 'border-field text-soft hover:border-ink hover:text-ink')}>{FONTS[font][0]}</button>
            ))}
          </div>
        </div>
        {amount('size', 'Size', 10, 50, 250)}
        {toggle('bold', 'Bold')}
        <Colors label="Colour" value={style.color} onChange={(color) => onChange({ color })} />
        {amount('opacity', 'Text opacity', 10, 10, 100)}
        {toggle('outline', 'Outline')}
        {style.outline && <Colors label="Outline colour" value={style.outlineColor} onChange={(outlineColor) => onChange({ outlineColor })} />}
        {toggle('shadow', 'Shadow')}
        {amount('backgroundOpacity', 'Background opacity', 10, 0, 100)}
        {style.backgroundOpacity > 0 && <Colors label="Background colour" value={style.background} onChange={(background) => onChange({ background })} />}
        {amount('offset', 'Height on the screen', 2, 0, 80)}
      </div>
      <Button variant="ghost" size="sm" className="mt-3 -ml-4" disabled={untouched} onClick={() => onChange(DEFAULT_SUBTITLE_STYLE)}><RotateCcw />Reset the look</Button>
    </>
  );
}
