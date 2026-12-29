import { MAX_PROFILES, PROFILE_COLORS, type Profile, type ProfileColor } from '@sofiflix/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Avatar, COLORS } from '@/components/avatar';
import { Lift } from '@/components/lift';
import { HoverLine } from '@/components/poster-card';
import { FormError } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Confirm, Dialog } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { pictureFromFile, pictureFromLink, pictureLink } from '@/lib/picture';
import { useChangeProfiles, useChooseProfile, useProfile } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { cn } from '@/lib/utils';

/** From here on the tiles are smaller, so that most people are found without scrolling. */
const MANY = 8;

/** The colour the fewest have, so that letters stay easy to tell apart. */
const freshColor = (taken: ProfileColor[]) => PROFILE_COLORS.map((one) => ({ one, used: taken.filter((other) => other === one).length })).reduce((least, next) => (next.used < least.used ? next : least)).one;

/** Adds a profile, or changes the given one. */
function Editor({ profile, taken, onClose }: { profile: Profile | null; taken: ProfileColor[]; onClose: () => void }) {
  const [name, setName] = useState(profile?.name ?? '');
  const [color, setColor] = useState<ProfileColor>(profile?.color ?? freshColor(taken));
  const [picture, setPicture] = useState(profile?.picture ?? null);
  const [text, setText] = useState('');
  const behind = /#\w+/.exec(COLORS[color].fill)![0];

  // A pasted link is looked up at once, and the picture stands in the form before anything is saved.
  const settled = useDebounced(text, 350) === text;
  const link = settled ? pictureLink(text) : null;
  const linked = useQuery({ queryKey: ['picture', link], queryFn: ({ signal }) => pictureFromLink(link!, behind, signal), enabled: !!link, retry: false, staleTime: Infinity, gcTime: 0 });
  const file = useMutation({ mutationFn: (chosen: File) => pictureFromFile(chosen, behind), onError: () => {}, onSuccess: (cut) => { setPicture(cut); setText(''); } });
  const typing = !!text.trim();
  const shown = typing ? (link && linked.data) || picture : picture;
  const waiting = typing && !linked.data;

  const save = useChangeProfiles(() => {
    const changed = shown !== (profile?.picture ?? null) && { picture: shown && shown.slice(shown.indexOf(',') + 1) };
    return api<Profile[]>(profile ? `/profiles/${profile.id}` : '/profiles', { method: profile ? 'PUT' : 'POST', body: { name: name.trim(), color, ...changed } });
  }, onClose);
  const remove = useChangeProfiles(() => api<Profile[]>(`/profiles/${profile!.id}`, { method: 'DELETE' }), onClose);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title={profile ? 'Edit profile' : 'Add a profile'}>
      <form onSubmit={(event) => { event.preventDefault(); if (name.trim() && !waiting) save.mutate(); }}>
        <div className="flex items-end gap-4">
          <Avatar profile={{ name, color, picture: shown }} className={cn('w-20 shrink-0 transition-opacity', link && linked.isFetching && 'opacity-45')} />
          <div className="min-w-0 flex-1">
            <label htmlFor="profile-name" className="mb-2 block text-sm text-soft">Name</label>
            <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={20} autoFocus autoComplete="off" required />
          </div>
        </div>
        <div className="mt-5">
          <label htmlFor="profile-picture" className="mb-2 block text-sm text-soft">Picture</label>
          <Input id="profile-picture" value={text} onChange={(event) => { setText(event.target.value); file.reset(); }} placeholder="Paste a link to a picture" autoComplete="off" autoCapitalize="none" spellCheck={false} inputMode="url" />
          <div className="mt-2.5 flex items-center gap-2">
            <Button size="sm" asChild>
              <label className="cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus">
                Choose a photo
                <input type="file" accept="image/*" className="sr-only" onChange={({ target }) => { if (target.files?.[0]) file.mutate(target.files[0]); target.value = ''; }} />
              </label>
            </Button>
            {shown && <Button size="sm" variant="ghost" onClick={() => { setPicture(null); setText(''); }}>Remove picture</Button>}
          </div>
          <p role="status" className="text-[15px] text-soft">{link && linked.isFetching && <span className="mt-3 block">Getting the picture</span>}</p>
          <FormError error={link ? linked.error : typing && settled ? new Error('That does not look like a link.') : file.error} />
        </div>
        {!shown && <div role="radiogroup" aria-label="Colour" className="mt-5 grid grid-cols-8 gap-2">
          {PROFILE_COLORS.map((one) => (
            <button key={one} type="button" role="radio" aria-checked={one === color} aria-label={COLORS[one].name} title={COLORS[one].name} onClick={() => setColor(one)} className={cn('aspect-square rounded-still outline-offset-2 transition', COLORS[one].fill, one === color ? 'outline-2 outline-ink' : 'hover:brightness-125')} />
          ))}
        </div>}
        <FormError error={save.error ?? remove.error} />
        <div className="mt-7 flex items-center gap-2">
          {profile && !profile.main && (
            <Confirm title={`Delete ${profile.name}?`} description="Their history, positions, lists and preferences are deleted too. This cannot be undone." action="Delete profile" onConfirm={() => remove.mutate()}>
              {(open) => <Button variant="danger" onClick={open} disabled={remove.isPending}>Delete</Button>}
            </Confirm>
          )}
          <Button type="submit" variant="primary" className="ml-auto" disabled={!name.trim() || waiting || save.isPending}>{save.isPending ? 'Saving' : 'Save'}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Comes up after signing in, and again from the menu, where profiles are added and changed. */
export function Profiles() {
  const { me, profiles } = useProfile();
  const [managing, setManaging] = useState(!!me);
  const [editing, setEditing] = useState<Profile | 'new' | null>(null);
  const choose = useChooseProfile();
  const tile = profiles.length > MANY ? 'w-[calc((100%-2*var(--gap))/3)] sm:w-32 lg:w-36' : 'w-[calc((100%-var(--gap))/2)] sm:w-40 lg:w-44';
  return (
    <main className="gutter grid min-h-dvh content-center gap-y-10 py-14 lg:gap-y-14">
      <Lift key={String(managing)} text={managing ? 'Profiles' : 'Who’s watching?'} className="text-title" />
      <ul className="flex flex-wrap gap-x-(--gap) gap-y-8">
        {profiles.map((profile) => (
          <li key={profile.id} className={tile}>
            <button type="button" disabled={choose.isPending} onClick={() => (managing ? setEditing(profile) : choose.mutate(profile.id))} aria-label={managing ? `Edit ${profile.name}` : profile.name} className="group @container block w-full text-left">
              <span className="relative block overflow-hidden rounded-cover">
                <Avatar profile={profile} />
                {managing && <span aria-hidden className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-[7px] bg-ground/85 text-ink transition group-hover:bg-ink group-hover:text-ground @[9.5rem]:top-2.5 @[9.5rem]:right-2.5 @[9.5rem]:size-9 @[9.5rem]:rounded-still"><Pencil className="size-3 @[9.5rem]:size-4" /></span>}
                <HoverLine />
              </span>
              <span className="cover-title mt-3.5 block truncate">{profile.name}</span>
            </button>
          </li>
        ))}
        {profiles.length < MAX_PROFILES && (
          <li className={tile}>
            <button type="button" onClick={() => setEditing('new')} className="group @container block w-full text-left">
              <span className="relative grid aspect-square place-items-center overflow-hidden rounded-cover border border-field text-soft transition group-hover:border-ink group-hover:text-ink"><Plus className="size-9" strokeWidth={1.5} /></span>
              <span className="cover-title mt-3.5 block text-soft">Add a profile</span>
            </button>
          </li>
        )}
      </ul>
      <div className="flex gap-2.5">
        {me && managing ? <Button variant="primary" asChild><Link to="/">Done</Link></Button> : <Button onClick={() => setManaging(!managing)}>{managing ? 'Done' : 'Manage profiles'}</Button>}
      </div>
      {editing && <Editor profile={editing === 'new' ? null : editing} taken={profiles.map(({ color }) => color)} onClose={() => setEditing(null)} />}
    </main>
  );
}
