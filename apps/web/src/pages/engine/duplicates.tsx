import { DEDUPE_KEYS } from '@sofiflix/shared';
import { Group, Setting } from '@/components/settings';
import { Checkbox, NumberField, Select, Switch } from '@/components/ui/form';
import { useEngineState, useSection } from '@/lib/queries';
import { DEDUPE, optionsFor } from './labels';

export function Duplicates() {
  const { data } = useEngineState();
  const [dedupe, save] = useSection('dedupe');
  const set = (changes: Partial<typeof dedupe>) => save((now) => ({ ...now, ...changes }));
  const toggle = <T extends string>(list: T[], value: T, on: boolean) => (on ? [...list, value] : list.filter((other) => other !== value));
  const addons = optionsFor('addon', data!) ?? [];
  return (
    <>
      <Group title="Duplicates" description="Add-ons often find the same file. Merged ones appear once, with the names of everyone who had them.">
        <Setting label="Merge duplicates"><Switch label="Merge duplicates" checked={dedupe.enabled} onChange={(enabled) => set({ enabled })} /></Setting>
      </Group>
      {dedupe.enabled && (
        <>
          <Group title="What counts as the same" description="Two sources are merged when any of these is true.">
            <div className="space-y-1">{DEDUPE_KEYS.map((key) => <Checkbox key={key} label={DEDUPE[key][0]} help={DEDUPE[key][1]} checked={dedupe.by.includes(key)} onChange={(on) => save((now) => ({ ...now, by: toggle(now.by, key, on) }))} />)}</div>
            <div className="mt-4"><Setting label="Allowed difference in size" help="Add-ons round sizes differently. Two files further apart than this are never merged, except by torrent."><NumberField aria-label="Allowed difference in size" unit="%" max={50} value={dedupe.sizeTolerance} onCommit={(value) => set({ sizeTolerance: value ?? 5 })} className="w-28" /></Setting></div>
          </Group>
          <Group title="Which copy stays">
            <Setting label="Keep"><Select label="Keep" value={dedupe.keep} onChange={(keep) => set({ keep })} options={[{ value: 'one', label: 'One copy' }, { value: 'per-service', label: 'One from each service' }, { value: 'per-addon', label: 'One from each add-on' }]} /></Setting>
            <Setting label="When copies work equally well" help="A copy that can start right away always wins over one that has to be fetched."><Select label="When copies work equally well" value={dedupe.prefer} onChange={(prefer) => set({ prefer })} options={[{ value: 'service', label: 'Highest service wins' }, { value: 'addon', label: 'Highest add-on wins' }, { value: 'sorting', label: 'Your sorting decides' }]} /></Setting>
            <Setting label="Drop copies that must be fetched" help="Leaves them out when another copy of the same file is ready."><Switch label="Drop copies that must be fetched" checked={dedupe.dropUncached} onChange={(dropUncached) => set({ dropUncached })} /></Setting>
          </Group>
          {addons.length > 0 && (
            <Group title="Never merge" description="Sources from these add-ons are always listed on their own.">
              <div className="space-y-1">{addons.map(({ value, label }) => <Checkbox key={value} label={label} checked={dedupe.exempt.includes(value)} onChange={(on) => save((now) => ({ ...now, exempt: toggle(now.exempt, value, on) }))} />)}</div>
            </Group>
          )}
        </>
      )}
    </>
  );
}
