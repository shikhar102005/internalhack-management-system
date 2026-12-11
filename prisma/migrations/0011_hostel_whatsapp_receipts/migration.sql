ALTER TABLE "notification_outbox"
  ADD COLUMN "whatsapp_message_id" TEXT,
  ADD COLUMN "dispatch_started_at" TIMESTAMP(3);
