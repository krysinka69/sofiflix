import { ATTRIBUTES, compilePattern, SORT_KEYS, type Attribute, type ScoreRule, type SortRule } from '@sofiflix/shared';
import { ArrowDownUp, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Group, Notice } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { NumberField, Segmented, Select, TextField } from '@/components/ui/form';
import { SortableList } from '@/components/ui/sortable';
import { useEngineState, useSection } from '@/lib/queries';
import { ATTRIBUTE_LABELS, describeSort, newId, optionsFor, SORTS } from './labels';

type Scope = 'rules' | 'movie' | 'tv';

function Criteria({ rules, onChange }: { rules: SortRule[]; onChange: (rules: SortRule[]) => void }) {
  const unused = SORT_KEYS.filter((key) => !rules.some((rule) => rule.key === key));
  return (
    <>
      <SortableList items={rules} idOf={(rule) => rule.key} nameOf={(rule) => SORTS[rule.key][0]} onMove={onChange} className="-space-y-px">
        {(rule, handle, index) => (
          <div className="flex items-center gap-2 border border-line bg-ground py-1.5 pr-2 pl-2">
            {handle}<span className="w-6 shrink-0 text-sm text-faint">{index + 1}</span>
            <span className="min-w-0 grow leading-snug sm:flex sm:items-baseline sm:gap-3"><span className="block font-medium">{SORTS[rule.key][0]}</span><span className="block text-sm text-faint">{describeSort(rule)}</span></span>
            <Button variant="ghost" size="sm" aria-label={`Turn ${SORTS[rule.key][0]} round`} onClick={() => onChange(rules.map((other) => (other === rule ? { ...rule, reverse: !rule.reverse } : other)))}><ArrowDownUp /><span className="max-sm:hidden">Reverse</span></Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Remove ${SORTS[rule.key][0]}`} onClick={() => onChange(rules.filter((other) => other !== rule))}><X /></Button>
          </div>
        )}
      </SortableList>
      {!rules.length && <p className="text-soft">With no rules, sources stay in the order of your add-ons.</p>}
      {unused.length > 0 && <div className="mt-3"><Select label="Add a rule" placeholder="Add a rule" value={null} onChange={(key) => onChange([...rules, { key, reverse: false }])} options={unused.map((key) => ({ value: key, label: SORTS[key][0] }))} /></div>}
    </>
  );
}

const KINDS = [{ value: 'attribute', label: 'Property' }, { value: 'keyword', label: 'Word' }, { value: 'pattern', label: 'Pattern' }] as const;

function Points({ rule, onChange, onRemove }: { rule: ScoreRule; onChange: (rule: ScoreRule) => void; onRemove: () => void }) {
  const { data } = useEngineState();
  const [problem, setProblem] = useState<string | null>(null);
  const attribute = rule.attribute ?? 'resolution';
  const options = rule.kind === 'attribute' ? optionsFor(attribute, data!) : null;
  const setValue = (value: string) => {
    const checked = rule.kind === 'pattern' ? compilePattern(value) : null;
    const wrong = !value ? 'Enter something to look for.' : checked && 'problem' in checked ? checked.problem : null;
    setProblem(wrong);
    if (!wrong) onChange({ ...rule, value });
  };
  const setAttribute = (next: Attribute) => onChange({ ...rule, attribute: next, value: optionsFor(next, data!)?.[0]?.value ?? 'GROUP' });
  const setKind = (kind: ScoreRule['kind']) => onChange({ ...rule, kind, attribute: kind === 'attribute' ? 'resolution' : null, value: kind === 'attribute' ? '2160p' : 'remastered' });
  return (
    <li className="border-t border-line py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select label="What to look at" value={rule.kind} onChange={setKind} options={KINDS} className="min-w-28" />
        {rule.kind === 'attribute' && <Select label="Property" value={attribute} onChange={setAttribute} options={ATTRIBUTES.map((key) => ({ value: key, label: ATTRIBUTE_LABELS[key] }))} />}
        {options ? <Select label="Value" value={rule.value} onChange={setValue} options={options} className="min-w-40 flex-1" /> : <TextField aria-label="Value" value={rule.value} spellCheck={false} onCommit={setValue} className="w-auto min-w-40 flex-1" />}
        <NumberField aria-label="Points" min={-1e6} max={1e6} unit="pts" value={rule.points} onCommit={(points) => onChange({ ...rule, points: points ?? 0 })} />
        <Button variant="ghost" size="icon-sm" aria-label="Remove these points" onClick={onRemove}><X /></Button>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
    </li>
  );
}

export function Sorting() {
  const [sorting, save] = useSection('sorting');
  const [scope, setScope] = useState<Scope>('rules');
  const rules = sorting[scope];
  const scoresUsed = [sorting.rules, sorting.movie, sorting.tv].some((list) => list?.some((rule) => rule.key === 'score'));
  const setScores = (change: (scores: ScoreRule[]) => ScoreRule[]) => save((now) => ({ ...now, scores: change(now.scores) }));
  return (
    <>
      <Group title="Order of sources" description={<>The first rule decides. Each one after it only matters between sources that are still equal. What you prefer is set under <Link to="/engine/filters" className="link">Filters</Link>.</>}>
        <div className="mb-5"><Segmented label="For" value={scope} onChange={setScope} options={[{ value: 'rules', label: 'Everything' }, { value: 'movie', label: 'Films' }, { value: 'tv', label: 'Shows' }]} /></div>
        {rules
          ? <><Criteria rules={rules} onChange={(next) => save((now) => ({ ...now, [scope]: next }))} />{scope !== 'rules' && <Button variant="ghost" size="sm" className="mt-3" onClick={() => save((now) => ({ ...now, [scope]: null }))}>Use the same order as everything else</Button>}</>
          : <div><p className="text-soft">{scope === 'movie' ? 'Films' : 'Shows'} are sorted like everything else.</p><Button className="mt-4" onClick={() => save((now) => ({ ...now, [scope]: now.rules }))}>Give them their own order</Button></div>}
      </Group>
      <Group title="Your own points" description="Every rule that fits a source adds its points, and negative ones take away. The total is used by the rule called Your points, and by the filter for fewest points.">
        {!scoresUsed && sorting.scores.length > 0 && <div className="mb-3"><Notice>None of your orders uses points yet. Add the rule Your points above.</Notice></div>}
        <ul>{sorting.scores.map((rule) => <Points key={rule.id} rule={rule} onChange={(next) => setScores((scores) => scores.map((other) => (other.id === rule.id ? next : other)))} onRemove={() => setScores((scores) => scores.filter((other) => other.id !== rule.id))} />)}</ul>
        <Button className="mt-3" size="sm" onClick={() => setScores((scores) => [...scores, { id: newId(), label: '', kind: 'attribute', attribute: 'resolution', value: '1080p', points: 10 }])}><Plus />Add points</Button>
      </Group>
    </>
  );
}
