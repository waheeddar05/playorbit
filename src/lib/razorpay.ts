import Razorpay from 'razorpay';
import crypto from 'crypto';
import { prisma } from './prisma';
import { isPolicyEnabled } from './policy';

/**
 * Razorpay integration: every center uses its own account, with no fallback.
 *
 * Each Razorpay operation uses the keys stored on the center the money
 * belongs to: `Center.razorpayKeyId`, `razorpayKeySecret` and
 * `razorpayWebhookSecret`. That covers orders, the checkout key, payment
 * signatures, webhooks, refunds and payment lookups.
 *
 * There is deliberately no platform-wide fallback, and no RAZORPAY_* env
 * var is read anywhere. A center without its own keys cannot take online
 * payments. Without this, a misconfigured center would silently collect
 * money into another center's account; now it fails loudly instead.
 *
 * SDK clients are cached by key id plus a hash of the secret, so keys
 * rotated in Admin → Centers → Payment apply on the next request, not
 * after a cold start.
 */

interface CenterCredentials {
  centerId: string;
  centerName: string;
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
}

/** A center has no Razorpay keys of its own, so it cannot take online payments. */
export class RazorpayNotConfiguredError extends Error {
  readonly centerId: string;

  constructor(centerId: string, centerName?: string | null) {
    super(`Online payments are not set up for ${centerName || `center ${centerId}`}.`);
    this.name = 'RazorpayNotConfiguredError';
    this.centerId = centerId;
  }
}

const instanceCache = new Map<string, Razorpay>();

async function loadCenterRazorpay(centerId: string) {
  return prisma.center.findUnique({
    where: { id: centerId },
    select: {
      id: true,
      name: true,
      razorpayKeyId: true,
      razorpayKeySecret: true,
      razorpayWebhookSecret: true,
    },
  });
}

function credentialsOf(
  center: NonNullable<Awaited<ReturnType<typeof loadCenterRazorpay>>>,
): CenterCredentials | null {
  if (!center.razorpayKeyId || !center.razorpayKeySecret) return null;
  return {
    centerId: center.id,
    centerName: center.name,
    keyId: center.razorpayKeyId,
    keySecret: center.razorpayKeySecret,
    webhookSecret: center.razorpayWebhookSecret || null,
  };
}

/**
 * The center's own Razorpay credentials, or null when the center doesn't
 * exist or lacks a key id or key secret. Never substitutes another account.
 */
export async function getCenterRazorpayCredentials(
  centerId: string,
): Promise<CenterCredentials | null> {
  const center = await loadCenterRazorpay(centerId);
  return center ? credentialsOf(center) : null;
}

/**
 * The center's own webhook secret, or null. Read on its own, apart from
 * the keys: verifying a webhook needs only this secret.
 */
export async function getCenterWebhookSecret(centerId: string): Promise<string | null> {
  const center = await prisma.center.findUnique({
    where: { id: centerId },
    select: { razorpayWebhookSecret: true },
  });
  return center?.razorpayWebhookSecret || null;
}

/** The center's own SDK client plus its key id, from a single read of the center row. */
async function clientForCenter(centerId: string): Promise<{ client: Razorpay; keyId: string }> {
  const center = await loadCenterRazorpay(centerId);
  const creds = center ? credentialsOf(center) : null;
  if (!creds) throw new RazorpayNotConfiguredError(centerId, center?.name);

  const secretTag = crypto.createHash('sha256').update(creds.keySecret).digest('hex').slice(0, 16);
  const cacheKey = `${creds.keyId}:${secretTag}`;
  let instance = instanceCache.get(cacheKey);
  if (!instance) {
    instance = new Razorpay({ key_id: creds.keyId, key_secret: creds.keySecret });
    instanceCache.set(cacheKey, instance);
  }
  return { client: instance, keyId: creds.keyId };
}

/**
 * A cached Razorpay SDK client for the center's own account. Throws
 * `RazorpayNotConfiguredError` when the center has no keys of its own.
 */
export async function getRazorpayInstanceForCenter(centerId: string): Promise<Razorpay> {
  return (await clientForCenter(centerId)).client;
}

// ─── Feature flags (unchanged) ──────────────────────────────────────

/**
 * Check if payment gateway is enabled. Resolves per-center override
 * first, then global, then defaults to disabled. Pass `centerId` for
 * accurate resolution — calling without it falls back to global only.
 */
export async function isPaymentEnabled(centerId: string | null = null): Promise<boolean> {
  // Errors propagate on purpose (all three flags): reading a failed lookup
  // as "payment not required" would hand out bookings and packages free.
  return isPolicyEnabled('PAYMENT_GATEWAY_ENABLED', centerId);
}

/**
 * Check if payment is required for slot bookings. Center-aware via the
 * standard policy cascade.
 */
export async function isSlotPaymentRequired(centerId: string | null = null): Promise<boolean> {
  return isPolicyEnabled('SLOT_PAYMENT_REQUIRED', centerId);
}

/**
 * Check if payment is required for package purchases.
 */
export async function isPackagePaymentRequired(centerId: string | null = null): Promise<boolean> {
  return isPolicyEnabled('PACKAGE_PAYMENT_REQUIRED', centerId);
}

// ─── Order / signature / refund — per-center ────────────────────────

/**
 * Create a Razorpay order on the center's own account. Returns the order
 * with the key id of the account that created it, read together, so the
 * checkout always opens against the account that owns the order.
 *
 * @param params.centerId  Center the order belongs to (required).
 * @param params.amount    Amount in rupees.
 */
