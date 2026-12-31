// Run: npx tsx lib/securityDec19.verify.ts  (no network, no database)
// Dec 19 audit: unverified email cannot claim a sold card; email change clears confirmation;
// a provision retry after a crash finishes stock reservation without double-reserving.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EMAIL_UNVERIFIED_CLAIM_MESSAGE } from './claimDevice';
import { planLoginEmailChange } from './loginEmail';
import {
  finishOrderReservation,
  reservationLockIsFree,
  RESERVATION_LOCK_MS,
  type OrderSnap,
  type ReservationLine,
  type ReservationPort,
  type ReservedDevice,
} from './orderReservation';
import { maySignedInUserClaim, soldCardEmailDenial } from './provision';

let checks = 0;
const ok = (c: unknown, m: string) => {
  assert.ok(c, m);
  checks++;
};

// --- Sold-card email claim requires a confirmed address ---
ok(maySignedInUserClaim({ status: 'ready' }, { email: 'buyer@x.co', emailVerified: false }), 'ready card: unverified user can still claim');
ok(
  !maySignedInUserClaim({ status: 'sold', orderEmail: 'buyer@x.co' }, { email: 'buyer@x.co', emailVerified: false }),
  'unverified email blocked from claiming sold card'
);
ok(
  !maySignedInUserClaim({ status: 'sold', orderEmail: 'buyer@x.co' }, { email: 'buyer@x.co' }),
  'missing emailVerified blocked from claiming sold card'
);
ok(
  maySignedInUserClaim({ status: 'sold', orderEmail: 'buyer@x.co' }, { email: 'BUYER@x.co', emailVerified: true }),
  'verified matching email can claim'
);
ok(
  !maySignedInUserClaim({ status: 'sold', orderEmail: 'buyer@x.co' }, { email: 'other@x.co', emailVerified: true }),
  'verified stranger still blocked'
);
ok(maySignedInUserClaim({ status: 'sold', orderEmail: '' }, { emailVerified: false }), 'sold card with no checkout email stays open');
ok(
  soldCardEmailDenial({ status: 'sold', orderEmail: 'buyer@x.co' }, { email: 'buyer@x.co', emailVerified: false }) === 'email_unverified',
  'denial reason is email_unverified'
);
ok(EMAIL_UNVERIFIED_CLAIM_MESSAGE.includes('Confirm your login email'), 'unverified claim error tells them to confirm');
ok(EMAIL_UNVERIFIED_CLAIM_MESSAGE.includes('setup link'), 'unverified claim error keeps the setup-link path');

// --- Login email change clears confirmation; saving the same address does not ---
const changed = planLoginEmailChange('old@x.co', 'Buyer@Y.co');
ok(changed.action === 'change' && changed.email === 'buyer@y.co' && changed.emailVerified === false, 'email change resets emailVerified');
ok(planLoginEmailChange('Buyer@X.co', 'buyer@x.co').action === 'unchanged', 'same email, any case, does not clear verification');
ok(planLoginEmailChange('old@x.co', 'not-an-email').action === 'invalid', 'bad email rejected');
const dash = readFileSync('app/api/save-dashboard/route.ts', 'utf8');
ok(dash.includes('updateData.emailVerified = plan.emailVerified'), 'dashboard save applies the unverified flag');
ok(dash.includes('sendVerificationEmail'), 'dashboard save sends confirmation for the new address');
const register = readFileSync('app/api/register/route.ts', 'utf8');
ok(register.includes('emailVerified: false'), 'new accounts stay unverified');
const claimRoute = readFileSync('app/api/devices/claim/route.ts', 'utf8');
ok(claimRoute.includes('emailVerified: user.emailVerified === true'), 'claim API passes the stored confirmation flag');

// --- Provision reservation: crash, retry, no double reserve ---
type Card = ReservedDevice & { onlineStock: boolean; productType: string; orderId: string; createdAt: number };

