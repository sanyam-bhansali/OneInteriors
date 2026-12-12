-- A decor element on a quotation line (owner, 12 Dec 2026): tagged by hand in the design quotation. Additive, defaults to false.
ALTER TABLE "studio_quote_lines" ADD COLUMN "decor" BOOLEAN NOT NULL DEFAULT false;
