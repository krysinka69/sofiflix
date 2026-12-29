import type { Profile, ProfileColor } from '@sofiflix/shared';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export const COLORS: Record<ProfileColor, { name: string; fill: string }> = {
  slate: { name: 'Slate', fill: 'bg-[#4d5c69] text-white' }, sea: { name: 'Sea', fill: 'bg-[#2c6e78] text-white' }, moss: { name: 'Moss', fill: 'bg-[#5b6d46] text-white' }, sand: { name: 'Sand', fill: 'bg-[#c2a878] text-ground' },
  clay: { name: 'Clay', fill: 'bg-[#a0613f] text-white' }, rose: { name: 'Rose', fill: 'bg-[#a8647a] text-white' }, plum: { name: 'Plum', fill: 'bg-[#6b4d7c] text-white' }, ash: { name: 'Ash', fill: 'bg-[#dcd9d2] text-ground' },
};

/** Their picture, or the first letter on their colour. It fills whatever holds it, or is as small as an icon. */
export function Avatar({ profile: { name, color, picture }, small = false, className }: { profile: Pick<Profile, 'name' | 'color' | 'picture'>; small?: boolean; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <span aria-hidden className={cn('@container grid aspect-square place-items-center overflow-hidden', small ? 'w-7 shrink-0 rounded-[7px]' : 'w-full rounded-cover', COLORS[color].fill, className)}>
      {picture && picture !== broken
        ? <img src={picture} alt="" draggable={false} onError={() => setBroken(picture)} className="size-full object-cover" />
        : <span className="display text-[52cqi] leading-none">{Array.from(name.trim())[0]?.toUpperCase() ?? '?'}</span>}
    </span>
  );
}
