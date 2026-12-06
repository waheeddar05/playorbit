/**
 * Every center uses its own Razorpay account and nothing falls back to the
 * platform env vars: a center without keys must not be able to charge into
 * another account, even with RAZORPAY_* set in the environment.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const findUnique = vi.fn();
const sdkConstructed = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: { center: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}));
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: vi.fn() }));
vi.mock('razorpay', () => ({
  default: class {
    constructor(opts: unknown) {
      sdkConstructed(opts);
    }
  },
}));

import {
  getCenterRazorpayCredentials,
  getCenterWebhookSecret,
  getRazorpayInstanceForCenter,
  RazorpayNotConfiguredError,
  verifyPaymentSignatureForCenter,
} from '../razorpay';

function center(overrides: Record<string, string | null>) {
  return {
    id: 'ctr_x',
    name: 'Center X',
    razorpayKeyId: null,
    razorpayKeySecret: null,
    razorpayWebhookSecret: null,
    ...overrides,
  };
}

describe('per-center Razorpay credentials (no fallback)', () => {
  beforeEach(() => {
    // Present on purpose: none of these may ever be used.
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_env');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'env_key_secret');
    vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'env_webhook_secret');
    vi.stubEnv('NEXT_PUBLIC_RAZORPAY_KEY_ID', 'rzp_live_env');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    findUnique.mockReset();
    sdkConstructed.mockReset();
  });

  it("returns the center's own account and webhook secret", async () => {
    findUnique.mockResolvedValue(
      center({
        razorpayKeyId: 'rzp_live_center',
        razorpayKeySecret: 'center_key_secret',
        razorpayWebhookSecret: 'center_webhook_secret',
      }),
    );

    expect(await getCenterRazorpayCredentials('ctr_x')).toEqual({
      centerId: 'ctr_x',
      centerName: 'Center X',
      keyId: 'rzp_live_center',
      keySecret: 'center_key_secret',
      webhookSecret: 'center_webhook_secret',
    });
  });

  it('returns null for a center without keys, even with platform env keys set', async () => {
    findUnique.mockResolvedValue(center({ razorpayWebhookSecret: 'center_webhook_secret' }));

    expect(await getCenterRazorpayCredentials('ctr_x')).toBeNull();
  });

  it('returns null when only half of the key pair is set', async () => {
    findUnique.mockResolvedValue(center({ razorpayKeyId: 'rzp_live_center' }));

    expect(await getCenterRazorpayCredentials('ctr_x')).toBeNull();
  });

  it('returns null for an unknown center', async () => {
    findUnique.mockResolvedValue(null);

    expect(await getCenterRazorpayCredentials('ctr_missing')).toBeNull();
  });

  it("reads the webhook secret from the center only, never RAZORPAY_WEBHOOK_SECRET", async () => {
    findUnique.mockResolvedValueOnce({ razorpayWebhookSecret: 'center_webhook_secret' });
    expect(await getCenterWebhookSecret('ctr_x')).toBe('center_webhook_secret');

    findUnique.mockResolvedValueOnce({ razorpayWebhookSecret: null });
    expect(await getCenterWebhookSecret('ctr_x')).toBeNull();

    findUnique.mockResolvedValueOnce(null);
    expect(await getCenterWebhookSecret('ctr_missing')).toBeNull();
  });

  it('refuses to build an SDK client for a center without keys', async () => {
    findUnique.mockResolvedValue(center({}));

    const err = await getRazorpayInstanceForCenter('ctr_x').catch((e) => e);

    expect(err).toBeInstanceOf(RazorpayNotConfiguredError);
    expect(err.message).toBe('Online payments are not set up for Center X.');
    expect(sdkConstructed).not.toHaveBeenCalled();
  });

  it('treats a keyless center as not configured, not as a bad signature', async () => {
    findUnique.mockResolvedValue(center({}));

    const err = await verifyPaymentSignatureForCenter({
      centerId: 'ctr_x', orderId: 'order_1', paymentId: 'pay_1', signature: 'sig',
    }).catch((e) => e);

    expect(err).toBeInstanceOf(RazorpayNotConfiguredError);
  });

  it("builds the client from the center's keys and picks up rotated keys at once", async () => {
    findUnique.mockResolvedValue(
      center({ razorpayKeyId: 'rzp_live_rot', razorpayKeySecret: 'secret_one' }),
    );
    const first = await getRazorpayInstanceForCenter('ctr_x');
    const again = await getRazorpayInstanceForCenter('ctr_x');
    expect(again).toBe(first);
    expect(sdkConstructed).toHaveBeenCalledTimes(1);
    expect(sdkConstructed).toHaveBeenCalledWith({ key_id: 'rzp_live_rot', key_secret: 'secret_one' });

    findUnique.mockResolvedValue(
      center({ razorpayKeyId: 'rzp_live_rot', razorpayKeySecret: 'secret_two' }),
    );
    const rotated = await getRazorpayInstanceForCenter('ctr_x');
    expect(rotated).not.toBe(first);
    expect(sdkConstructed).toHaveBeenLastCalledWith({ key_id: 'rzp_live_rot', key_secret: 'secret_two' });
  });
});
