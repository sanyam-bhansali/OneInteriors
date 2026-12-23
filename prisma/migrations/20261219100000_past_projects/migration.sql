-- Past projects (owner, 19 Dec 2026; modules/studio-past): the studio's old projects,
-- brought in from the accounts sheet, one tax invoice per payment in the portal's own
-- series (HPLR/26-27/0001). Expand only: one new member flag (who opens only the
-- portal) and three new tables. No existing table's data or columns change.

ALTER TABLE "studio_members" ADD COLUMN "pastOnly" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "studio_past_projects" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "clientName" TEXT NOT NULL,
    "clientKey" TEXT NOT NULL,
    "quoteNumber" TEXT,
    "quoteLines" JSONB,
    "quoteTaxablePaise" BIGINT,
    "quoteTotalPaise" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "studio_past_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_past_payments" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "amountPaise" BIGINT NOT NULL,
    "paidOn" TEXT,

    CONSTRAINT "studio_past_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "studio_past_invoices" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "fyStart" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "studio_past_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "studio_past_projects_studioId_clientKey_key" ON "studio_past_projects"("studioId", "clientKey");

-- CreateIndex
CREATE UNIQUE INDEX "studio_past_payments_projectId_position_key" ON "studio_past_payments"("projectId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "studio_past_invoices_paymentId_key" ON "studio_past_invoices"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "studio_past_invoices_studioId_fyStart_seq_key" ON "studio_past_invoices"("studioId", "fyStart", "seq");

-- AddForeignKey
ALTER TABLE "studio_past_projects" ADD CONSTRAINT "studio_past_projects_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_past_payments" ADD CONSTRAINT "studio_past_payments_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "studio_past_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_past_invoices" ADD CONSTRAINT "studio_past_invoices_studioId_fkey" FOREIGN KEY ("studioId") REFERENCES "studios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "studio_past_invoices" ADD CONSTRAINT "studio_past_invoices_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "studio_past_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row level security: closed to the anon and authenticated roles (the app reaches them through the server only).
ALTER TABLE "studio_past_projects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "studio_past_projects" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON "studio_past_projects" FROM anon, authenticated;
ALTER TABLE "studio_past_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "studio_past_payments" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON "studio_past_payments" FROM anon, authenticated;
ALTER TABLE "studio_past_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "studio_past_invoices" FORCE ROW LEVEL SECURITY;
REVOKE ALL ON "studio_past_invoices" FROM anon, authenticated;
