import { Check, LoaderCircle } from 'lucide-react';
import { Navigate, useParams } from 'react-router';
import { PageHeader, SectionTabs } from '@/components/shell';
import { EmptyState, ErrorState, Skeleton } from '@/components/states';
import { Select } from '@/components/ui/form';
import { api } from '@/lib/api';
import { useEngineAction, useEngineSaving, useEngineState, useProfile } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { About } from './about';
import { Addons } from './addons';
import { Duplicates } from './duplicates';
import { Filters } from './filters';
import { Formatter } from './formatter';
import { Services } from './services';
import { Sorting } from './sorting';

const SECTIONS = {
  about: ['About', About], services: ['Services', Services], addons: ['Add-ons', Addons], filters: ['Filters', Filters], sorting: ['Sorting', Sorting], duplicates: ['Duplicates', Duplicates], formatter: ['Formatter', Formatter],
} as const;
type Section = keyof typeof SECTIONS;

/** Which configuration is being edited, and whether it has been saved. */
function CurrentConfiguration() {
  const { data } = useEngineState();
  const saving = useEngineSaving();
  const activate = useEngineAction((id: string) => api(`/engine/configs/${id}/activate`, { method: 'POST' }), { everything: true });
  if (!data) return null;
  return (
    <div className="flex items-center gap-4">
      <p role="status" className="flex items-center gap-1.5 text-sm text-faint">{saving ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Check aria-hidden className="size-4" />}{saving ? 'Saving' : 'Saved'}</p>
      {data.configs.length > 1
        ? <Select label="Configuration" value={data.active.id} onChange={(id) => activate.mutate(id)} options={data.configs.map(({ id, name }) => ({ value: id, label: name }))} />
        : <p className="text-[15px] font-medium">{data.active.name}</p>}
    </div>
  );
}

export default function Engine() {
  const { section } = useParams();
  const engine = useEngineState();
  const { me, main } = useProfile();
  if (!me?.main) return <><PageHeader title="Engine" /><div className="gutter"><EmptyState title="Shared by everybody">Add-ons, filters and keys are the same for all profiles. Only {main?.name ?? 'the main profile'} can change them.</EmptyState></div></>;
  if (!section || !Object.hasOwn(SECTIONS, section)) return <Navigate to="/engine/about" replace />;
  const [title, Content] = SECTIONS[section as Section];
  return (
    <>
      <PageHeader title="Engine"><CurrentConfiguration /></PageHeader>
      <div className="gutter grid max-w-7xl gap-x-16 gap-y-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <SectionTabs label="Engine" base="/engine" sections={SECTIONS} />
        {/* Drafts belong to the configuration they were typed in. */}
        <section key={engine.data?.active.id} aria-label={title} className={cn('min-w-0', section === 'addons' || section === 'formatter' ? 'max-w-4xl' : 'max-w-3xl')}>
          {engine.error && !engine.data ? <ErrorState error={engine.error} onRetry={() => void engine.refetch()} /> : engine.data ? <Content /> : <Skeleton className="h-64" />}
        </section>
      </div>
    </>
  );
}
