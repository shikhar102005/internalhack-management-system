-- Add PAID and RESTAURANT to MessType enum
ALTER TYPE "MessType" ADD VALUE IF NOT EXISTS 'PAID';
ALTER TYPE "MessType" ADD VALUE IF NOT EXISTS 'RESTAURANT';

-- Create MessCreditTransactionStatus enum
CREATE TYPE "MessCreditTransactionStatus" AS ENUM ('PENDING', 'COMPLETED', 'CANCELLED');

-- Create mess_credit_balances table
CREATE TABLE "mess_credit_balances" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "remaining_credits" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mess_credit_balances_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "mess_credit_balances_user_id_mess_id_key" ON "mess_credit_balances"("user_id", "mess_id");
CREATE INDEX "mess_credit_balances_user_id_idx" ON "mess_credit_balances"("user_id");

ALTER TABLE "mess_credit_balances" ADD CONSTRAINT "mess_credit_balances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mess_credit_balances" ADD CONSTRAINT "mess_credit_balances_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Create mess_credit_transactions table
CREATE TABLE "mess_credit_transactions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "listing_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "meal_type" "MealType" NOT NULL,
    "credits_count" INTEGER NOT NULL,
    "amount_inr" INTEGER NOT NULL,
    "status" "MessCreditTransactionStatus" NOT NULL DEFAULT 'PENDING',
    "transferred_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mess_credit_transactions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mess_credit_transactions_seller_id_created_at_idx" ON "mess_credit_transactions"("seller_id", "created_at" DESC);
CREATE INDEX "mess_credit_transactions_buyer_id_created_at_idx" ON "mess_credit_transactions"("buyer_id", "created_at" DESC);
CREATE INDEX "mess_credit_transactions_listing_id_idx" ON "mess_credit_transactions"("listing_id");

ALTER TABLE "mess_credit_transactions" ADD CONSTRAINT "mess_credit_transactions_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "mess_credit_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mess_credit_transactions" ADD CONSTRAINT "mess_credit_transactions_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mess_credit_transactions" ADD CONSTRAINT "mess_credit_transactions_buyer_id_fkey" FOREIGN KEY ("buyer_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mess_credit_transactions" ADD CONSTRAINT "mess_credit_transactions_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
