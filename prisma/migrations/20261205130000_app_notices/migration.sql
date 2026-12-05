-- In-app notices: messages an admin posts for players, shown as a banner
-- under the navbar and listed on the Alerts page. centerId NULL = every
-- center (super admin only). See src/lib/notices.ts.

-- CreateTable
CREATE TABLE "Notice" (
    "id" TEXT NOT NULL,
    "centerId" TEXT,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "tone" TEXT NOT NULL DEFAULT 'INFO',
    "linkUrl" TEXT,
    "linkLabel" TEXT,
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Notice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Notice_centerId_isActive_idx" ON "Notice"("centerId", "isActive");

-- AddForeignKey
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notice" ADD CONSTRAINT "Notice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

