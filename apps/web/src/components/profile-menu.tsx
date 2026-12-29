import { Popover } from 'radix-ui';
import { useState } from 'react';
import { Link } from 'react-router';
import { useChooseProfile, useProfile } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Avatar } from './avatar';

/** Who is watching, and a quick way to hand over to somebody else. */
export function ProfileMenu({ className }: { className?: string }) {
  const { me, profiles } = useProfile();
  const [open, setOpen] = useState(false);
  const choose = useChooseProfile();
  if (!me) return null;
  const item = 'flex w-full items-center gap-3 px-3 py-2 text-left text-[15px] text-soft transition hover:bg-raised hover:text-ink disabled:opacity-45';
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger aria-label={`Profile: ${me.name}`} title={me.name} className={cn('grid size-11 place-items-center', className)}><Avatar profile={me} small /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={12} aria-label="Profiles" className="z-50 flex max-h-(--radix-popover-content-available-height) w-60 animate-fade flex-col border border-line border-t-2 border-t-action bg-surface p-1.5 shadow-2xl">
          {profiles.length > 1 && (
            <div className="min-h-0 overflow-y-auto overscroll-contain">
              {profiles.filter(({ id }) => id !== me.id).map((profile) => (
                <button key={profile.id} type="button" disabled={choose.isPending} onClick={() => choose.mutate(profile.id)} className={item}><Avatar profile={profile} small /><span className="truncate">{profile.name}</span></button>
              ))}
            </div>
          )}
          <Link to="/profiles" onClick={() => setOpen(false)} className={cn(item, 'shrink-0', profiles.length > 1 && 'mt-1.5 border-t border-line pt-3')}>{profiles.length > 1 ? 'Manage profiles' : 'Add a profile'}</Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
