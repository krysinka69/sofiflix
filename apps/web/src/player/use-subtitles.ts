import type { PlaybackSession, SubtitleTrack } from '@sofiflix/shared';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { apiText, messageOf } from '@/lib/api';
import { toast } from '@/lib/toast';
import { BuiltIn, readFrom, type BuiltInTrack } from './built-in';
import { MIRROR, type EngineState } from './engine';
import { findDelay, isForced, isForDeaf, languageName, likeness, parseLines, rowsOf, type Line } from './lines';
import { readSubtitleFile } from './support';

const ON = 'nuvio.subtitles';
/** How far ahead built-in subtitles are fetched, in seconds, and how many at once. */
const AHEAD = 120;
const AT_ONCE = 3;
const UNKNOWN = 'Unknown language';
const NO_LINES: Line[] = [];

type Kind = 'built-in' | 'stream' | 'file' | 'own' | 'add-on';
export interface SubtitleChoice {
  id: string;
  kind: Kind;
  /** Where it comes from, in words. */
  from: string;
  language: string | null;
  languageLabel: string;
  /** The release it was made for, or what the file calls it. */
  name: string | null;
  forced: boolean;
  deaf: boolean;
  /** Made for a release like the one that plays. */
  best: boolean;
}

/** What was chosen last, so that another source or the next episode starts with the same. */
let remembered: Pick<SubtitleChoice, 'kind' | 'language' | 'languageLabel'> | null = null;

/** The one to start with, or undefined when there is nothing in that language. */
export function preferred(choices: readonly SubtitleChoice[], wanted: { language: string | null; languageLabel?: string; kind?: Kind }): SubtitleChoice | undefined {
  const rank = (choice: SubtitleChoice) =>
    Number(choice.forced) * 100 + Number(choice.languageLabel !== (wanted.languageLabel ?? choice.languageLabel)) * 20 + (choice.kind === wanted.kind ? 0 : choice.kind === 'add-on' ? 10 : 5) + Number(choice.deaf);
  return choices.filter(({ language, languageLabel }) => (wanted.language ? language === wanted.language : languageLabel === wanted.languageLabel)).sort((a, b) => rank(a) - rank(b))[0];
}

const describe = (name: string | null) => ({ name, forced: isForced(name), deaf: isForDeaf(name), best: false });
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isMatroska = (session: PlaybackSession) => {
  const extension = /\.(\w{2,4})$/.exec(session.fileName ?? new URL(session.url).pathname)?.[1]?.toLowerCase();
  return session.delivery !== 'hls' && (!extension || ['mkv', 'webm', 'mk3d'].includes(extension));
};

