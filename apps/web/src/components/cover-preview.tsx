import type { TitleDetails } from '@sofiflix/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Plus } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { api } from '@/lib/api';
import { imageUrl } from '@/lib/images';
import { detailsOptions, stateOptions, useLibraryMutation, useSaved, useTitleState } from '@/lib/queries';
import { cn, titlePath } from '@/lib/utils';
import type { CardItem } from './poster-card';
import { TitleLogo, logoUrl } from './title-logo';
import { Button } from './ui/button';

/** How long the mouse has to be on a cover, and how long of that it has to lie still. */
const [REST, STILL] = [2500, 120];
/** What the card shows is fetched a little earlier, but not for every cover the mouse crosses. */
const LOAD_AFTER = 1200;
const PATIENCE = 1500;
const [BAR, MARGIN] = [64, 12];
/** How much of what is taller than the cover goes above it. The rest goes below. */
const ABOVE = 0.13;

const widthFor = (cover: number) => Math.min(Math.max(420, cover * 2.4), 700);
const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** The card reaches a little above its cover and mostly below it. It moves aside or up only as far as needed to stay on the screen, and never over the top bar. */
export function place(cover: { left: number; top: number; width: number; height: number }, card: { width: number; height: number }, view: { width: number; height: number }) {
  const [x, y] = [cover.left + cover.width / 2, cover.top + cover.height / 2];
  const left = within(x - card.width / 2, MARGIN, view.width - card.width - MARGIN);
  const top = within(cover.top - Math.max(MARGIN, (card.height - cover.height) * ABOVE), BAR + MARGIN, view.height - card.height - MARGIN);
  return { left, top, origin: `${x - left}px ${y - top}px` };
}

const loaded = (src: string, crossOrigin: 'anonymous' | null = null) => new Promise<void>((resolve) => {
  const image = new Image();
  image.crossOrigin = crossOrigin;
  image.onload = image.onerror = () => resolve();
  image.src = src;
});
const backdropUrl = (path: string, width: number) => imageUrl(path, width * devicePixelRatio > 800 ? 1280 : 780);

interface Shown { details: TitleDetails; cover: DOMRect; leaving: boolean }

/** Opens a bigger card over a cover once the mouse has rested on it. Fingers and keyboards go straight to the title's page. */
export function useCoverPreview(item: CardItem) {
  const client = useQueryClient();
  const cover = useRef<HTMLDivElement>(null);
  const visit = useRef({ since: 0, opening: 0, loading: 0, closing: 0, content: null as Promise<TitleDetails | null> | null });
  const [shown, setShown] = useState<Shown | null>(null);
  const { type, id } = item;

  const load = useCallback(async () => {
    try {
      const [details] = await Promise.all([client.fetchQuery(detailsOptions(type, id)), type === 'movie' && client.prefetchQuery(stateOptions(type, id))]);
      const width = widthFor(cover.current?.clientWidth ?? 0);
      const pictures = [details.backdropPath && loaded(backdropUrl(details.backdropPath, width)), details.logoPath && loaded(logoUrl(details.logoPath), 'anonymous')];
      await Promise.race([Promise.all(pictures), new Promise((resolve) => setTimeout(resolve, PATIENCE))]);
      return details;
    } catch {
      return null;
    }
  }, [client, type, id]);

  const stop = useCallback(() => {
    const now = visit.current;
    clearTimeout(now.opening); clearTimeout(now.loading); clearTimeout(now.closing);
    now.since = 0;
  }, []);
  const close = useCallback(() => { stop(); setShown(null); }, [stop]);
  useEffect(() => stop, [stop]);

  const open = async () => {
    const { since } = visit.current;
    const details = await (visit.current.content ??= load());
    if (!details) visit.current.content = null;
    // The mouse may have left in the meantime, or come back for another visit.
    if (details && cover.current && since && visit.current.since === since) setShown({ details, cover: cover.current.getBoundingClientRect(), leaving: false });
  };
  const wait = () => {
    const now = visit.current;
    clearTimeout(now.opening);
    now.opening = window.setTimeout(() => void open(), Math.max(REST - (performance.now() - now.since), STILL));
  };

  // The card lies outside the cover in the page, but React still counts it as part of it: leaving means leaving both.
  const handlers = {
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      stop();
      visit.current.since = performance.now();
      visit.current.loading = window.setTimeout(() => { visit.current.content ??= load(); }, LOAD_AFTER);
      wait();
    },
    onPointerMove: (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || shown) return;
      if (!visit.current.since) visit.current.since = performance.now();
      wait();
    },
    onPointerLeave: () => {
      stop();
      if (!shown) return;
      visit.current.closing = window.setTimeout(() => {
        setShown((now) => now && { ...now, leaving: true });
        visit.current.closing = window.setTimeout(() => setShown(null), 160);
      }, 80);
    },
  };

  return { cover, handlers, preview: shown && <Preview item={item} {...shown} onClose={close} /> };
}

