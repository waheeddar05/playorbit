import { prisma } from './prisma';
import { isPolicyEnabled } from './policy';

/**
 * Whether a user may pay cash at a center: the center allows cash
 * (CASH_PAYMENT_ENABLED), or an admin granted this user cash there
 * (CashPaymentUser). The same rule decides when /api/payments/config
 * offers cash, and book-resource lets cash skip online payment only when
 * it holds.
 */
export async function canPayCash(centerId: string, userId: string): Promise<boolean> {
  if (await isPolicyEnabled('CASH_PAYMENT_ENABLED', centerId)) return true;
  const grant = await prisma.cashPaymentUser.findUnique({
    where: { centerId_userId: { centerId, userId } },
    select: { id: true },
  });
  return !!grant;
}
