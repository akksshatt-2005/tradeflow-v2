BEGIN;
-- Older installations may already have these objects from startup SQL.
-- AlterTable
ALTER TABLE "batches" ADD COLUMN IF NOT EXISTS "conversion_factor" INTEGER;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "address" TEXT,
ADD COLUMN IF NOT EXISTS "city" TEXT,
ADD COLUMN IF NOT EXISTS "drug_license_no" TEXT,
ADD COLUMN IF NOT EXISTS "email" TEXT,
ADD COLUMN IF NOT EXISTS "gstin" TEXT,
ADD COLUMN IF NOT EXISTS "phone" TEXT,
ADD COLUMN IF NOT EXISTS "pincode" TEXT,
ADD COLUMN IF NOT EXISTS "state" TEXT;

-- CreateTable
CREATE TABLE IF NOT EXISTS "purchase_returns" (
    "id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "supplier_id" TEXT NOT NULL,
    "return_number" TEXT NOT NULL,
    "return_date" TIMESTAMP(3) NOT NULL,
    "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "taxable_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "cgst_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "sgst_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "igst_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "round_off" DECIMAL(5,2) NOT NULL DEFAULT 0.0,
    "total_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.0,
    "reason" TEXT,
    "notes" TEXT,
    "created_by" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "purchase_return_items" (
    "id" TEXT NOT NULL,
    "purchase_return_id" TEXT NOT NULL,
    "item_id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "pack" TEXT DEFAULT '10 TAB',
    "batch_number" TEXT NOT NULL,
    "expiry_date" TIMESTAMP(3) NOT NULL,
    "strips" INTEGER NOT NULL DEFAULT 0,
    "loose_qty" INTEGER NOT NULL DEFAULT 0,
    "quantity" INTEGER NOT NULL,
    "return_rate" DECIMAL(10,2) NOT NULL,
    "mrp" DECIMAL(10,2) NOT NULL,
    "taxable_value" DECIMAL(10,2) NOT NULL,
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0.0,
    "gst_amount" DECIMAL(10,2) NOT NULL,
    "total_amount" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "licenses" (
    "id" TEXT NOT NULL,
    "license_key" TEXT NOT NULL,
    "registered_email" TEXT NOT NULL,
    "company_id" TEXT,
    "plan_type" TEXT NOT NULL DEFAULT 'RETAIL_STD',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "max_users" INTEGER NOT NULL DEFAULT 2,
    "grace_period_days" INTEGER NOT NULL DEFAULT 7,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activated_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "notes" TEXT,
    "vendor_username" TEXT,
    "vendor_password" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "licenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchase_returns_company_id_return_date_idx" ON "purchase_returns"("company_id", "return_date");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchase_returns_company_id_supplier_id_idx" ON "purchase_returns"("company_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "purchase_returns_company_id_return_number_key" ON "purchase_returns"("company_id", "return_number");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchase_return_items_purchase_return_id_idx" ON "purchase_return_items"("purchase_return_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchase_return_items_item_id_idx" ON "purchase_return_items"("item_id");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "purchase_return_items_batch_id_idx" ON "purchase_return_items"("batch_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "licenses_license_key_key" ON "licenses"("license_key");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "licenses_registered_email_status_idx" ON "licenses"("registered_email", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "licenses_company_id_expires_at_idx" ON "licenses"("company_id", "expires_at");

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "parties"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_purchase_return_id_fkey" FOREIGN KEY ("purchase_return_id") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- AddForeignKey
DO $$ BEGIN
    ALTER TABLE "licenses" ADD CONSTRAINT "licenses_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "purchase_returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_return_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "licenses" ENABLE ROW LEVEL SECURITY;
COMMIT;