function Preview({ item, details, cover, leaving, onClose }: Shown & { item: CardItem; onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  const width = Math.min(widthFor(cover.width), document.documentElement.clientWidth - 2 * MARGIN);
  const watchlist = useSaved('watchlist', item);

  useLayoutEffect(() => {
    const { style, offsetWidth, offsetHeight } = card.current!;
    const { left, top, origin } = place(cover, { width: offsetWidth, height: offsetHeight }, { width: document.documentElement.clientWidth, height: innerHeight });
    style.left = `${left}px`;
    style.top = `${top + scrollY}px`;
    style.transformOrigin = origin;
  }, [cover]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    // The card moves with the page, but not with a strip that is pushed sideways under it.
    const onScroll = (event: Event) => { if (event.target !== document) onClose(); };
    addEventListener('scroll', onScroll, { capture: true, passive: true });
    const width = innerWidth;
    const onResize = () => { if (innerWidth !== width) onClose(); };
    addEventListener('resize', onResize);
    addEventListener('keydown', onKey);
    return () => { removeEventListener('scroll', onScroll, { capture: true }); removeEventListener('resize', onResize); removeEventListener('keydown', onKey); };
  }, [onClose]);

  const facts = [details.type === 'movie' ? 'Movie' : 'TV show', details.year, details.rating ? `TMDB ${details.rating.toFixed(1)}` : null].filter(Boolean).join(' · ');
  return createPortal(
    <div ref={card} role="group" aria-label={details.title} style={{ width }} className={cn('absolute z-20 animate-grow overflow-hidden rounded-cover border border-line bg-surface shadow-[0_24px_70px_rgb(0_0_0/0.65)] transition-opacity duration-150', leaving && 'pointer-events-none opacity-0')}>
      <Link to={titlePath(details)} onClick={onClose} tabIndex={-1} className="relative block aspect-video bg-raised">
        {details.backdropPath && <img src={backdropUrl(details.backdropPath, width)} alt="" draggable={false} className="size-full object-cover" />}
        <span aria-hidden className="absolute -inset-px bg-linear-to-t from-surface from-2% via-surface/35 via-35% to-transparent to-70%" />
        <span className="absolute inset-x-6 bottom-2.5 block">
          <TitleLogo path={details.logoPath} title={details.title} className="max-h-22 max-w-[60%] object-left-bottom"><span className="display block text-3xl text-balance">{details.title}</span></TitleLogo>
        </span>
      </Link>
      <div className="px-6 pt-3 pb-6">
        <p className="text-[17px] font-semibold">{facts}</p>
        {details.genres.length > 0 && <p className="mt-0.5 truncate text-base text-soft">{details.genres.map((genre) => genre.name).join(' · ')}</p>}
        {details.overview && <p className="mt-2.5 line-clamp-3 text-base leading-normal text-pretty text-ink/90">{details.overview}</p>}
        <div className="mt-5 flex gap-2">
          <Button variant="primary" className="min-w-0 grow" asChild><Link to={titlePath(details)} onClick={onClose}>View details<ArrowRight /></Link></Button>
          {details.type === 'movie' && <Watched id={details.id} />}
          <Mark on={watchlist.saved} label={watchlist.saved ? 'Remove from watchlist' : 'Add to watchlist'} onClick={watchlist.toggle}><Plus className={cn('transition-transform', watchlist.saved && 'rotate-45')} /></Mark>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const Mark = ({ on, label, ...props }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) => (
  <Button size="icon" aria-pressed={on} aria-label={label} title={label} className={cn(on && 'border-ink bg-ink text-ground')} {...props} />
);

function Watched({ id }: { id: number }) {
  const { data } = useTitleState('movie', id);
  const watched = !!data?.progress.some((entry) => entry.completed);
  const { mutate } = useLibraryMutation((now: boolean) => api('/library/watched', { method: 'PUT', body: { type: 'movie', id, watched: now } }));
  return <Mark on={watched} label={watched ? 'Mark as not watched' : 'Mark as watched'} onClick={() => mutate(!watched)}><Check /></Mark>;
}
