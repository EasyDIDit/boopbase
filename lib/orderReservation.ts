import crypto from 'crypto';
import Device from './models/Device';
import BoopOrder from './models/BoopOrder';
import { issueFreshLink } from './cardLinks';

/** How long a crashed provision may hold the reservation lease before a retry takes over. */
export const RESERVATION_LOCK_MS = 20_000;

export type ReservationLine = { color: string; quantity: number; custom: boolean; owed: number };

export type OrderSnap = {
  orderId: string;
  email: string;
  productType: string;
  quantity: number;
  lines: ReservationLine[];
  shortfall?: number;
  toMake?: number;
  /**
   * false: stock reservation has not finished — a retry must finish it.
   * true: finished. Missing (undefined): order written before this field existed; already settled.
   */
  reservationComplete?: boolean;
  reservationLockUntil?: Date | null;
};

export type ReservedDevice = {
  code: string;
  color: string;
  status: string;
  ownerUsername?: string;
  /** Which order line this card filled. Missing on cards reserved before line tracking. */
  orderLine?: number;
  hasLink: boolean;
};

export type ReservationPatch = {
  lines: ReservationLine[];
  shortfall: number;
  toMake: number;
  deviceCodes: string[];
};

export type ReservationPort = {
  findOrder(orderId: string): Promise<OrderSnap | null>;
  claimReservation(orderId: string, nonce: string, lockUntil: Date, now: number): Promise<OrderSnap | null>;
  devicesForOrder(orderId: string): Promise<ReservedDevice[]>;
  reserveOne(
    order: { orderId: string; email: string; productType: string },
    line: { index: number; color: string }
  ): Promise<ReservedDevice | null>;
  issueLink(device: ReservedDevice): Promise<void>;
  saveReservation(orderId: string, nonce: string, patch: ReservationPatch): Promise<boolean>;
  releaseLock(orderId: string, nonce: string): Promise<void>;
};

export type ReservationResult =
  | { status: 'missing' }
  | { status: 'busy' }
  | {
      status: 'done';
      reserved: number;
      completedNow: boolean;
      shortfall: number;
      toMake: number;
      byColor: string[];
    };

/** True when no other attempt holds an unexpired lease. Missing/empty dates are free. */
export function reservationLockIsFree(order: { reservationLockUntil?: Date | null }, now: number): boolean {
  if (!order.reservationLockUntil) return true;
  const until = new Date(order.reservationLockUntil).getTime();
  return !Number.isFinite(until) || until <= now;
}

type PlannedLine = ReservationLine & { index: number };

function linePlan(order: OrderSnap): PlannedLine[] {
  const source = order.lines.length
    ? order.lines
    : [{ color: '', quantity: order.quantity, custom: false, owed: order.quantity }];
  return source.map((l, index) => ({
    index,
    color: (l.color || '').toLowerCase(),
    quantity: Math.max(0, Number(l.quantity) || 0),
    custom: l.custom === true,
    owed: Math.max(0, Number(l.quantity) || 0),
  }));
}

function countsTowardLine(device: ReservedDevice, index: number): boolean {
  return device.orderLine === index && (device.status === 'sold' || device.status === 'claimed');
}

/**
 * Finish online stock reservation for one order.
 * Completed orders (and legacy orders with no flag) return without touching stock.
 * An unfinished order reserves only the cards still missing for each line, then marks itself complete.
 * A thrown error releases the lease so the next call can finish the remainder.
 */
export async function finishOrderReservation(
  port: ReservationPort,
  orderId: string,
  now = Date.now()
): Promise<ReservationResult> {
  const existing = await port.findOrder(orderId);
  if (!existing) return { status: 'missing' };
  if (existing.reservationComplete !== false) {
    return {
      status: 'done',
      reserved: 0,
      completedNow: false,
      shortfall: existing.shortfall || 0,
      toMake: existing.toMake || 0,
      byColor: [],
    };
  }

  const nonce = crypto.randomBytes(16).toString('hex');
  const lockUntil = new Date(now + RESERVATION_LOCK_MS);
  const locked = await port.claimReservation(orderId, nonce, lockUntil, now);
  if (!locked || locked.reservationComplete !== false) return { status: 'busy' };

  try {
    const devices = await port.devicesForOrder(orderId);
    for (const d of devices) {
      if (d.status === 'sold' && !d.ownerUsername && !d.hasLink) await port.issueLink(d);
    }

    const lines = linePlan(locked);
    const newCodes: string[] = [];
    let reserved = 0;
    for (const line of lines) {
      if (line.custom) {
        line.owed = line.quantity;
        continue;
      }
      const have = devices.filter((d) => countsTowardLine(d, line.index)).length;
      const need = Math.max(0, line.quantity - have);
      let got = 0;
      for (let i = 0; i < need; i++) {
        const card = await port.reserveOne(
          { orderId: locked.orderId, email: locked.email, productType: locked.productType },
          { index: line.index, color: line.color }
        );
        if (!card) break;
        await port.issueLink(card);
        newCodes.push(card.code);
        got++;
      }
      line.owed = need - got;
      reserved += got;
    }

    const shortfall = lines.filter((l) => !l.custom).reduce((n, l) => n + l.owed, 0);
    const toMake = lines.filter((l) => l.custom).reduce((n, l) => n + l.owed, 0);
    const byColor = lines.filter((l) => !l.custom && l.owed > 0).map((l) => `${l.color || 'any'}:${l.owed}`);
    const deviceCodes = [...new Set([...devices.map((d) => d.code), ...newCodes])];
    const saved = await port.saveReservation(orderId, nonce, {
      lines: lines.map(({ color, quantity, custom, owed }) => ({ color, quantity, custom, owed })),
      shortfall,
      toMake,
      deviceCodes,
    });
    if (!saved) throw new Error('reservation lock lost');
    return { status: 'done', reserved, completedNow: true, shortfall, toMake, byColor };
  } catch (err) {
    await port.releaseLock(orderId, nonce).catch(() => {});
    throw err;
  }
}

