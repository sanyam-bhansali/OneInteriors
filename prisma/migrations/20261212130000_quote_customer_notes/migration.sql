-- General notes for the customer on a quotation (owner, 12 Dec 2026). Additive, nullable: existing quotations have none.
ALTER TABLE "studio_quotes" ADD COLUMN "customerNotes" TEXT;