export async function createRazorpayOrder(params: {
  centerId: string;
  amount: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}) {
  const { client: razorpay, keyId } = await clientForCenter(params.centerId);
  const amountInPaise = Math.round(params.amount * 100);

  // centerId in the notes is for people reading the Razorpay dashboard;
  // the webhook finds the center through the Payment row, not the notes.
  const notes = { ...(params.notes || {}), centerId: params.centerId };

  const order = await razorpay.orders.create({
    amount: amountInPaise,
    currency: params.currency || 'INR',
    receipt: params.receipt,
    notes,
  });

  return { order, keyId };
}

/**
 * Verify Razorpay payment signature using the center's keySecret.
 *
 * Note: this is sync — the `centerId` caller is expected to look up the
 * Payment row first (which already carries `centerId`) and pass the
 * resolved secret in via `centerKeySecret`. This avoids an extra DB
 * round-trip when the caller already has the secret in hand.
 */
export function verifyPaymentSignatureWithSecret(params: {
  orderId: string;
  paymentId: string;
  signature: string;
  keySecret: string;
}): boolean {
  const body = `${params.orderId}|${params.paymentId}`;
  const expectedSignature = crypto
    .createHmac('sha256', params.keySecret)
    .update(body)
    .digest('hex');

  return expectedSignature === params.signature;
}

/**
 * Verify a payment signature with the center's own key secret. Throws
 * `RazorpayNotConfiguredError` when the center has no keys: that's a
 * configuration problem, not a bad signature, so the caller must leave the
 * payment recoverable instead of marking it failed.
 */
export async function verifyPaymentSignatureForCenter(params: {
  centerId: string;
  orderId: string;
  paymentId: string;
  signature: string;
}): Promise<boolean> {
  const creds = await getCenterRazorpayCredentials(params.centerId);
  if (!creds) throw new RazorpayNotConfiguredError(params.centerId);
  return verifyPaymentSignatureWithSecret({
    orderId: params.orderId,
    paymentId: params.paymentId,
    signature: params.signature,
    keySecret: creds.keySecret,
  });
}

/**
 * Verify a webhook signature with a specific webhook secret.
 * Razorpay's webhook signature scheme:
 *   HMAC-SHA256(body, webhookSecret) === X-Razorpay-Signature
 */
export function verifyWebhookSignatureWithSecret(params: {
  body: string;
  signature: string;
  webhookSecret: string;
}): boolean {
  const expected = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(params.body)
    .digest('hex');
  return expected === params.signature;
}

/**
 * A rejected Razorpay API call. The SDK rejects with a plain
 * `{ statusCode, error: { code, description } }` object rather than an
 * Error, so `err.message` on it is undefined and callers end up showing
 * "Unknown error". This wraps it with the description Razorpay sent.
 */
export class RazorpayApiError extends Error {
  readonly statusCode?: number;
  readonly code?: string;

  constructor(message: string, statusCode?: number, code?: string) {
    super(message);
    this.name = 'RazorpayApiError';
    this.statusCode = statusCode;
    this.code = code;
  }

  /**
   * Razorpay debits refunds from the merchant's account balance, which
   * the daily settlement sweeps out. A low-volume account can therefore
   * have less balance than a refund needs until new payments are captured.
   */
  get isInsufficientBalance(): boolean {
    return /not have enough balance/i.test(this.message);
  }
}

function toRazorpayApiError(err: unknown): Error {
  if (err instanceof Error) return err;
  const e = err as { statusCode?: number; error?: { code?: string; description?: string } } | null;
  const description = e?.error?.description || 'Unknown Razorpay error';
  return new RazorpayApiError(description, e?.statusCode, e?.error?.code);
}

/**
 * Initiate a refund on Razorpay using the center's account.
 * Throws `RazorpayApiError` with Razorpay's own description on rejection.
 */
export async function initiateRefund(params: {
  centerId: string;
  paymentId: string;
  amount?: number; // in rupees, omit for full refund
  notes?: Record<string, string>;
}) {
  const razorpay = await getRazorpayInstanceForCenter(params.centerId);
  const refundParams: Record<string, unknown> = {};

  if (params.amount) {
    refundParams.amount = Math.round(params.amount * 100); // Convert to paise
  }
  if (params.notes) {
    refundParams.notes = params.notes;
  }

  try {
    return await razorpay.payments.refund(params.paymentId, refundParams);
  } catch (err) {
    throw toRazorpayApiError(err);
  }
}

/**
 * Fetch payment details from Razorpay using the center's account.
 */
export async function fetchPaymentDetails(centerId: string, paymentId: string) {
  const razorpay = await getRazorpayInstanceForCenter(centerId);
  return razorpay.payments.fetch(paymentId);
}

/**
 * A single Razorpay payment attempt on an order, as returned by
 * `orders.fetchPayments`. Only the fields the reconciler cares about
 * are typed; the SDK returns many more.
 */
export interface RazorpayOrderPaymentItem {
  id?: string;
  /** 'created' | 'authorized' | 'captured' | 'refunded' | 'failed' */
  status?: string;
  amount?: number;
  method?: string;
  [key: string]: unknown;
}

/**
 * List all payment attempts made against a Razorpay order, using the
 * center's account. This is the **source of truth** for "did the money
 * actually come in?" — used by the reconciler to recover orphaned
 * payments where neither the client `verify` call nor the webhook ran.
 *
 * Returns the raw collection `{ entity, count, items }`. A captured
 * payment exists iff some `items[i].status === 'captured'`.
 */
export async function fetchOrderPayments(
  centerId: string,
  orderId: string,
): Promise<{ entity?: string; count?: number; items?: RazorpayOrderPaymentItem[] }> {
  const razorpay = await getRazorpayInstanceForCenter(centerId);
  // The SDK's typings are loose here; the runtime shape is a collection.
  return (await razorpay.orders.fetchPayments(orderId)) as unknown as {
    entity?: string;
    count?: number;
    items?: RazorpayOrderPaymentItem[];
  };
}
