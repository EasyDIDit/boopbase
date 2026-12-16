import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import connectDB from '@/lib/mongodb';
import User from '@/lib/models/User';
import { getSessionUsername } from '@/lib/session';
import { LIMITS, clientIp, hitLimit } from '@/lib/rateLimit';
import { twoStepEligible, PENDING_MAX_MS } from '@/lib/twoStep';
import {
  groupKey,
  hashRecoveryCode,
  looksLikeRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUrl,
  stepAt,
  verifyTotp,
} from '@/lib/totp';

const noStore = { 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: noStore });

/** Status for the signed-in account. */
export async function GET(request: NextRequest) {
  const username = getSessionUsername(request);
  if (!username) return json({ error: 'Not logged in' }, 401);
  await connectDB();
  const user = await User.findOne({ username }).select('+totpRecoveryHashes');
  if (!user) return json({ error: 'Not logged in' }, 401);
  return json({
    username: user.username,
    eligible: twoStepEligible(username),
    enabled: user.twoStepEnabled === true,
    recoveryLeft: Array.isArray(user.totpRecoveryHashes) ? user.totpRecoveryHashes.length : 0,
  });
}

/**
 * Owner/admin only. Actions:
 *  start   -> new pending key (shown once) for the authenticator app
 *  confirm -> code from the app turns two-step on and returns 8 one-time recovery codes (shown once)
 *  disable -> password + current code (or a recovery code) turns it off
 */
export async function POST(request: NextRequest) {
  try {
    const username = getSessionUsername(request);
    if (!username) return json({ error: 'Not logged in' }, 401);
    if (!twoStepEligible(username)) return json({ error: 'Two-step login is for owner and admin accounts' }, 403);
    await connectDB();
    if (
      (await hitLimit(LIMITS.twoStepIp, clientIp(request), { failOpen: false })) ||
      (await hitLimit(LIMITS.twoStepSetup, username, { failOpen: false }))
    ) {
      return json({ error: 'Too many tries. Wait 15 minutes and try again.' }, 429);
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '');
    const user = await User.findOne({ username }).select('+password +totpSecret +totpPendingSecret +totpPendingAt +totpLastStep +totpRecoveryHashes');
    if (!user) return json({ error: 'Not logged in' }, 401);

    if (action === 'start') {
      if (user.twoStepEnabled === true) return json({ error: 'Two-step login is already on' }, 409);
      const secret = newTotpSecret();
      await User.updateOne({ _id: user._id }, { $set: { totpPendingSecret: secret, totpPendingAt: new Date() } });
      return json({ key: groupKey(secret), otpauthUrl: otpauthUrl(secret, user.username) });
    }

    if (action === 'confirm') {
      if (user.twoStepEnabled === true) return json({ error: 'Two-step login is already on' }, 409);
      const pending = user.totpPendingSecret as string | undefined;
      const pendingAt = user.totpPendingAt ? new Date(user.totpPendingAt).getTime() : 0;
      if (!pending || Date.now() - pendingAt > PENDING_MAX_MS) return json({ error: 'Setup timed out. Start again.', restart: true }, 400);
      const step = verifyTotp(pending, String(body.code || ''), Date.now());
      if (step === null) return json({ error: 'That code did not match. Check the time on your phone and use the newest code.' }, 400);
      const codes = newRecoveryCodes();
      await User.updateOne(
        { _id: user._id },
        {
          $set: { twoStepEnabled: true, twoStepEnabledAt: new Date(), totpSecret: pending, totpLastStep: step, totpRecoveryHashes: codes.map(hashRecoveryCode) },
          $unset: { totpPendingSecret: 1, totpPendingAt: 1 },
        }
      );
      return json({ enabled: true, recoveryCodes: codes });
    }

    if (action === 'disable') {
      if (user.twoStepEnabled !== true) return json({ enabled: false });
      const passwordOk = !!user.password && (await bcrypt.compare(String(body.password || ''), user.password));
      if (!passwordOk) return json({ error: 'Password or code is wrong' }, 400);
      const code = String(body.code || '');
      const totpOk =
        !!user.totpSecret && verifyTotp(user.totpSecret, code, Date.now(), typeof user.totpLastStep === 'number' ? user.totpLastStep : -1) !== null;
      const rcOk = !totpOk && looksLikeRecoveryCode(code) && (user.totpRecoveryHashes || []).includes(hashRecoveryCode(code));
      if (!totpOk && !rcOk) return json({ error: 'Password or code is wrong' }, 400);
      await User.updateOne(
        { _id: user._id },
        { $set: { twoStepEnabled: false, totpLastStep: stepAt(Date.now()) }, $unset: { totpSecret: 1, totpRecoveryHashes: 1, twoStepEnabledAt: 1 } }
      );
      return json({ enabled: false });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (error) {
    console.error('Two-step setup error:', (error as Error).message);
    return json({ error: 'Internal server error' }, 500);
  }
}
