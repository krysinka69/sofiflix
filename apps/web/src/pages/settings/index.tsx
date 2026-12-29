import { Navigate, useParams } from 'react-router';
import { PageHeader, SectionTabs } from '@/components/shell';
import { ErrorState, Skeleton } from '@/components/states';
import { useSettings } from '@/lib/queries';
import { Appearance, Catalogue, Data, Playback } from './general';

const SECTIONS = { catalogue: ['Catalogue', Catalogue], playback: ['Playback', Playback], appearance: ['Appearance', Appearance], data: ['Cache and data', Data] } as const;
type Section = keyof typeof SECTIONS;

export default function Settings() {
  const { section } = useParams();
  const settings = useSettings();
  if (!section || !Object.hasOwn(SECTIONS, section)) return <Navigate to="/settings/catalogue" replace />;
  const [title, Content] = SECTIONS[section as Section];
  return (
    <>
      <PageHeader title="Settings" />
      <div className="gutter grid max-w-6xl gap-x-16 gap-y-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <SectionTabs label="Settings" base="/settings" sections={SECTIONS} />
        <section aria-label={title} className="min-w-0 max-w-2xl">
          {settings.error && !settings.data ? <ErrorState error={settings.error} onRetry={() => void settings.refetch()} /> : settings.data ? <Content /> : <Skeleton className="h-64" />}
        </section>
      </div>
    </>
  );
}
