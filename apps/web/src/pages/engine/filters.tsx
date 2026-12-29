import { FILE_ATTRIBUTES, LIMIT_KEYS, OFFER_ATTRIBUTES, type Attribute, type MediaType, type SortKeyName } from '@sofiflix/shared';
import { Group, Setting } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { NumberField, Switch } from '@/components/ui/form';
import { useEngineState, useSection } from '@/lib/queries';
import { ATTRIBUTE_LABELS, LIMITS, optionsFor, SORTS } from './labels';
import { RuleEditor } from './rules';

const GB = 1e9;
const HELP: Partial<Record<Attribute, string>> = {
  language: 'Read from the file name and the add-on’s text, so many sources do not say. A source with several languages is only excluded when all of them are.',
  releaseGroup: 'The name at the end of a release, after the last hyphen.',
  availability: 'Whether a source can start now. Links from add-ons are direct; torrents are ready when one of your services holds them.',
};

export function Filters() {
  const { data } = useEngineState();
  const [filters, save] = useSection('filters');
  const [sorting, saveSorting] = useSection('sorting');
  const set = (changes: Partial<typeof filters>) => save((now) => ({ ...now, ...changes }));

  const sorted = [sorting.rules, ...(sorting.movie ? [sorting.movie] : []), ...(sorting.tv ? [sorting.tv] : [])];
  const hint = (key: SortKeyName) => (sorted.every((rules) => rules.some((rule) => rule.key === key)) ? null : (
    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-warn">
      Your sorting does not look at this yet.
      <Button size="sm" onClick={() => {
        const add = (rules: typeof sorting.rules) => (rules.some((rule) => rule.key === key) ? rules : [...rules, { key, reverse: false }]);
        saveSorting((now) => ({ ...now, rules: add(now.rules), movie: now.movie && add(now.movie), tv: now.tv && add(now.tv) }));
      }}>Sort by {SORTS[key][0].toLowerCase()} too</Button>
    </p>
  ));

  const attribute = (key: Attribute) => (
    <RuleEditor key={key} label={ATTRIBUTE_LABELS[key]} rule={filters.attributes[key]} options={optionsFor(key, data!)} placeholder="Group name" help={HELP[key]} sortingHint={hint(key)} onChange={(rule) => save((now) => ({ ...now, attributes: { ...now.attributes, [key]: rule } }))} />
  );
  const size = (type: MediaType, label: string) => {
    const range = filters.size[type];
    const change = (side: 'min' | 'max', value: number | null) => save((now) => {
      const next = { ...now.size[type], [side]: value === null ? null : Math.round(value * GB) };
      // The side that was just typed wins, so the range is never upside down.
      if (next.min !== null && next.max !== null && next.min > next.max) next[side === 'min' ? 'max' : 'min'] = null;
      return { ...now, size: { ...now.size, [type]: next } };
    });
    return (
      <Setting label={label} help="Sources of unknown size stay.">
        <span className="flex items-center gap-2.5 text-sm text-faint">
          <NumberField aria-label={`${label}, at least`} unit="GB" placeholder="Any" value={range.min === null ? null : range.min / GB} onCommit={(value) => change('min', value)} className="w-28" />to
          <NumberField aria-label={`${label}, at most`} unit="GB" placeholder="Any" value={range.max === null ? null : range.max / GB} onCommit={(value) => change('max', value)} className="w-28" />
        </span>
      </Setting>
    );
  };

  return (
    <>
      <Group title="The file" description="Required and preferred are separate: require what you cannot do without, and prefer what you would like. The list of sources always says how many were left out, and why.">
        <Setting label="Leave out what cannot play" help="Formats this app cannot show, and torrents without a service to open them."><Switch label="Leave out what cannot play" checked={filters.hideUnplayable} onChange={(hideUnplayable) => set({ hideUnplayable })} /></Setting>
        {FILE_ATTRIBUTES.map(attribute)}
      </Group>
      <Group title="Who offers it" description="Judged before duplicates are merged, so a copy you exclude never hides one you would accept.">{OFFER_ATTRIBUTES.map(attribute)}</Group>
      <Group title="Words and patterns">
        <RuleEditor label="Words" rule={filters.keywords} placeholder="remastered, director’s cut" help="Whole words in the file name or in the add-on’s text. Upper and lower case are the same. Separate several with commas." sortingHint={hint('keyword')} onChange={(keywords) => set({ keywords })} />
        <RuleEditor label="Patterns" patterns rule={filters.patterns} placeholder="\bS\d{2}\b" help="Regular expressions, tested on the file name. Write /pattern/ to make upper and lower case count. Patterns that could run forever are refused." sortingHint={hint('pattern')} onChange={(patterns) => set({ patterns })} />
      </Group>
      <Group title="Size and numbers">
        {size('movie', 'Film size')}{size('tv', 'Episode size')}
        <Setting label="Fewest seeders" help="Only for torrents that still have to be fetched."><NumberField aria-label="Fewest seeders" whole max={100_000} placeholder="Any" value={filters.minSeeders} onCommit={(minSeeders) => set({ minSeeders })} className="w-28" /></Setting>
        <Setting label="Fewest points" help="From your own point rules under Sorting."><NumberField aria-label="Fewest points" min={-1e6} max={1e6} placeholder="Any" value={filters.minScore} onCommit={(minScore) => set({ minScore })} className="w-28" /></Setting>
      </Group>
      <Group title="Limits" description="Counted from the top of the sorted list, so the best ones stay.">
        {LIMIT_KEYS.map((key) => <Setting key={key} label={LIMITS[key]}><NumberField aria-label={`Limit ${LIMITS[key].toLowerCase()}`} whole min={1} max={500} placeholder={key === 'total' ? '500' : 'No limit'} value={filters.limits[key]} onCommit={(value) => save((now) => ({ ...now, limits: { ...now.limits, [key]: value } }))} className="w-28" /></Setting>)}
      </Group>
    </>
  );
}
