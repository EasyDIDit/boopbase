'use client';

import { useState } from 'react';
import Link from 'next/link';
import BoopLogo from '@/components/BoopLogo';

function safeNext(raw: string | null) {
  if (!raw) return '';
  if (!raw.startsWith('/') || raw.startsWith('//')) return '';
  return raw;
}

export default function LoginPage() {
  const [emailOrUsername, setEmailOrUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Two-step login (owner/admin accounts that turned it on): password first, then the authenticator code.
  const [ticket, setTicket] = useState('');
  const [twoStepCode, setTwoStepCode] = useState('');

  const params =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const pendingCode = params.get('code') || '';
  const nextPath = safeNext(params.get('next'));
  const minting = nextPath.startsWith('/owner');

  // After the session starts: finish any pending claim, then go on.
  const finishSignIn = async () => {
    const search = new URLSearchParams(window.location.search);
    const code = search.get('code');
    const claim = search.get('claim');
    const step = code
      ? { url: '/api/devices/claim', body: { code } }
      : claim
        ? { url: '/api/claim-token', body: { token: claim } }
        : null;
    if (step) {
      const c = await fetch(step.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(step.body),
      });
      if (!c.ok) {
        const d = await c.json().catch(() => ({}));
        setError(`Signed in, but: ${d.error || 'could not claim'}. Opening your dashboard…`);
        setLoading(false);
        setTimeout(() => { window.location.href = '/dashboard'; }, 6000);
        return;
      }
    }
    const next = safeNext(new URLSearchParams(window.location.search).get('next'));
    window.location.href = next || '/dashboard';
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ emailOrUsername, password }),
      });

      const data = await res.json();

      if (res.ok && data.twoStep && data.ticket) {
        setTicket(String(data.ticket));
        setPassword('');
      } else if (res.ok) {
        await finishSignIn();
        return;
      } else {
        setError(data.error || 'Login failed');
      }
    } catch {
      setError('Something went wrong. Please try again.');
    }
    setLoading(false);
  };

  const handleTwoStep = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/login/two-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticket, code: twoStepCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        await finishSignIn();
        return;
      }
      if (data.restart) {
        setTicket('');
        setTwoStepCode('');
      }
      setError(data.error || 'That code did not work');
    } catch {
      setError('Something went wrong. Please try again.');
    }
    setLoading(false);
  };

  return (
    <div className="min-h-screen bg-zinc-950 px-5 py-8 text-white">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mb-5 flex justify-center">
            <BoopLogo variant="white" className="h-10 w-auto max-w-[9rem]" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald-300">
            {minting ? 'Mint desk' : pendingCode ? 'Claim with your page' : 'Welcome back'}
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">
            {minting
              ? 'Sign in to mint'
              : pendingCode
                ? 'Sign in. The card locks to you.'
                : 'Sign in'}
          </h1>
          {minting && (
            <p className="mt-3 text-sm text-white/50">
              Owner only. You will land on the mint list after this.
            </p>
          )}
          {pendingCode && (
            <p className="mt-4 rounded-2xl bg-emerald-400/10 px-4 py-3 font-mono text-lg text-emerald-300">
              Claiming {pendingCode.toUpperCase()}
            </p>
          )}
        </div>

        {ticket ? (
          <form onSubmit={handleTwoStep} className="space-y-4">
            <p className="text-center text-sm text-white/70">
              Open your authenticator app and type the 6-digit code for BOOP. Lost your phone? Use one of your recovery codes.
            </p>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="6-digit code"
              value={twoStepCode}
              onChange={(e) => setTwoStepCode(e.target.value)}
              className="w-full rounded-2xl border border-zinc-700 bg-zinc-900 px-6 py-4 text-center font-mono text-xl tracking-widest focus:border-white focus:outline-none"
              required
              autoFocus
              maxLength={20}
            />
            {error && <p role="alert" className="text-center text-red-400">{error}</p>}
            <button
              type="submit"
              disabled={loading}
              className="min-h-14 w-full rounded-2xl bg-white text-lg font-bold text-black disabled:opacity-50"
            >
              {loading ? 'Checking...' : 'Finish signing in'}
            </button>
            <p className="text-center text-sm">
              <button type="button" className="text-white/60 underline" onClick={() => { setTicket(''); setTwoStepCode(''); setError(''); }}>
                Start over
              </button>
            </p>
          </form>
        ) : (
        <form onSubmit={handleLogin} className="space-y-4">
          <input
            type="text"
            placeholder="Username or email"
            value={emailOrUsername}
            onChange={(e) => setEmailOrUsername(e.target.value)}
            className="w-full rounded-2xl border border-zinc-700 bg-zinc-900 px-6 py-4 focus:border-white focus:outline-none"
            required
            autoCapitalize="none"
            autoCorrect="off"
          />
          <input
            type="password"
            placeholder="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-2xl border border-zinc-700 bg-zinc-900 px-6 py-4 focus:border-white focus:outline-none"
            required
          />
          {error && <p role="alert" className="text-center text-red-400">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="min-h-14 w-full rounded-2xl bg-white text-lg font-bold text-black disabled:opacity-50"
          >
            {loading ? 'Signing in...' : minting ? 'Sign in to mint' : pendingCode ? 'Sign in and claim' : 'Sign in'}
          </button>
          <p className="text-center text-sm">
            <Link href="/forgot-password" className="text-white/60 underline">Forgot password?</Link>
          </p>
        </form>
        )}

        {!minting && (
          <p className="mt-8 text-center text-sm text-white/50">
            No page yet?{' '}
            <Link
              href={pendingCode ? `/register?code=${pendingCode}` : params.get('claim') ? `/register?claim=${encodeURIComponent(params.get('claim') || '')}` : '/register'}
              className="font-semibold text-white underline"
            >
              Create one and claim this card
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
