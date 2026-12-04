-- "Remove" for machines and packages. A removed row is hidden from the
-- admin lists and stays inactive, but is kept so bookings, package
-- purchases and reports that point at it keep resolving. Nullable and
-- additive, so every existing row is untouched. IF NOT EXISTS keeps the
-- migration re-runnable.
ALTER TABLE "Machine" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
ALTER TABLE "Package" ADD COLUMN IF NOT EXISTS "archivedAt" TIMESTAMP(3);
