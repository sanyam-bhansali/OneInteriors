-- The studio's own delay reasons (owner, 17 Dec 2026). Additive and nullable: an older row has no label, a studio with none uses the default list.
ALTER TABLE "studios" ADD COLUMN "delayReasons" JSONB;
ALTER TABLE "home_project_date_changes" ADD COLUMN "reasonLabel" TEXT;
ALTER TABLE "home_step_delays" ADD COLUMN "label" TEXT;