const UNOWNED = {
  $or: [{ ownerUsername: '' }, { ownerUsername: null }, { ownerUsername: { $exists: false } }],
};

type OrderDoc = {
  orderId: string;
  email?: string;
  productType?: string;
  quantity?: number;
  lines?: Array<{ color?: string; quantity?: number; custom?: boolean; owed?: number }>;
  shortfall?: number;
  toMake?: number;
  reservationComplete?: boolean;
  reservationLockUntil?: Date | null;
};

function toSnap(o: OrderDoc): OrderSnap {
  return {
    orderId: o.orderId,
    email: o.email || '',
    productType: o.productType || 'card',
    quantity: Number(o.quantity) || 1,
    lines: Array.isArray(o.lines)
      ? o.lines.map((l) => ({
          color: String(l?.color || ''),
          quantity: Number(l?.quantity) || 0,
          custom: l?.custom === true,
          owed: Number(l?.owed) || 0,
        }))
      : [],
    shortfall: Number(o.shortfall) || 0,
    toMake: Number(o.toMake) || 0,
    reservationComplete: o.reservationComplete === true ? true : o.reservationComplete === false ? false : undefined,
    reservationLockUntil: o.reservationLockUntil ? new Date(o.reservationLockUntil) : null,
  };
}

/** Mongoose-backed port. Cards already on the order (orderLine set) are not taken again. */
export function mongoReservationPort(secret: string, base: string): ReservationPort {
  return {
    async findOrder(orderId) {
      const o = await BoopOrder.findOne({ orderId }).lean<OrderDoc | null>();
      return o ? toSnap(o) : null;
    },
    async claimReservation(orderId, nonce, lockUntil, now) {
      const o = await BoopOrder.findOneAndUpdate(
        {
          orderId,
          reservationComplete: false,
          $or: [
            { reservationLockUntil: { $exists: false } },
            { reservationLockUntil: null },
            { reservationLockUntil: { $lte: new Date(now) } },
          ],
        },
        { $set: { reservationLock: nonce, reservationLockUntil: lockUntil } },
        { returnDocument: 'after' }
      ).lean<OrderDoc | null>();
      return o ? toSnap(o) : null;
    },
    async devicesForOrder(orderId) {
      const docs = await Device.find({ orderId }).lean<
        Array<{
          code: string;
          color?: string;
          status: string;
          ownerUsername?: string;
          orderLine?: number;
          claimTokenSalt?: string;
          claimExpiresAt?: Date | null;
        }>
      >();
      return docs.map((d) => ({
        code: d.code,
        color: d.color || '',
        status: d.status,
        ownerUsername: d.ownerUsername || '',
        orderLine: typeof d.orderLine === 'number' ? d.orderLine : undefined,
        hasLink: Boolean(d.claimTokenSalt && d.claimExpiresAt),
      }));
    },
    async reserveOne(order, line) {
      const colorFilter = line.color ? { color: line.color } : {};
      const d = await Device.findOneAndUpdate(
        {
          status: 'ready',
          onlineStock: true,
          productType: order.productType,
          ...colorFilter,
          ...UNOWNED,
        },
        {
          $set: {
            status: 'sold',
            saleChannel: 'online',
            orderEmail: order.email,
            orderId: order.orderId,
            orderLine: line.index,
            soldAt: new Date(),
            remindersSent: 0,
          },
        },
        { returnDocument: 'after', sort: { createdAt: 1 } }
      );
      if (!d) return null;
      return {
        code: d.code,
        color: d.color || '',
        status: d.status,
        ownerUsername: d.ownerUsername || '',
        orderLine: line.index,
        hasLink: Boolean(d.claimTokenSalt && d.claimExpiresAt),
      };
    },
    async issueLink(device) {
      const d = await Device.findOne({ code: String(device.code || '').toUpperCase() });
      if (!d || d.ownerUsername) return;
      if (d.claimTokenSalt && d.claimExpiresAt) return;
      await issueFreshLink(secret, base, d);
    },
    async saveReservation(orderId, nonce, patch) {
      const res = await BoopOrder.updateOne(
        { orderId, reservationLock: nonce, reservationComplete: false },
        {
          $set: {
            lines: patch.lines,
            shortfall: patch.shortfall,
            toMake: patch.toMake,
            deviceCodes: patch.deviceCodes,
            reservationComplete: true,
          },
          $unset: { reservationLock: 1, reservationLockUntil: 1 },
        }
      );
      return res.modifiedCount === 1;
    },
    async releaseLock(orderId, nonce) {
      await BoopOrder.updateOne(
        { orderId, reservationLock: nonce, reservationComplete: false },
        { $unset: { reservationLock: 1, reservationLockUntil: 1 } }
      );
    },
  };
}
