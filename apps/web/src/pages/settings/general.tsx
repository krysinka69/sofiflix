import type { Preferences } from '@sofiflix/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Download, LogOut } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input, Segmented, Select, Switch, type Option } from '@/components/ui/form';
import { Confirm } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { queryClient, useLibraryMutation, usePreferences, useProfile, useSavePreferences, useSettings } from '@/lib/queries';
import { cn, formatDate } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { FormError, Group, Setting } from '@/components/settings';
import { StyleEditor, useSubtitleStyle } from '@/player/subtitle-style';

function usePreference() {
  const preferences = usePreferences();
  const { mutate } = useSavePreferences();
  return { preferences, set: (changes: Partial<Preferences>) => mutate(changes) };
}

const LANGUAGES: Option<string>[] = [
  ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['cs-CZ', 'Čeština'], ['sk-SK', 'Slovenčina'], ['de-DE', 'Deutsch'], ['fr-FR', 'Français'], ['es-ES', 'Español'], ['it-IT', 'Italiano'], ['pl-PL', 'Polski'], ['pt-BR', 'Português (Brasil)'], ['nl-NL', 'Nederlands'], ['ja-JP', '日本語'],
].map(([value, label]) => ({ value: value!, label: label! }));
const regionNames = new Intl.DisplayNames(undefined, { type: 'region' });
const REGIONS: Option<string>[] = ['US', 'GB', 'CZ', 'SK', 'DE', 'AT', 'FR', 'ES', 'IT', 'PL', 'NL', 'BR', 'JP', 'CA', 'AU'].map((value) => ({ value, label: regionNames.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label));
const languageNames = new Intl.DisplayNames(undefined, { type: 'language' });
const SPOKEN_LANGUAGES: Option<string>[] = ['en', 'cs', 'sk', 'de', 'fr', 'es', 'it', 'pl', 'pt', 'ja'].map((value) => ({ value, label: languageNames.of(value) ?? value }));
const ANY = 'any';
const SOUND_LANGUAGES: Option<string>[] = [...SPOKEN_LANGUAGES, { value: ANY, label: 'No preference' }];

export function Catalogue() {
  const { preferences, set } = usePreference();
  const { data } = useSettings();
  const client = useQueryClient();
  const [token, setToken] = useState('');
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: ['settings'] }), client.invalidateQueries({ queryKey: ['catalog'] })]);
  const save = useMutation({ mutationFn: () => api('/settings/tmdb', { method: 'PUT', body: { token: token.trim() } }), onError: () => {}, onSuccess: () => { setToken(''); toast('TMDB key saved'); return refresh(); } });
  const remove = useMutation({ mutationFn: () => api('/settings/tmdb', { method: 'DELETE' }), onSuccess: () => { toast('TMDB key removed'); return refresh(); } });
  const main = useProfile().me?.main;
  const { configured, source } = data!.tmdb;
  return (
    <>
      {main && <Group title="TMDB" description={<>Titles, artwork and episode lists come from TMDB. Create a free key under <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" className="link">API settings</a> there, and paste the API Read Access Token.</>}>
        <p className={cn('mb-4 flex items-center gap-2 text-[15px]', configured ? 'text-soft' : 'text-danger')}>
          {configured && <Check aria-hidden className="size-4.5" />}
          {source === 'settings' ? 'Using the key you entered here. It is stored encrypted.' : source === 'secret' ? 'Using the key set as a Cloudflare secret.' : 'No key yet, so the catalogue is empty.'}
        </p>
        <form className="flex flex-wrap gap-2.5" onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
          <Input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} aria-label="TMDB key" placeholder={configured ? 'Paste a new key to replace it' : 'Paste your key'} className="min-w-56 flex-1" />
          <Button type="submit" variant="primary" disabled={!token.trim() || save.isPending}>{save.isPending ? 'Checking' : 'Save key'}</Button>
          {source === 'settings' && <Button variant="ghost" onClick={() => remove.mutate()} disabled={remove.isPending}>Remove</Button>}
        </form>
        <FormError error={save.error} />
      </Group>}
      <Group title="Language and region">
        <Setting label="Catalogue language" help="Titles and descriptions, where TMDB has a translation."><Select label="Catalogue language" value={preferences.language} options={LANGUAGES} onChange={(language) => set({ language })} /></Setting>
        <Setting label="Region" help="Decides cinema dates and age ratings."><Select label="Region" value={preferences.region} options={REGIONS} onChange={(region) => set({ region })} /></Setting>
        <Setting label="Include adult titles"><Switch label="Include adult titles" checked={preferences.includeAdult} onChange={(includeAdult) => set({ includeAdult })} /></Setting>
      </Group>
      <p className="text-sm leading-relaxed text-faint">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
    </>
  );
}

