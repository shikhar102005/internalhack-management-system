ALTER TABLE "notification_outbox" ADD COLUMN "receipt_expires_at" TIMESTAMP(3);

UPDATE "notification_outbox"
SET "receipt_expires_at" = CURRENT_TIMESTAMP + INTERVAL '10 minutes'
WHERE "status" = 'PENDING' AND "whatsapp_message_id" IS NOT NULL;
