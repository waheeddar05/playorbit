import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const findUnique = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: { center: { findUnique: (...args: unknown[]) => findUnique(...args) } },
}));
vi.mock('@/lib/policy', () => ({ isPolicyEnabled: vi.fn() }));
vi.mock('razorpay', () => ({ default: class {} }));

import { getCenterRazorpayCredentials } from '../razorpay';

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

describe('getCenterRazorpayCredentials', () => {
  beforeEach(() => {
    vi.stubEnv('RAZORPAY_KEY_ID', 'rzp_live_env');
    vi.stubEnv('RAZORPAY_KEY_SECRET', 'env_key_secret');
    vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', 'env_webhook_secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    findUnique.mockReset();
  });

  it("uses the center's own account and webhook secret when it has keys", async () => {
    findUnique.mockResolvedValue(
      center({
        razorpayKeyId: 'rzp_live_center',
        razorpayKeySecret: 'center_key_secret',
        razorpayWebhookSecret: 'center_webhook_secret',
      }),
    );

    const creds = await getCenterRazorpayCredentials('ctr_x');

    expect(creds).toMatchObject({
      keyId: 'rzp_live_center',
      keySecret: 'center_key_secret',
      webhookSecret: 'center_webhook_secret',
      fromEnvFallback: false,
    });
  });

  it("keeps the env keys but verifies webhooks with the center's own secret (ABCA)", async () => {
    findUnique.mockResolvedValue(center({ razorpayWebhookSecret: 'abca_webhook_secret' }));

    const creds = await getCenterRazorpayCredentials('ctr_x');

    expect(creds).toMatchObject({
      keyId: 'rzp_live_env',
      keySecret: 'env_key_secret',
      webhookSecret: 'abca_webhook_secret',
      fromEnvFallback: true,
    });
  });

  it('falls back to the env webhook secret when the center has none', async () => {
    findUnique.mockResolvedValue(center({}));

    const creds = await getCenterRazorpayCredentials('ctr_x');

    expect(creds).toMatchObject({
      keyId: 'rzp_live_env',
      webhookSecret: 'env_webhook_secret',
      fromEnvFallback: true,
    });
  });

  it('returns null without keys anywhere, even if the center has a webhook secret', async () => {
    vi.stubEnv('RAZORPAY_KEY_ID', '');
    vi.stubEnv('RAZORPAY_KEY_SECRET', '');
    findUnique.mockResolvedValue(center({ razorpayWebhookSecret: 'abca_webhook_secret' }));

    expect(await getCenterRazorpayCredentials('ctr_x')).toBeNull();
  });
});
