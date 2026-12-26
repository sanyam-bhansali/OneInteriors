-- The society weekly plan, set by hand (owner, 26 Dec 2026). Additive only.
ALTER TABLE "studio_societies" ADD COLUMN "categoryOverride" TEXT;
ALTER TABLE "studio_societies" ADD COLUMN "categoryReason" TEXT;
ALTER TABLE "studio_societies" ADD COLUMN "weeklyCalls" INTEGER;
ALTER TABLE "studio_societies" ADD COLUMN "weeklyCallsWeek" TIMESTAMP(3);
ALTER TABLE "studio_societies" ADD COLUMN "weekFirst" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "studio_members" ADD COLUMN "callsPerDay" INTEGER;
