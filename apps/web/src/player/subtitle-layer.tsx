import type { SubtitleStyle } from '@sofiflix/shared';
import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import { cn } from '@/lib/utils';
import { linesAt, rowsOf, type Line } from './lines';

export const FONTS: Record<SubtitleStyle['font'], [name: string, family: string]> = {
  default: ['Sofiflix', "'Figures', 'Mona Sans Variable', system-ui, sans-serif"],
  system: ['Plain', "'Helvetica Neue', Arial, system-ui, sans-serif"],
  serif: ['Book', "Georgia, 'Times New Roman', serif"],
  rounded: ['Rounded', "ui-rounded, 'SF Pro Rounded', 'Arial Rounded MT Bold', 'Varela Round', system-ui, sans-serif"],
  mono: ['Typewriter', "'Courier New', ui-monospace, monospace"],
};

/** One subtitle in the chosen style. Its size follows the container around it. */
export function Words({ text, style, base = 'min(4.4cqh, 5.2cqw)' }: { text: string; style: SubtitleStyle; /** The usual size of the letters. */ base?: string }) {
  const words: CSSProperties = {
    color: style.color, opacity: style.opacity / 100,
    ...(style.outline ? { WebkitTextStroke: `0.15em ${style.outlineColor}`, paintOrder: 'stroke fill', strokeLinejoin: 'round' } : {}),
    ...(style.shadow ? { textShadow: '0.04em 0.07em 0.16em rgb(0 0 0 / 0.85), 0 0 0.3em rgb(0 0 0 / 0.5)' } : {}),
  };
  return (
    <p style={{ fontFamily: FONTS[style.font][1], fontSize: `calc(${base} * ${style.size / 100})`, fontWeight: style.bold ? 750 : 500, lineHeight: 1.36, textWrap: 'balance' }}>
      {rowsOf(text).map((row, index) => (
        <span key={index} dir="auto" className="block">
          <span className="box-decoration-clone px-[0.35em] py-[0.06em]" style={{ background: `color-mix(in srgb, ${style.background} ${style.backgroundOpacity}%, transparent)` }}>
            <span style={words}>{row.map((piece, at) => <span key={at} className={cn(piece.italic && 'italic', piece.underlined && 'underline')} style={piece.bold ? { fontWeight: 750 } : undefined}>{piece.text}</span>)}</span>
          </span>
        </span>
      ))}
    </p>
  );
}

const same = (a: Line[], b: Line[]) => a.length === b.length && a.every((line, index) => line === b[index]);

/** What is being said right now. */
export function useShown(video: RefObject<HTMLVideoElement | null>, lines: Line[], delay: number): Line[] {
  const [shown, setShown] = useState<Line[]>([]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let frame = 0;
    const events = new AbortController();
    const update = () => { const next = linesAt(lines, element.currentTime - delay); setShown((old) => (same(old, next) ? old : next)); };
    const run = () => { update(); if (!element.paused) frame = requestAnimationFrame(run); };
    for (const name of ['play', 'seeked', 'timeupdate', 'pause']) element.addEventListener(name, () => { cancelAnimationFrame(frame); run(); }, { signal: events.signal });
    run();
    return () => { cancelAnimationFrame(frame); events.abort(); };
  }, [video, lines, delay]);
  return shown;
}

/** Draws the subtitles over the video. Browsers offer no way to style or move their own. */
export function SubtitleLayer({ video, lines, delay, style, raised }: { video: RefObject<HTMLVideoElement | null>; lines: Line[]; delay: number; style: SubtitleStyle; /** Makes room for the controls. */ raised: boolean }) {
  const shown = useShown(video, lines, delay);
  const group = (top: boolean) => shown.filter((line) => line.top === top);
  return (
    <div aria-hidden className="@container-[size] pointer-events-none absolute inset-0 text-center">
      <div className="absolute inset-x-[5%] transition-[top] duration-300" style={{ top: raised ? 'max(5%, 5.5rem)' : '5%' }}>{group(true).map((line) => <Words key={line.start} text={line.text} style={style} />)}</div>
      <div className="absolute inset-x-[5%] transition-[bottom] duration-300" style={{ bottom: raised ? `max(${style.offset}%, 7.5rem)` : `${style.offset}%` }}>{group(false).map((line) => <Words key={line.start} text={line.text} style={style} />)}</div>
    </div>
  );
}
