import Device from '@/lib/models/Device';
import Customer from '@/lib/models/Customer';
import { markSubscriberCustomer } from '@/lib/subscribers';
import { maySignedInUserClaim, soldCardEmailDenial, type ClaimUser } from '@/lib/provision';

export type ClaimResult = { status: number; body: Record<string, unknown> };

export const SOLD_TO_OTHER_MESSAGE =
  'This Boop was bought with a different email. Sign in with the email you used at checkout, or open the setup link from your BOOP email.';

export const EMAIL_UNVERIFIED_CLAIM_MESSAGE =
  'Confirm your login email before this Boop can be linked to your account. Open the confirmation link we sent, or send a new one from Account on your dashboard, then tap the card again. You can also use the setup link from your checkout email.';

export async function upsertCustomer(email: string | undefined, username: string) {
  if (!email) return;
  await Customer.findOneAndUpdate(
    { email: email.toLowerCase() },
    // Never touches marketingOptOut; source only set when the row is new.
    { $set: { email: email.toLowerCase(), username, updatedAt: new Date() }, $setOnInsert: { source: 'claim' } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await markSubscriberCustomer(email, 'claim');
}

/** Pre-check without writing (used by /register before creating the account). */
export async function checkClaimable(
  code: string,
  username: string,
  email: string,
  emailVerified?: boolean
): Promise<ClaimResult | null> {
  const device = await Device.findOne({ code });
  if (!device) return { status: 404, body: { error: 'That code is not in our shop' } };
  if (device.status === 'disabled') return { status: 400, body: { error: 'This Boop is retired' } };
  if (device.ownerUsername && device.ownerUsername !== username) {
    return { status: 409, body: { error: 'This Boop is already claimed' } };
  }
  if (!device.ownerUsername) {
    const user: ClaimUser = { email, emailVerified };
    // The checkout email is right, but not confirmed yet. Let the account be created;
    // claimDevice refuses the card and explains how to confirm.
    if (soldCardEmailDenial(device, user) !== 'email_unverified' && !maySignedInUserClaim(device, user)) {
      return { status: 403, body: { error: SOLD_TO_OTHER_MESSAGE, reason: 'sold_to_other' } };
    }
  }
  return null;
}

/**
 * Tap-to-claim. Atomic: only one account can move a device from ready/sold to claimed.
 * `viaClaimLink` lets the claim-link flow attach sold devices regardless of email.
 */
export async function claimDevice(
  code: string,
  user: { username: string; email?: string; emailVerified?: boolean },
  opts: { viaClaimLink?: boolean } = {}
): Promise<ClaimResult> {
  const { username } = user;
  const device = await Device.findOne({ code });
  if (!device) return { status: 404, body: { error: 'That code is not in our shop' } };
  if (device.status === 'disabled') return { status: 400, body: { error: 'This Boop is retired' } };

  if (device.ownerUsername === username) {
    if (device.status !== 'claimed') {
      await Device.updateOne({ _id: device._id }, { status: 'claimed', claimedAt: device.claimedAt || new Date() });
    }
    await upsertCustomer(user.email, username);
    return { status: 200, body: { message: 'Already yours', code: device.code, username } };
  }
  if (device.status === 'claimed' || device.ownerUsername) {
    return { status: 409, body: { error: 'This Boop is already claimed' } };
  }

  if (!opts.viaClaimLink) {
    const denial = soldCardEmailDenial(device, user);
    if (denial === 'email_unverified') {
      return { status: 403, body: { error: EMAIL_UNVERIFIED_CLAIM_MESSAGE, reason: 'email_unverified' } };
    }
    if (!maySignedInUserClaim(device, user)) {
      return { status: 403, body: { error: SOLD_TO_OTHER_MESSAGE, reason: 'sold_to_other' } };
    }
  }

  const set: Record<string, unknown> = { status: 'claimed', ownerUsername: username, claimedAt: new Date() };
  if (!device.orderEmail && user.email) set.orderEmail = user.email.toLowerCase();
  const updated = await Device.findOneAndUpdate(
    { _id: device._id, status: device.status, $or: [{ ownerUsername: '' }, { ownerUsername: null }, { ownerUsername: { $exists: false } }] },
    { $set: set },
    { returnDocument: 'after' }
  );
  if (!updated) return { status: 409, body: { error: 'This Boop is already claimed' } };

  await upsertCustomer(user.email, username);
  return {
    status: 200,
    body: { message: 'This Boop is now yours', code: updated.code, productType: updated.productType, username },
  };
}
