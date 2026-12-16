import { isAdminUsername, isOwner } from '@/lib/ownerAuth';

/** Accounts that can turn on two-step login: the owner (mint desk) and the Boop admin accounts. */
export function twoStepEligible(username: string | null | undefined): boolean {
  return isOwner(username) || isAdminUsername(username);
}

/** A pending setup expires after 15 minutes. */
export const PENDING_MAX_MS = 15 * 60 * 1000;
