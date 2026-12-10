ALTER TABLE "user_profiles"
  ADD COLUMN "monthly_credits_total" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "monthly_credits_remaining" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "monthly_credits_month" TEXT;

ALTER TABLE "mess_credit_usage_logs"
  ALTER COLUMN "mess_id" DROP NOT NULL;
