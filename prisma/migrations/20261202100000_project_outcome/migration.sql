CREATE TYPE "ProjectOutcome" AS ENUM ('NOT_SUCCESSFUL', 'CANCELLED');

ALTER TABLE "home_projects" ADD COLUMN "outcome" "ProjectOutcome";