function memoryPort(opts: {
  order: OrderSnap & { reservationLock?: string; deviceCodes?: string[] };
  cards: Card[];
  crashOnReserveWhenSold?: number;
  crashOnSave?: boolean;
}) {
  const order = opts.order;
  const cards = opts.cards;
  let reserveCalls = 0;
  let saveCalls = 0;
  const crashes = { reserve: opts.crashOnReserveWhenSold ?? null as number | null, save: opts.crashOnSave === true };

  const snap = (): OrderSnap => ({
    orderId: order.orderId,
    email: order.email,
    productType: order.productType,
    quantity: order.quantity,
    lines: order.lines.map((l) => ({ ...l })),
    shortfall: order.shortfall,
    toMake: order.toMake,
    reservationComplete: order.reservationComplete,
    reservationLockUntil: order.reservationLockUntil ? new Date(order.reservationLockUntil) : null,
  });

  const port: ReservationPort = {
    async findOrder() {
      return snap();
    },
    async claimReservation(_id, nonce, lockUntil, now) {
      if (order.reservationComplete !== false) return null;
      if (!reservationLockIsFree(order, now)) return null;
      order.reservationLock = nonce;
      order.reservationLockUntil = lockUntil;
      return snap();
    },
    async devicesForOrder(orderId) {
      return cards
        .filter((c) => c.orderId === orderId)
        .map((c) => ({
          code: c.code,
          color: c.color,
          status: c.status,
          ownerUsername: c.ownerUsername,
          orderLine: c.orderLine,
          hasLink: c.hasLink,
        }));
    },
    async reserveOne(o, line) {
      reserveCalls++;
      const already = cards.filter((c) => c.orderId === o.orderId && c.status === 'sold').length;
      if (crashes.reserve !== null && already >= crashes.reserve) {
        crashes.reserve = null;
        throw new Error('crash during reserve');
      }
      const card = cards
        .filter((c) => c.status === 'ready' && c.onlineStock && c.productType === o.productType && !c.ownerUsername && (!line.color || c.color === line.color))
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!card) return null;
      card.status = 'sold';
      card.orderId = o.orderId;
      card.orderLine = line.index;
      card.hasLink = false;
      return { code: card.code, color: card.color, status: card.status, ownerUsername: '', orderLine: line.index, hasLink: false };
    },
    async issueLink(device) {
      const card = cards.find((c) => c.code === device.code);
      if (card) card.hasLink = true;
    },
    async saveReservation(_id, nonce, patch) {
      saveCalls++;
      if (crashes.save) {
        crashes.save = false;
        throw new Error('crash before reservation complete');
      }
      if (order.reservationLock !== nonce || order.reservationComplete !== false) return false;
      order.lines = patch.lines.map((l) => ({ ...l }));
      order.shortfall = patch.shortfall;
      order.toMake = patch.toMake;
      order.deviceCodes = patch.deviceCodes;
      order.reservationComplete = true;
      order.reservationLock = undefined;
      order.reservationLockUntil = null;
      return true;
    },
    async releaseLock(_id, nonce) {
      if (order.reservationLock === nonce && order.reservationComplete === false) {
        order.reservationLock = undefined;
        order.reservationLockUntil = null;
      }
    },
  };

  return {
    port,
    order,
    cards,
    counts: () => ({ reserveCalls, saveCalls }),
    sold: () => cards.filter((c) => c.status === 'sold').map((c) => c.code),
    ready: () => cards.filter((c) => c.status === 'ready').map((c) => c.code),
  };
}

function stock(n: number, color = '', productType = 'card'): Card[] {
  return Array.from({ length: n }, (_, i) => ({
    code: `C${i + 1}`,
    color,
    status: 'ready',
    onlineStock: true,
    productType,
    ownerUsername: '',
    orderId: '',
    createdAt: i,
    hasLink: false,
  }));
}

function openOrder(lines: ReservationLine[], extra: Partial<OrderSnap> = {}): OrderSnap & { reservationLock?: string; deviceCodes?: string[] } {
  const quantity = lines.reduce((n, l) => n + l.quantity, 0);
  return {
    orderId: 'cs_test_retry',
    email: 'buyer@x.co',
    productType: 'card',
    quantity,
    lines: lines.map((l) => ({ ...l })),
    shortfall: quantity,
    toMake: 0,
    reservationComplete: false,
    reservationLockUntil: null,
    ...extra,
  };
}

