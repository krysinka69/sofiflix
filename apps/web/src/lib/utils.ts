import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));

export function formatRuntime(minutes: number | null | undefined): string | null {
  if (!minutes) return null;
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60 ? `${minutes % 60} min` : ''}`.trim() : `${minutes} min`;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

export function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined) return null;
  if (bytes < 1000) return `${bytes} B`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  do { value /= 1000; unit++; } while (value >= 999.5 && unit < units.length - 1);
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export const formatDate = (value: string | number, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' }) =>
  new Intl.DateTimeFormat(undefined, options).format(new Date(value));

export function formatDay(timestamp: number): string {
  const day = new Date(timestamp);
  const today = new Date();
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const daysAgo = Math.round((midnight(today) - midnight(day)) / 86_400_000);
  if (daysAgo === 0) return 'Today';
  if (daysAgo === 1) return 'Yesterday';
  return formatDate(timestamp, { weekday: 'long', day: 'numeric', month: 'long', ...(day.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

export const episodeCode = (season: number, episode: number) => `S${season} E${episode}`;

export function remainingLabel(position: number, duration: number): string | null {
  if (!duration) return null;
  const minutes = Math.max(1, Math.round((duration - position) / 60));
  return `${formatRuntime(minutes)} left`;
}

export const titlePath = (item: { type: string; id: number }) => `/${item.type}/${item.id}`;

export const watchPath = (item: { type: string; id: number; season?: number | null; episode?: number | null }) =>
  item.type === 'movie' ? `/watch/movie/${item.id}` : `/watch/tv/${item.id}/${item.season ?? 1}/${item.episode ?? 1}`;

/** Puts `items` in the order of `order`. Ones it does not mention stay, at the end. */
export const arrange = <T extends { id: string }>(items: T[], order: T[]): T[] => {
  const position = (item: T) => { const index = order.findIndex(({ id }) => id === item.id); return index === -1 ? order.length : index; };
  return [...items].sort((a, b) => position(a) - position(b));
};
