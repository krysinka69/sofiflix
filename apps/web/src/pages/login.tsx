import type { SessionInfo } from '@sofiflix/shared';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Lift } from '@/components/lift';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { api, messageOf } from '@/lib/api';
import { enter } from '@/lib/queries';

export function Login({ configured }: { configured: boolean }) {
  const [password, setPassword] = useState('');
  const signIn = useMutation({
    mutationFn: () => api<SessionInfo>('/session', { method: 'POST', body: { password } }),
    onError: () => {}, // Shown next to the field.
    onSuccess: enter,
  });
  return (
    <main className="relative grid min-h-dvh content-end gap-y-10 overflow-hidden py-14 lg:grid-cols-[1.4fr_1fr] lg:content-center lg:items-end">
      {/* A projector's beam at room size: white light from the left edge. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60 [background:conic-gradient(from_66deg_at_-4%_50%,transparent_0deg,rgb(255_255_255/0.05)_8deg,rgb(255_255_255/0.22)_24deg,rgb(255_255_255/0.05)_40deg,transparent_48deg)] [mask-image:linear-gradient(to_right,black,transparent_85%)]" />
      <div className="gutter relative"><Lift text="Sofiflix" className="text-[clamp(72px,14vw,210px)] leading-[0.92] tracking-[-0.015em]" /></div>
      <div className="gutter relative">
        {configured ? (
          <form className="w-full max-w-sm" onSubmit={(event) => { event.preventDefault(); signIn.mutate(); }}>
            <label htmlFor="password" className="mb-2 block text-sm text-soft">Password</label>
            <Input id="password" type="password" autoComplete="current-password" autoFocus required value={password} onChange={(event) => setPassword(event.target.value)} aria-invalid={signIn.isError} aria-describedby={signIn.isError ? 'login-error' : undefined} className="h-13" />
            {signIn.isError && <p id="login-error" role="alert" className="mt-2.5 text-[15px] text-danger">{messageOf(signIn.error)}</p>}
            <Button type="submit" variant="primary" size="lg" className="mt-5 w-full" disabled={signIn.isPending || !password}>{signIn.isPending ? 'Signing in' : 'Sign in'}</Button>
          </form>
        ) : (
          <div className="max-w-sm">
            <h2 className="display text-xl">Set a password first</h2>
            <p className="mt-3 leading-relaxed text-soft">This server has no owner password yet, or it is shorter than 10 characters. Set the <code className="text-ink">OWNER_PASSWORD</code> secret, then reload this page. The README explains how.</p>
          </div>
        )}
      </div>
    </main>
  );
}