export function Playback() {
  const { preferences, set } = usePreference();
  const [style, setStyle] = useSubtitleStyle();
  const main = useProfile().me?.main;
  return (
    <>
      <Group title="Sources" description={main && <>What is shown, and in which order, is set up under <Link to="/engine/filters" className="link">Engine</Link>.</>}>
        <Setting label="Start the best source" help="Skips the list and plays the top match."><Switch label="Start the best source" checked={preferences.autoSelectSource} onChange={(autoSelectSource) => set({ autoSelectSource })} /></Setting>
      </Group>
      <Group title="Player">
        <Setting label="Resume where you stopped"><Switch label="Resume where you stopped" checked={preferences.resumePlayback} onChange={(resumePlayback) => set({ resumePlayback })} /></Setting>
        <Setting label="Play the next episode by itself"><Switch label="Play the next episode by itself" checked={preferences.autoplayNext} onChange={(autoplayNext) => set({ autoplayNext })} /></Setting>
        <Setting label="Skip buttons jump by"><Select label="Skip buttons jump by" value={String(preferences.seekStep)} options={[5, 10, 15, 30].map((n) => ({ value: String(n), label: `${n} seconds` }))} onChange={(value) => set({ seekStep: Number(value) as Preferences['seekStep'] })} /></Setting>
      </Group>
      <Group title="Sound">
        <Setting label="Preferred language" help="Films with several languages start in this one. Sources only in other languages go to the end of the list."><Select label="Preferred sound language" value={preferences.audioLanguage ?? ANY} options={SOUND_LANGUAGES} onChange={(value) => set({ audioLanguage: value === ANY ? null : value })} /></Setting>
      </Group>
      <Group title="Subtitles">
        <Setting label="Preferred language"><Select label="Preferred subtitle language" value={preferences.subtitleLanguage} options={SPOKEN_LANGUAGES} onChange={(subtitleLanguage) => set({ subtitleLanguage })} /></Setting>
        <div className="max-w-xl pt-3"><StyleEditor style={style} onChange={setStyle} /></div>
      </Group>
    </>
  );
}


export function Appearance() {
  const { preferences, set } = usePreference();
  return (
    <Group title="Appearance">
      <Setting label="Poster size"><Segmented label="Poster size" value={preferences.cardSize} options={[{ value: 'compact', label: 'Small' }, { value: 'comfortable', label: 'Medium' }, { value: 'large', label: 'Large' }]} onChange={(cardSize) => set({ cardSize })} /></Setting>
      <Setting label="Reduce motion" help="Also stops the featured titles from changing by themselves."><Switch label="Reduce motion" checked={preferences.reduceMotion} onChange={(reduceMotion) => set({ reduceMotion })} /></Setting>
    </Group>
  );
}

export function Data() {
  const { data } = useSettings();
  const main = useProfile().me?.main;
  const client = useQueryClient();
  const clearCache = useMutation({
    mutationFn: () => api('/settings/cache', { method: 'DELETE' }),
    onSuccess: () => { toast('Cache cleared'); return Promise.all(['settings', 'catalog', 'library', 'sources'].map((key) => client.invalidateQueries({ queryKey: [key] }))); },
  });
  const clearHistory = useLibraryMutation(() => api('/library/history', { method: 'DELETE' }), 'History cleared');
  const signOut = useMutation({ mutationFn: (everywhere: boolean) => api(`/session${everywhere ? '?everywhere=1' : ''}`, { method: 'DELETE' }), onSuccess: () => { queryClient.clear(); window.location.assign('/'); } });
  return (
    <>
      {main && <Group title="Cache">
        <Setting label="Catalogue cache" help={data?.cacheClearedAt ? `TMDB answers are kept for a few hours to load faster. Last cleared ${formatDate(data.cacheClearedAt)}.` : 'TMDB answers are kept for a few hours to load faster.'}><Button onClick={() => clearCache.mutate()} disabled={clearCache.isPending}>Clear cache</Button></Setting>
      </Group>}
      <Group title="Your data">
        <Setting label="Download a copy" help="Your lists, history and preferences as a JSON file. Keys are left out."><Button asChild><a href="/api/settings/export" download><Download />Export</a></Button></Setting>
        <Setting label="Watch history" help="Removes what you watched and your saved positions. Lists stay, and so does the history of other profiles.">
          <Confirm title="Clear all history?" description="This removes everything you have watched, your saved positions and Continue watching. It cannot be undone." action="Clear history" onConfirm={() => clearHistory.mutate(undefined)}>{(open) => <Button variant="danger" onClick={open}>Clear history</Button>}</Confirm>
        </Setting>
      </Group>
      <Group title="Session">
        <Setting label="This device"><Button onClick={() => signOut.mutate(false)}><LogOut />Sign out</Button></Setting>
        <Setting label="Every device" help="Ends all sessions, including this one."><Button onClick={() => signOut.mutate(true)}>Sign out everywhere</Button></Setting>
      </Group>
    </>
  );
}
