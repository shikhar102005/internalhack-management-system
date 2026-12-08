CREATE TYPE "HostelRequestType" AS ENUM ('CLEANING', 'MAINTENANCE');
CREATE TYPE "HostelMaintenanceCategory" AS ENUM (
  'ELECTRICAL',
  'PLUMBING',
  'CARPENTRY',
  'INTERNET',
  'OTHER'
);
CREATE TYPE "OutboxStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

CREATE TABLE "hostel_requests" (
  "id" UUID NOT NULL,
  "type" "HostelRequestType" NOT NULL,
  "user_id" UUID NOT NULL,
  "room" TEXT NOT NULL,
  "category" "HostelMaintenanceCategory",
  "description" TEXT,
  "photo_path" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "hostel_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "hostel_requests_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "hostel_requests_user_id_created_at_idx"
  ON "hostel_requests"("user_id", "created_at");

CREATE TABLE "notification_outbox" (
  "id" UUID NOT NULL,
  "hostel_request_id" UUID,
  "channel" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "OutboxStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sent_at" TIMESTAMP(3),
  CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_outbox_hostel_request_id_fkey"
    FOREIGN KEY ("hostel_request_id") REFERENCES "hostel_requests"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "notification_outbox_status_created_at_idx"
  ON "notification_outbox"("status", "created_at");
CREATE UNIQUE INDEX "notification_outbox_hostel_request_id_key"
  ON "notification_outbox"("hostel_request_id");