/** Fetches the lines around the current moment one by one, and keeps doing so. */
async function follow(reader: BuiltIn, track: BuiltInTrack, found: Map<number, Line | null>, now: () => number, onLine: () => void, signal: AbortSignal) {
  const taken = new Set(found.keys());
  let problems = 0;
  const work = async () => {
    while (!signal.aborted) {
      const at = now();
      const index = track.points.findIndex((point, i) => !taken.has(i) && point.time > at - 8 && point.time < at + AHEAD);
      if (index === -1) { await pause(700); continue; }
      taken.add(index);
      try {
        found.set(index, await reader.line(track, index));
        problems = 0;
        if (!signal.aborted) onLine();
      } catch (error) {
        taken.delete(index);
        problems += 1;
        if (signal.aborted) return;
        if (problems > 9) throw error;
        await pause(problems * 500);
      }
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
}

interface Options {
  video: RefObject<HTMLVideoElement | null>;
  session: PlaybackSession;
  extra: SubtitleTrack[];
  state: EngineState;
  setInBand: (id: string | null) => TextTrack | null;
  /** The language from the settings. */
  language: string;
}

export function useSubtitles({ video, session, extra, state, setInBand, language }: Options) {
  const { route, sieve, inBand, hasPicture } = state;
  const [builtIn, setBuiltIn] = useState<{ reader: BuiltIn | null; tracks: BuiltInTrack[]; others: number } | null>(null);
  const [own, setOwn] = useState<{ id: string; name: string; lines: Line[] }[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>(NO_LINES);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [delays, setDelays] = useState<Readonly<Record<string, number>>>({});
  const [matching, setMatching] = useState(false);
  /** Until something is chosen by hand, a better one may still take over. */
  const auto = useRef(true);
  const texts = useRef(new Map<string, Line[]>());
  const pieces = useRef(new Map<string, Map<number, Line | null>>());

  useEffect(() => {
    auto.current = true;
    pieces.current.clear();
    setBuiltIn(null);
    setChosen((id) => (id?.startsWith('own:') || id?.startsWith('add-on:') ? id : null));
  }, [session]);

  /* What the file itself holds */
  const [passed, setPassed] = useState(0);
  useEffect(() => {
    if (route !== 'own' || !sieve) return;
    const update = () => {
      const { head } = sieve;
      if (head?.tracks) setBuiltIn((old) => old ?? { reader: null, tracks: head.tracks!, others: head.others });
      setPassed((count) => count + 1);
    };
    sieve.onChange = update;
    if (sieve.head) update();
    return () => { sieve.onChange = () => {}; };
  }, [route, sieve]);
  useEffect(() => {
    // The film comes first. Its subtitles can wait until it runs.
    if (route !== 'browser' || !hasPicture || !isMatroska(session)) return;
    const reading = new AbortController();
    BuiltIn.open(readFrom(session.url, reading.signal)).then((reader) => {
      if (reader && !reading.signal.aborted) setBuiltIn({ reader, tracks: reader.tracks, others: reader.others });
    }, () => {});
    return () => reading.abort();
  }, [route, hasPicture, session]);

  const choices = useMemo((): SubtitleChoice[] => {
    const others = extra.map((track, index) => ({ track, index, likeness: likeness(track.name, session.fileName) })).sort((a, b) => b.likeness - a.likeness || a.index - b.index);
    const leading = new Set<string>();
    return [
      ...(builtIn?.tracks ?? []).map((track): SubtitleChoice => ({
        id: `built-in:${track.number}`, kind: 'built-in', from: 'Built-in', language: track.language, languageLabel: track.languageLabel, ...describe(track.name), forced: track.forced || isForced(track.name), deaf: track.hearing || isForDeaf(track.name),
      })),
      ...inBand.map((track): SubtitleChoice => ({ id: `stream:${track.id}`, kind: 'stream', from: 'Built-in', language: track.language, languageLabel: (track.language && languageName(track.language)) || UNKNOWN, ...describe(track.label) })),
      ...session.subtitles.map((track): SubtitleChoice => ({ id: `file:${track.id}`, kind: 'file', from: 'With the film', language: track.language, languageLabel: track.language ? track.label.replace(/ \(forced\)$/, '') : UNKNOWN, ...describe(track.name ?? track.label) })),
      ...own.map(({ id, name }): SubtitleChoice => ({ id, kind: 'own', from: 'Your file', language: null, languageLabel: 'Your files', ...describe(name) })),
      ...others.map(({ track, likeness: score }): SubtitleChoice => {
        const first = !leading.has(track.label);
        leading.add(track.label);
        return { id: `add-on:${track.id}`, kind: 'add-on', from: track.from ?? 'Add-on', language: track.language, languageLabel: track.language ? track.label : UNKNOWN, ...describe(track.name ?? (track.language ? null : track.label)), best: first && score >= 3 };
      }),
    ];
  }, [builtIn, inBand, session, own, extra]);
  const current = choices.find(({ id }) => id === chosen) ?? null;
  const usual = useCallback(() => preferred(choices.filter(({ id }) => !failed.has(id)), remembered ?? { language }), [choices, failed, language]);

  // Lists come in one after another: the film's own, then those from add-ons.
  useEffect(() => {
    if (!auto.current || localStorage.getItem(ON) !== '1') return;
    const best = usual();
    // Only something of a better kind takes over from one that already runs.
    if (best && best.id !== chosen && !(current && !failed.has(current.id) && current.kind === best.kind && current.languageLabel === best.languageLabel)) setChosen(best.id);
  }, [usual, chosen, current, failed]);

  const choose = useCallback((id: string | null) => {
    auto.current = false;
    localStorage.setItem(ON, id ? '1' : '0');
    const choice = choices.find((other) => other.id === id);
    if (choice && choice.kind !== 'own') remembered = choice;
    if (id) setFailed((old) => new Set([...old].filter((other) => other !== id)));
    setChosen(id);
  }, [choices]);
  const toggle = useCallback(() => {
    if (chosen) return choose(null);
    const best = usual() ?? preferred(choices, { language: 'en' }) ?? choices[0];
    if (best) choose(best.id); else toast('No subtitles found yet', { detail: 'Open Subtitles to add a file of your own.' });
  }, [chosen, choose, usual, choices]);

  const delay = (chosen && delays[chosen]) || 0;
  const setDelay = useCallback((next: number | ((old: number) => number)) => {
    if (!chosen) return;
    setDelays((old) => {
      const value = typeof next === 'function' ? next(old[chosen] ?? 0) : next;
      return { ...old, [chosen]: Math.round(Math.min(300, Math.max(-300, value)) * 1000) / 1000 };
    });
  }, [chosen]);
  const latest = useRef({ delay, own, chosen });
  useEffect(() => { latest.current = { delay, own, chosen }; });

  const giveUp = useCallback((id: string, reason: string) => {
    setFailed((old) => new Set([...old, id]));
    // While nothing was chosen by hand, the next best one is tried without a word.
    if (auto.current) return;
    setChosen(null);
    toast.error(reason, { key: 'subtitles' });
  }, []);

  /* The words of the chosen one */
  const url = !chosen ? null : chosen.startsWith('file:') ? session.subtitles.find(({ id }) => `file:${id}` === chosen)?.url ?? null : extra.find(({ id }) => `add-on:${id}` === chosen)?.url ?? null;
  const kind = chosen?.split(':')[0];
  useEffect(() => {
    if (kind !== 'file' && kind !== 'add-on') return;
    if (!url || !chosen) return setLines(NO_LINES);
    const known = texts.current.get(url);
    if (known) return setLines(known);
    const loadingText = new AbortController();
    setLines(NO_LINES);
    setLoading(true);
    apiText(url.replace(/^\/api/, ''), loadingText.signal).then((text) => {
      const read = parseLines(text);
      if (!read.length) throw new Error('That subtitle file is empty.');
      texts.current.set(url, read);
      setLines(read);
    }).catch((error: unknown) => { if (!loadingText.signal.aborted) giveUp(chosen, messageOf(error)); }).finally(() => { if (!loadingText.signal.aborted) setLoading(false); });
    return () => { loadingText.abort(); setLoading(false); };
  }, [kind, url, chosen, giveUp]);
  useEffect(() => {
    if (!chosen) setLines(NO_LINES);
    if (kind === 'own') setLines(own.find(({ id }) => id === chosen)?.lines ?? NO_LINES);
  }, [chosen, kind, own]);
  useEffect(() => {
    if (kind === 'built-in' && route === 'own' && sieve) setLines(sieve.lines.get(Number(chosen!.split(':')[1])) ?? NO_LINES);
  }, [kind, chosen, route, sieve, passed]);
  useEffect(() => {
    const track = builtIn?.tracks.find(({ number }) => `built-in:${number}` === chosen);
    if (!track || !builtIn?.reader || !chosen) return;
    const reading = new AbortController();
    const found = pieces.current.get(chosen) ?? new Map<number, Line | null>();
    pieces.current.set(chosen, found);
    const show = () => setLines([...found.entries()].sort(([a], [b]) => a - b).flatMap(([, line]) => (line?.text ? line : [])));
    show();
    follow(builtIn.reader, track, found, () => (video.current?.currentTime ?? 0) - latest.current.delay, show, reading.signal).catch(() => { if (!reading.signal.aborted) giveUp(chosen, 'The host of this film stopped sending its subtitles.'); });
    return () => reading.abort();
  }, [chosen, builtIn, video, giveUp]);
  useEffect(() => {
    const track = setInBand(kind === 'stream' ? chosen!.slice('stream:'.length) : null);
    if (!track) return;
    const read = () => setLines([...(track.cues ?? [])].filter((cue): cue is VTTCue => 'text' in cue).map((cue) => ({ start: cue.startTime, end: cue.endTime, text: cue.text, top: typeof cue.line === 'number' && cue.line >= 0 && cue.line < 40 && !cue.snapToLines })));
    read();
    track.addEventListener('cuechange', read);
    return () => track.removeEventListener('cuechange', read);
  }, [kind, chosen, setInBand]);

  /* iPhones and Safari's small window show the video alone, so there the browser has to draw. */
  const [alone, setAlone] = useState(false);
  const mirror = useRef<TextTrack | null>(null);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    const events = new AbortController();
    const on = (name: string, value: () => boolean) => element.addEventListener(name, () => setAlone(value()), { signal: events.signal });
    on('webkitbeginfullscreen', () => true);
    on('webkitendfullscreen', () => false);
    on('enterpictureinpicture', () => true);
    on('leavepictureinpicture', () => false);
    return () => events.abort();
  }, [video]);
  useEffect(() => {
    if (!alone && !mirror.current) return;
    const track = mirror.current ??= video.current?.addTextTrack('subtitles', MIRROR) ?? null;
    if (!track) return;
    track.mode = 'hidden';
    for (const cue of [...(track.cues ?? [])]) track.removeCue(cue);
    if (alone) for (const line of lines) track.addCue(new VTTCue(Math.max(0, line.start + delay), Math.max(0.01, line.end + delay), rowsOf(line.text).map((row) => row.map(({ text }) => text).join('')).join('\n')));
    track.mode = alone && lines.length ? 'showing' : 'disabled';
  }, [alone, lines, delay, video]);

  const addFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    try {
      const read = await readSubtitleFile(file);
      const id = `own:${Date.now()}`;
      setOwn((old) => [...old, { id, name: file.name, lines: read }]);
      auto.current = false;
      localStorage.setItem(ON, '1');
      setChosen(id);
    } catch (error) {
      toast.error(messageOf(error));
    }
  }, []);

  /** Moves the chosen subtitles so that they start together with the film's own. */
  const match = useCallback(async () => {
    const id = latest.current.chosen;
    if (!id) return;
    setMatching(true);
    try {
      let reader = builtIn?.reader ?? null;
      if (!reader) reader = await BuiltIn.open(readFrom(session.url, AbortSignal.timeout(40_000)));
      if (reader && builtIn) setBuiltIn({ ...builtIn, reader: route === 'browser' ? reader : builtIn.reader });
      const known = [...(reader?.tracks.filter(({ forced }) => !forced).map(({ points }) => points.map(({ time }) => time)) ?? []), ...[...(sieve?.lines.values() ?? [])].map((list) => list.map(({ start }) => start))];
      const film = known.sort((a, b) => b.length - a.length)[0] ?? [];
      const found = findDelay(film, lines.map(({ start }) => start));
      if (latest.current.chosen !== id) return;
      if (found === null) toast('These subtitles do not fit this film', { detail: 'They may be for another version. Try another one, or set the delay by ear.', duration: 7000, key: 'subtitles' });
      else {
        setDelays((old) => ({ ...old, [id]: found }));
        toast.success(Math.abs(found) < 0.05 ? 'The timing was already right' : 'Timing corrected', { key: 'subtitles', ...(Math.abs(found) < 0.05 ? {} : { detail: `Moved by ${formatDelay(found)}.` }) });
      }
    } catch {
      toast.error('The film’s own subtitles could not be read just now.', { key: 'subtitles' });
    } finally {
      setMatching(false);
    }
  }, [builtIn, session, route, sieve, lines]);
  const canMatch = !!current && ['file', 'own', 'add-on'].includes(current.kind) && lines.length > 0 && !!builtIn?.tracks.length;

  return { choices, chosen, current, choose, toggle, lines, loading, failed, delay, setDelay, addFile, others: builtIn?.others ?? 0, canMatch, match, matching };
}
export type Subtitles = ReturnType<typeof useSubtitles>;

export const formatDelay = (seconds: number) => `${seconds > 0 ? '+' : seconds < 0 ? '−' : ''}${Math.abs(seconds).toFixed(Math.abs(seconds * 10 - Math.round(seconds * 10)) < 0.001 ? 1 : 2)} s`;
