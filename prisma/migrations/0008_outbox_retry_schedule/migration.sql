ALTER TABLE "notification_outbox"
  ADD COLUMN "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

DROP INDEX "notification_outbox_status_created_at_idx";
CREATE INDEX "notification_outbox_status_next_attempt_at_created_at_idx"
  ON "notification_outbox"("status", "next_attempt_at", "created_at");
