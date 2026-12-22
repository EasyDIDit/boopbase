import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { LIMITS, clientIp, hitLimit } from '@/lib/rateLimit';
import { SESSION_COOKIE, usernameFromSessionToken } from '@/lib/session';
import { claimDevice, EMAIL_UNVERIFIED_CLAIM_MESSAGE } from '@/lib/claimDevice';
import connectDB from '@/lib/mongodb';
import Device from '@/lib/models/Device';
import User from '@/lib/models/User';
import ClaimReadyScreen from '@/components/ClaimReadyScreen';
import ClaimStatusScreen from '@/components/ClaimStatusScreen';
import ResendLinkButton from '@/components/ResendLinkButton';
import Link from 'next/link';

interface Props {
  params: Promise<{ code: string }>;
}

export default async function TapPage({ params }: Props) {
  const { code } = await params;
  const cleanCode = (code || '').toUpperCase().trim().slice(0, 32);

  await connectDB();

  const device = await Device.findOne({ code: cleanCode });

  // Taps on a claimed Boop go straight to the profile and are never limited. Unknown or unclaimed codes count per
  // visitor, so nobody can walk through codes looking for unclaimed cards (Dec 16, 2026).
  const landsOnProfile = !!device && device.status !== 'disabled' && !!device.ownerUsername;
  if (!landsOnProfile && (await hitLimit(LIMITS.codeLookupIp, clientIp({ headers: await headers() }), { failOpen: true }))) {
    return (
      <ClaimStatusScreen
        title="Slow down a sec"
        body="Too many codes from here. Wait a few minutes, then tap your Boop again."
      />
    );
  }

  if (!device) {
    return (
      <ClaimStatusScreen
        title="This isn't a Boop yet"
        body="That code is not in our shop. Check the slip in the box or ask the person who handed you this."
      />
    );
  }

  if (device.status === 'disabled') {
    return (
      <ClaimStatusScreen
        title="This Boop is retired"
        body="Reply to your order email and we will make it right."
      />
    );
  }

  if (device.status === 'claimed' && device.ownerUsername) {
    device.scanCount = (device.scanCount || 0) + 1;
    await device.save();
    redirect(`/${device.ownerUsername}`);
  }

  const owner = device.ownerUsername
    ? await User.findOne({ username: device.ownerUsername })
    : null;

  if (owner) {
    device.status = 'claimed';
    device.scanCount = (device.scanCount || 0) + 1;
    await device.save();
    redirect(`/${owner.username}`);
  }

  // Sold devices: the buyer who is already signed in (matching order email or redeemed setup link)
  // gets it on tap, no form. Ready devices keep the existing create/sign-in screen.
  const sessionUser = usernameFromSessionToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (device.status === 'sold' && sessionUser) {
    const me = await User.findOne({ username: sessionUser });
    if (me) {
      const result = await claimDevice(cleanCode, {
        username: me.username,
        email: me.email,
        emailVerified: me.emailVerified === true,
      });
      if (result.status === 200) redirect(`/${me.username}`);
      if (result.body.reason === 'email_unverified') {
        return (
          <ClaimStatusScreen title="Confirm your email" body={EMAIL_UNVERIFIED_CLAIM_MESSAGE}>
            <ResendLinkButton code={cleanCode} label="Email me a setup link instead" />
            <Link
              href="/dashboard"
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-white px-4 text-sm font-bold text-black"
            >
              Open dashboard to confirm email
            </Link>
          </ClaimStatusScreen>
        );
      }
    }
  }

  return (
    <ClaimReadyScreen
      code={cleanCode}
      productType={device.productType || 'card'}
      soldToEmail={device.status === 'sold' && !!device.orderEmail}
    />
  );
}
