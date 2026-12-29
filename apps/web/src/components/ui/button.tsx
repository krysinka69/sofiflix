import { Slot } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

const VARIANTS = {
  primary: 'bg-action text-white hover:bg-action-active',
  outline: 'border border-field text-ink hover:border-ink hover:bg-ink hover:text-ground',
  ghost: 'text-ink hover:bg-white/10',
  danger: 'border border-danger/50 text-danger hover:bg-danger/10',
};
const SIZES = {
  sm: 'h-9 gap-1.5 px-4 [&_svg]:size-3.5',
  md: 'h-11 gap-2 px-5 max-sm:h-12 [&_svg]:size-4',
  lg: 'h-13 gap-2.5 px-7 text-[13px] [&_svg]:size-4.5',
  icon: 'size-11 [&_svg]:size-5',
  'icon-lg': 'size-13 [&_svg]:size-5',
  'icon-sm': 'size-9 [&_svg]:size-4.5',
};

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  asChild?: boolean;
}

export function Button({ variant = 'outline', size = 'md', asChild, className, type, ...props }: ButtonProps) {
  const Component = asChild ? Slot.Root : 'button';
  return (
    <Component
      {...(asChild ? {} : { type: type ?? 'button' })}
      className={cn('caps inline-flex shrink-0 items-center justify-center whitespace-nowrap transition duration-200 disabled:pointer-events-none disabled:opacity-45', VARIANTS[variant], SIZES[size], className)}
      {...props}
    />
  );
}
