import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import User from '@/lib/models/User';
import { setSessionCookie, usernameFromTwoStepTicket } from '@/lib/session';
import { LIMITS, clientIp, hitLimit, retryAfterSeconds } from '@/lib/rateLimit';
import { hashRecoveryCode, looksLikeRecoveryCode, verifyTotp } from '@/lib/totp';

/** Second step of sign-in: the 6-digit authenticator code (or a one-time recovery code) for a valid ticket. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const username = usernameFromTwoStepTicket(typeof body.ticket === 'string' ? body.ticket : undefined);
    if (!username) {
      return NextResponse.json({ error: 'That sign-in timed out. Enter your password again.', restart: true }, { status: 401 });
    }
    const code = String(body.code || '').trim().slice(0, 20);
    if (!code) return NextResponse.json({ error: 'Enter the code from your authenticator app' }, { status: 400 });

    await connectDB();
    if (
      (await hitLimit(LIMITS.twoStepIp, clientIp(request), { failOpen: false })) ||
      (await hitLimit(LIMITS.twoStepAccount, username, { failOpen: false }))
    ) {
      return NextResponse.json(
        { error: 'Too many code tries. Wait 15 minutes and try again.' },
        { status: 429, headers: { 'Retry-After': String(retryAfterSeconds(LIMITS.twoStepAccount)) } }
      );
    }

    const user = await User.findOne({ username }).select('+totpSecret +totpLastStep +totpRecoveryHashes');
    if (!user || user.twoStepEnabled !== true || !user.totpSecret) {
      return NextResponse.json({ error: 'That sign-in timed out. Enter your password again.', restart: true }, { status: 401 });
    }

    let ok = false;
    const step = verifyTotp(user.totpSecret, code, Date.now(), typeof user.totpLastStep === 'number' ? user.totpLastStep : -1);
    if (step !== null) {
      // Atomic: the same code can't be used twice, even by two requests at once.
      const res = await User.updateOne(
        { _id: user._id, $or: [{ totpLastStep: { $lt: step } }, { totpLastStep: { $exists: false } }, { totpLastStep: null }] },
        { $set: { totpLastStep: step } }
      );
      ok = res.modifiedCount === 1;
    } else if (looksLikeRecoveryCode(code)) {
      const hash = hashRecoveryCode(code);
      const res = await User.updateOne({ _id: user._id, totpRecoveryHashes: hash }, { $pull: { totpRecoveryHashes: hash } });
      ok = res.modifiedCount === 1;
    }
    if (!ok) return NextResponse.json({ error: 'That code did not work. Use the newest code in your app.' }, { status: 401 });

    await User.updateOne({ _id: user._id }, { $set: { lastLogin: new Date() } });
    const response = NextResponse.json({ message: 'Login successful', user: { username: user.username, name: user.name } });
    setSessionCookie(request, response, user.username);
    return response;
  } catch (error) {
    console.error('Two-step login error:', (error as Error).message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
