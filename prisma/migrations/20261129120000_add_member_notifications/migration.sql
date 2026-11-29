-- Per-member inbox behind the portal bell. A unique dedupe key lets repeated
-- fee-due notices and receipts for the same month replace one another.
CREATE TABLE "MemberNotification" (
    "id" SERIAL NOT NULL,
    "memberId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "href" TEXT,
    "dedupeKey" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemberNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MemberNotification_dedupeKey_key" ON "MemberNotification"("dedupeKey");

CREATE INDEX "MemberNotification_memberId_createdAt_idx" ON "MemberNotification"("memberId", "createdAt");

CREATE INDEX "MemberNotification_memberId_readAt_idx" ON "MemberNotification"("memberId", "readAt");

ALTER TABLE "MemberNotification" ADD CONSTRAINT "MemberNotification_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
