-- Commit plan and step notes (owner, 24 Dec 2026). Additive.
ALTER TABLE "home_projects" ADD COLUMN "planCommittedAt" TIMESTAMP(3);
ALTER TABLE "home_projects" ADD COLUMN "planCommittedHandover" DATE;
ALTER TABLE "home_projects" ADD COLUMN "planShownBeforeCommit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "home_checklist_items" ADD COLUMN "teamNote" TEXT;
-- Projects already in execution keep showing their plan to the customer until it is committed again.
UPDATE "home_projects" SET "planShownBeforeCommit" = true WHERE "executionPlannedAt" IS NOT NULL;