(async () => {
const partial = memoryPort({
  order: openOrder([{ color: '', quantity: 3, custom: false, owed: 3 }]),
  cards: stock(5),
  crashOnReserveWhenSold: 1,
});
await assert.rejects(() => finishOrderReservation(partial.port, partial.order.orderId), /crash during reserve/);
ok(partial.sold().length === 1, 'crash leaves the one card already reserved');
ok(partial.order.reservationComplete === false, 'crashed order stays unfinished');
ok(!partial.order.reservationLock, 'failed attempt releases the lease so a retry can run');
const resumed = await finishOrderReservation(partial.port, partial.order.orderId);
ok(resumed.status === 'done' && resumed.completedNow && resumed.reserved === 2, 'retry reserves only the two cards still missing');
ok(partial.sold().length === 3 && partial.ready().length === 2, 'retry does not double-reserve');
ok(partial.order.reservationComplete === true && partial.order.shortfall === 0, 'finished order is marked complete');
const again = await finishOrderReservation(partial.port, partial.order.orderId);
ok(again.status === 'done' && again.completedNow === false && again.reserved === 0, 'completed order is a no-op');
ok(partial.sold().length === 3 && partial.ready().length === 2, 'completed order never double-reserves');

const savedThenCrashed = memoryPort({
  order: openOrder([{ color: 'black', quantity: 1, custom: false, owed: 1 }]),
  cards: [
    ...stock(1, 'black').map((c) => ({ ...c, code: 'BLK' })),
    ...stock(2, 'white').map((c, i) => ({ ...c, code: `WHT${i}` })),
  ],
  crashOnSave: true,
});
await assert.rejects(() => finishOrderReservation(savedThenCrashed.port, savedThenCrashed.order.orderId), /crash before reservation complete/);
ok(savedThenCrashed.sold().join() === 'BLK', 'black card reserved before the crash');
const colorRetry = await finishOrderReservation(savedThenCrashed.port, savedThenCrashed.order.orderId);
ok(colorRetry.status === 'done' && colorRetry.reserved === 0, 'retry sees the reserved black card and takes nothing else');
ok(savedThenCrashed.sold().join() === 'BLK', 'white stock is not taken for a black line');
ok(savedThenCrashed.ready().every((c) => c.startsWith('WHT')), 'white cards stay ready');

const unlinked = memoryPort({
  order: openOrder([{ color: '', quantity: 1, custom: false, owed: 1 }]),
  cards: stock(2),
});
unlinked.cards[0].status = 'sold';
unlinked.cards[0].orderId = unlinked.order.orderId;
unlinked.cards[0].orderLine = 0;
unlinked.cards[0].hasLink = false;
const healed = await finishOrderReservation(unlinked.port, unlinked.order.orderId);
const healedCard = unlinked.cards.find((c) => c.orderId === unlinked.order.orderId);
ok(healed.status === 'done' && healed.reserved === 0 && healedCard?.hasLink === true, 'retry writes the missing setup link and does not reserve another card');
ok(unlinked.sold().length === 1 && unlinked.ready().length === 1, 'healing a link leaves the rest of stock ready');

const legacy = memoryPort({
  order: openOrder([{ color: '', quantity: 2, custom: false, owed: 0 }], { reservationComplete: undefined, shortfall: 0 }),
  cards: stock(4),
});
const legacyResult = await finishOrderReservation(legacy.port, legacy.order.orderId);
ok(legacyResult.status === 'done' && legacyResult.reserved === 0 && legacy.counts().reserveCalls === 0, 'legacy order without the flag is not reserved again');
ok(legacy.ready().length === 4, 'legacy order leaves stock alone');

const done = memoryPort({
  order: openOrder([{ color: '', quantity: 1, custom: false, owed: 1 }], { reservationComplete: true, shortfall: 1 }),
  cards: stock(3),
});
const doneResult = await finishOrderReservation(done.port, done.order.orderId);
ok(doneResult.status === 'done' && doneResult.completedNow === false && done.counts().reserveCalls === 0 && done.ready().length === 3, 'shortfall on a completed order is not filled again here');

const held = memoryPort({
  order: openOrder([{ color: '', quantity: 2, custom: false, owed: 2 }], {
    reservationLockUntil: new Date(Date.now() + RESERVATION_LOCK_MS),
  }),
  cards: stock(3),
});
held.order.reservationLock = 'other-worker';
const busy = await finishOrderReservation(held.port, held.order.orderId);
ok(busy.status === 'busy' && held.sold().length === 0, 'a live lease is not stolen');
held.cards[0].status = 'sold';
held.cards[0].orderId = held.order.orderId;
held.cards[0].orderLine = 0;
held.cards[0].hasLink = true;
const takeover = await finishOrderReservation(held.port, held.order.orderId, Date.now() + RESERVATION_LOCK_MS + 1);
ok(takeover.status === 'done' && takeover.reserved === 1 && held.sold().length === 2, 'expired lease is finished without a second copy of the first card');

const provision = readFileSync('app/api/provision/route.ts', 'utf8');
ok(provision.includes('reservationComplete: false'), 'new orders record reservation as unfinished');
ok(provision.includes('finishOrderReservation'), 'provision retries finish reservation');
ok(!provision.includes('reserveFromStock'), 'provision no longer reserves only inside the first-insert branch');
ok(provision.includes('verifyProvisionSignature'), 'HMAC provisioning auth unchanged');

console.log(`securityDec19.verify: ${checks} checks passed`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
