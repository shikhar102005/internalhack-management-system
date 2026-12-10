CREATE TABLE "mess_credit_usage_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "consumed_date" TIMESTAMP(3) NOT NULL,
    "items" TEXT[],
    "credits_used" INTEGER NOT NULL,
    "remaining_credits" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "raw_bill_text" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mess_credit_usage_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "mess_credit_usage_logs_user_id_consumed_date_idx" ON "mess_credit_usage_logs"("user_id", "consumed_date" DESC);

ALTER TABLE "mess_credit_usage_logs" ADD CONSTRAINT "mess_credit_usage_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "mess_credit_usage_logs" ADD CONSTRAINT "mess_credit_usage_logs_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
