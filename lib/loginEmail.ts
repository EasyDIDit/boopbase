import { cleanEmail, isValidEmail } from './authTokens';

export type LoginEmailPlan =
  | { action: 'unchanged' }
  | { action: 'invalid'; error: string }
  | { action: 'change'; email: string; emailVerified: false };

/**
 * A login-email edit. Same address (any case) leaves verification alone.
 * A real change stores the new address and clears `emailVerified` so it cannot
 * be used to claim a sold Boop until the new inbox is confirmed.
 */
export function planLoginEmailChange(currentEmail: unknown, submittedEmail: unknown): LoginEmailPlan {
  const next = cleanEmail(submittedEmail);
  const prev = cleanEmail(currentEmail);
  if (next === prev) return { action: 'unchanged' };
  if (!isValidEmail(next)) return { action: 'invalid', error: 'Login email does not look right.' };
  return { action: 'change', email: next, emailVerified: false };
}
