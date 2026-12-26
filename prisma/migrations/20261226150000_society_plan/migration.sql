-- The weekly society plan (owner, 26 Dec 2026). Additive only.
ALTER TABLE "studio_societies" ADD COLUMN "actionNote" TEXT;
ALTER TABLE "studio_societies" ADD COLUMN "actionNoteBy" TEXT;
ALTER TABLE "studio_societies" ADD COLUMN "actionNoteAt" TIMESTAMP(3);
ALTER TABLE "studio_societies" ADD COLUMN "holdUntil" TIMESTAMP(3);
ALTER TABLE "studio_societies" ADD COLUMN "holdReason" TEXT;
ALTER TABLE "studio_societies" ADD COLUMN "valueFromLakh" INTEGER;
ALTER TABLE "studio_societies" ADD COLUMN "valueToLakh" INTEGER;
ALTER TABLE "studio_societies" ADD COLUMN "farAway" BOOLEAN NOT NULL DEFAULT false;
