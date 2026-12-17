'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

type Status = { username: string; eligible: boolean; enabled: boolean; recoveryLeft: number };

/** Two-step login setup for the owner and admin accounts (authenticator app codes). */
export default function SecurityPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState('');
  const [setup, setSetup] = useState<{ key: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const res = await fetch('/api/account/two-step', { cache: 'no-store' });
    if (res.status === 401) {
      window.location.href = '/login?next=/owner/security';
      return;
    }
    if (!res.ok) {
      setLoadError('Could not load your settings. Refresh to try again.');
      return;
    }
    setStatus(await res.json());
  };

  useEffect(() => {
    let live = true;
    fetch('/api/account/two-step', { cache: 'no-store' })
      .then(async (res) => {
        if (!live) return;
        if (res.status === 401) {
          window.location.href = '/login?next=/owner/security';
          return;
        }
        if (!res.ok) throw new Error('load');
        setStatus(await res.json());
      })
      .catch(() => live && setLoadError('Could not load your settings. Refresh to try again.'));
    return () => {
      live = false;
    };
  }, []);

  const post = async (body: Record<string, string>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/account/two-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Something went wrong');
        if (data.restart) setSetup(null);
        return null;
      }
      return data;
    } catch {
      setError('Something went wrong. Please try again.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    const data = await post({ action: 'start' });
    if (data) {
      setSetup({ key: data.key, otpauthUrl: data.otpauthUrl });
      setCode('');
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await post({ action: 'confirm', code });
    if (data?.recoveryCodes) {
      setRecovery(data.recoveryCodes);
      setSetup(null);
      setCode('');
      await load();
    }
  };

  const disable = async (e: React.FormEvent) => {
    e.preventDefault();
    const data = await post({ action: 'disable', password, code });
    if (data) {
      setPassword('');
      setCode('');
      setRecovery(null);
      await load();
    }
  };

  const card = 'rounded-2xl border border-zinc-800 bg-zinc-900 p-5';
  const input = 'w-full rounded-2xl border border-zinc-700 bg-zinc-950 px-5 py-3 focus:border-white focus:outline-none';
  const button = 'min-h-12 w-full rounded-2xl bg-white font-bold text-black disabled:opacity-50';

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-6 text-white sm:px-6 sm:py-10">
      <div className="mx-auto max-w-lg space-y-5">
        <div>
          <p className="text-xs tracking-[4px] text-white/40">ACCOUNT</p>
          <h1 className="mt-1 text-2xl font-bold sm:text-3xl">Two-step login</h1>
          <p className="mt-2 text-sm text-white/60">
            After your password, BOOP also asks for a 6-digit code from an authenticator app on your phone. Someone with only your password can&apos;t get in.
          </p>
        </div>

        {loadError && <p role="alert" className="text-red-400">{loadError}</p>}
        {!status && !loadError && <p className="text-white/50">Loading…</p>}

        {status && !status.eligible && (
          <div className={card}>
            <p>Two-step login is for the owner and admin accounts.</p>
          </div>
        )}

        {recovery && (
          <div className={card}>
            <h2 className="text-lg font-bold text-emerald-300">Two-step login is on</h2>
            <p className="mt-2 text-sm text-white/70">
              Save these 8 recovery codes somewhere safe (not on the same phone). Each one works once if you lose your phone. They won&apos;t be shown again.
            </p>
            <ul className="mt-3 grid grid-cols-2 gap-2 font-mono text-base">
              {recovery.map((c) => (
                <li key={c} className="rounded-xl bg-zinc-950 px-3 py-2 text-center">{c}</li>
              ))}
            </ul>
          </div>
        )}

        {status?.eligible && !status.enabled && !setup && (
          <div className={card}>
            <p className="text-sm text-white/70">Status: <strong className="text-white">off</strong></p>
            <p className="mt-2 text-sm text-white/60">You&apos;ll need an authenticator app (Google Authenticator, Microsoft Authenticator, Authy or 1Password).</p>
            {error && <p role="alert" className="mt-3 text-red-400">{error}</p>}
            <button type="button" className={`mt-4 ${button}`} disabled={busy} onClick={start}>
              {busy ? 'One sec…' : 'Turn on two-step login'}
            </button>
          </div>
        )}

        {setup && (
          <form onSubmit={confirm} className={`${card} space-y-4`}>
            <div>
              <p className="text-sm font-semibold">1. Add BOOP to your authenticator app</p>
              <p className="mt-1 text-sm text-white/60">On this phone, tap the button. On a computer, choose &quot;Enter a setup key&quot; in the app and type the key.</p>
              <a href={setup.otpauthUrl} className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-zinc-800 px-4 text-sm font-semibold">
                Open in authenticator app
              </a>
              <p className="mt-3 break-all rounded-xl bg-zinc-950 px-3 py-3 text-center font-mono text-lg tracking-wider">{setup.key}</p>
              <p className="mt-1 text-xs text-white/40">Account: BOOP:{status?.username}. Time based. Setup expires in 15 minutes.</p>
            </div>
            <div>
              <p className="text-sm font-semibold">2. Type the 6-digit code the app shows</p>
              <input
                className={`mt-2 ${input} text-center font-mono text-xl tracking-widest`}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                maxLength={8}
                required
              />
            </div>
            {error && <p role="alert" className="text-red-400">{error}</p>}
            <button type="submit" className={button} disabled={busy}>{busy ? 'Checking…' : 'Turn it on'}</button>
            <button type="button" className="w-full text-sm text-white/60 underline" onClick={() => { setSetup(null); setError(''); }}>Cancel</button>
          </form>
        )}

        {status?.eligible && status.enabled && (
          <form onSubmit={disable} className={`${card} space-y-3`}>
            <p className="text-sm text-white/70">Status: <strong className="text-emerald-300">on</strong>. Recovery codes left: {status.recoveryLeft}</p>
            <p className="text-sm text-white/60">To turn it off (for example, to move to a new phone), enter your password and a current code.</p>
            <input className={input} type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            <input className={input} inputMode="numeric" placeholder="6-digit code or recovery code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} required />
            {error && <p role="alert" className="text-red-400">{error}</p>}
            <button type="submit" className="min-h-12 w-full rounded-2xl bg-zinc-800 font-bold text-white disabled:opacity-50" disabled={busy}>
              {busy ? 'One sec…' : 'Turn off two-step login'}
            </button>
          </form>
        )}

        <p className="text-center text-sm">
          <Link href="/owner/devices" className="text-white/60 underline">Back to Boop codes</Link>
        </p>
      </div>
    </div>
  );
}
