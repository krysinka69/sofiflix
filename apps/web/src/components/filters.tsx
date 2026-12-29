import type { MediaType, SortKey } from '@sofiflix/shared';
import { useGenres } from '@/lib/queries';
import { Select, type Option } from './ui/form';

const ANY = 'any';
const THIS_YEAR = new Date().getFullYear();
const YEARS: Option<string>[] = [{ value: ANY, label: 'Any year' }, ...Array.from({ length: THIS_YEAR - 1919 }, (_, i) => ({ value: String(THIS_YEAR - i), label: String(THIS_YEAR - i) }))];
export const SORTS: Option<SortKey>[] = [
  { value: 'popularity', label: 'Most popular' }, { value: 'rating', label: 'Highest rated' }, { value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'title', label: 'Title, A to Z' },
];

export const parseSort = (value: string | null): SortKey | undefined => SORTS.find((sort) => sort.value === value)?.value;
export const parseNumber = (value: string | null): number | undefined => (value && /^\d+$/.test(value) ? Number(value) : undefined);

interface FilterProps<T> { value: T | undefined; onChange: (value: T | undefined) => void }

export function GenreFilter({ type, value, onChange }: FilterProps<number> & { type: MediaType | undefined }) {
  const { data } = useGenres();
  const genres = type ? data?.[type] ?? [] : [...new Map([...(data?.movie ?? []), ...(data?.tv ?? [])].map((genre) => [genre.id, genre])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return <Select label="Genre" value={value ? String(value) : ANY} onChange={(next) => onChange(next === ANY ? undefined : Number(next))} options={[{ value: ANY, label: 'All genres' }, ...genres.map((g) => ({ value: String(g.id), label: g.name }))]} />;
}

export const YearFilter = ({ value, onChange }: FilterProps<number>) =>
  <Select label="Year" value={value ? String(value) : ANY} onChange={(next) => onChange(next === ANY ? undefined : Number(next))} options={YEARS} />;

export const RatingFilter = ({ value, onChange }: FilterProps<number>) =>
  <Select label="Rating" value={value ? String(value) : ANY} onChange={(next) => onChange(next === ANY ? undefined : Number(next))} options={[{ value: ANY, label: 'Any rating' }, ...[8, 7, 6, 5].map((n) => ({ value: String(n), label: `${n} and up` }))]} />;

export const SortFilter = ({ value, onChange }: { value: SortKey; onChange: (value: SortKey) => void }) =>
  <Select label="Sort by" value={value} onChange={onChange} options={SORTS} />;
