-- Work-order lines: site measurement as length x width in mm (owner, 26 Dec 2026). Additive.
ALTER TABLE "home_work_order_lines" ADD COLUMN "measuredLengthMm" INTEGER;
ALTER TABLE "home_work_order_lines" ADD COLUMN "measuredWidthMm" INTEGER;
