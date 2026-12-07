-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('STUDENT', 'CLUB_ADMIN', 'STAFF', 'ADMIN');

-- CreateEnum
CREATE TYPE "PlatformModule" AS ENUM ('NAVIGATION', 'DINING', 'UTILITIES', 'ACADEMICS', 'TRANSPORT', 'EVENTS', 'SERVICES', 'INTEGRATION');

-- CreateEnum
CREATE TYPE "NavNodeType" AS ENUM ('ROOM', 'LAB', 'FACULTY_CABIN', 'STAIRS', 'LIFT', 'ENTRANCE', 'CORRIDOR');

-- CreateEnum
CREATE TYPE "NavEdgeType" AS ENUM ('CORRIDOR', 'STAIRS', 'LIFT');

-- CreateEnum
CREATE TYPE "MessType" AS ENUM ('VEG', 'NON_VEG', 'SPECIAL', 'FOOD_PARK');

-- CreateEnum
CREATE TYPE "MealType" AS ENUM ('BREAKFAST', 'LUNCH', 'SNACKS', 'DINNER');

-- CreateEnum
CREATE TYPE "CrowdLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "DataSource" AS ENUM ('AUTOMATED', 'STAFF', 'STUDENT');

-- CreateEnum
CREATE TYPE "MessCreditListingStatus" AS ENUM ('OPEN', 'RESERVED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LostFoundKind" AS ENUM ('LOST', 'FOUND');

-- CreateEnum
CREATE TYPE "LostFoundStatus" AS ENUM ('OPEN', 'MATCHED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('PENDING', 'CONFIRMED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "MarketplaceStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'SOLD');

-- CreateEnum
CREATE TYPE "RegistrationStatus" AS ENUM ('REGISTERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MeetupCategory" AS ENUM ('MOVIE', 'OUTING', 'HOBBY', 'STUDY');

-- CreateEnum
CREATE TYPE "LaundryStatus" AS ENUM ('AVAILABLE', 'BUSY', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "FacilityCategory" AS ENUM ('CAFE', 'SPORTS_COURT', 'GYM', 'ATM', 'MEDICAL', 'LIBRARY', 'OTHER');

-- CreateEnum
CREATE TYPE "NotificationSurface" AS ENUM ('HOME_PUSH', 'IN_MODULE', 'MUTED_ARCHIVE');

-- CreateEnum
CREATE TYPE "VtopImportSource" AS ENUM ('JSON', 'HTML', 'DEMO');

-- CreateTable
CREATE TABLE "user_profiles" (
    "id" UUID NOT NULL,
    "supabase_user_id" TEXT NOT NULL,
    "reg_no" TEXT,
    "vit_email" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'STUDENT',
    "branch" TEXT,
    "semester" INTEGER,
    "hostel_block" TEXT,
    "room_number" TEXT,
    "vtop_synced_at" TIMESTAMP(3),
    "autofill_data" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vtop_import_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "source_type" "VtopImportSource" NOT NULL,
    "imported_courses_count" INTEGER NOT NULL DEFAULT 0,
    "imported_slots_count" INTEGER NOT NULL DEFAULT 0,
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vtop_import_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_templates" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "schema_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_autofill_submissions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "filled_data" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "form_autofill_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "buildings" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "total_floors" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "floors" (
    "id" UUID NOT NULL,
    "building_id" UUID NOT NULL,
    "floor_number" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "blueprint_url" TEXT,
    "width_px" INTEGER NOT NULL DEFAULT 1000,
    "height_px" INTEGER NOT NULL DEFAULT 800,

    CONSTRAINT "floors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nav_nodes" (
    "id" UUID NOT NULL,
    "floor_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" "NavNodeType" NOT NULL,
    "x" DOUBLE PRECISION NOT NULL,
    "y" DOUBLE PRECISION NOT NULL,
    "searchable_text" TEXT NOT NULL,

    CONSTRAINT "nav_nodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nav_edges" (
    "id" UUID NOT NULL,
    "from_node_id" UUID NOT NULL,
    "to_node_id" UUID NOT NULL,
    "distance_meters" DOUBLE PRECISION NOT NULL,
    "is_accessible" BOOLEAN NOT NULL DEFAULT true,
    "edge_type" "NavEdgeType" NOT NULL,

    CONSTRAINT "nav_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "block" TEXT NOT NULL,
    "type" "MessType" NOT NULL,
    "timings" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "messes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_menus" (
    "id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "meal_type" "MealType" NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "mess_menus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_reviews" (
    "id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "dish_name" TEXT,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mess_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_queue_snapshots" (
    "id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "reported_by_user_id" UUID NOT NULL,
    "estimated_wait_minutes" INTEGER NOT NULL,
    "crowd_level" "CrowdLevel" NOT NULL,
    "source" "DataSource" NOT NULL DEFAULT 'STUDENT',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mess_queue_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_credit_listings" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "mess_id" UUID NOT NULL,
    "meal_type" "MealType" NOT NULL,
    "valid_date" TIMESTAMP(3) NOT NULL,
    "credits_count" INTEGER NOT NULL DEFAULT 1,
    "asking_price_inr" INTEGER NOT NULL,
    "notes" TEXT,
    "contact_hint" TEXT,
    "status" "MessCreditListingStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "mess_credit_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_credit_inquiries" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mess_credit_inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mess_credit_watches" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "mess_id" UUID,
    "max_price_inr" INTEGER,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mess_credit_watches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lost_found_items" (
    "id" UUID NOT NULL,
    "reporter_id" UUID NOT NULL,
    "kind" "LostFoundKind" NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "building_id" UUID,
    "location_note" TEXT,
    "image_url" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "LostFoundStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lost_found_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lost_found_matches" (
    "id" UUID NOT NULL,
    "lost_item_id" UUID NOT NULL,
    "found_item_id" UUID NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lost_found_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketplace_items" (
    "id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "price_inr" INTEGER NOT NULL,
    "is_exchange" BOOLEAN NOT NULL DEFAULT false,
    "condition" TEXT NOT NULL DEFAULT 'GOOD',
    "image_url" TEXT,
    "status" "MarketplaceStatus" NOT NULL DEFAULT 'AVAILABLE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "marketplace_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collaborator_posts" (
    "id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "skills_needed" TEXT[],
    "team_size_max" INTEGER NOT NULL DEFAULT 4,
    "is_open" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collaborator_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collaborator_interests" (
    "id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "message" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collaborator_interests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "courses" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "credits" INTEGER NOT NULL DEFAULT 3,

    CONSTRAINT "courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_slots" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "slot_code" TEXT NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "room_code" TEXT,
    "faculty_name" TEXT,

    CONSTRAINT "timetable_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shared_notes" (
    "id" UUID NOT NULL,
    "uploader_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "faculty_name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "module_tag" TEXT,
    "file_url" TEXT NOT NULL,
    "upvote_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shared_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_votes" (
    "note_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "note_votes_pkey" PRIMARY KEY ("note_id","user_id")
);

-- CreateTable
CREATE TABLE "study_groups" (
    "id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "day_of_week" INTEGER,
    "start_minute" INTEGER,
    "end_minute" INTEGER,
    "location" TEXT,
    "max_members" INTEGER NOT NULL DEFAULT 10,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "study_group_members" (
    "group_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "study_group_members_pkey" PRIMARY KEY ("group_id","user_id")
);

-- CreateTable
CREATE TABLE "transport_routes" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "schedule_times" TEXT[],
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transport_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cab_fare_query_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "pickup_label" TEXT NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "drop_label" TEXT NOT NULL,
    "drop_lat" DOUBLE PRECISION NOT NULL,
    "drop_lng" DOUBLE PRECISION NOT NULL,
    "quotes_json" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cab_fare_query_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clubs" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "admin_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clubs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campus_events" (
    "id" UUID NOT NULL,
    "club_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "building_id" UUID,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "registration_url" TEXT,
    "is_internal_registration" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campus_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_registrations" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'REGISTERED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meetups" (
    "id" UUID NOT NULL,
    "creator_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "category" "MeetupCategory" NOT NULL,
    "location" TEXT NOT NULL,
    "meetup_at" TIMESTAMP(3) NOT NULL,
    "max_people" INTEGER NOT NULL DEFAULT 6,
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meetups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meetup_participants" (
    "meetup_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "meetup_participants_pkey" PRIMARY KEY ("meetup_id","user_id")
);

-- CreateTable
CREATE TABLE "laundry_facilities" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "block_code" TEXT NOT NULL,
    "total_machines" INTEGER NOT NULL,
    "available_machines" INTEGER NOT NULL,
    "status" "LaundryStatus" NOT NULL DEFAULT 'AVAILABLE',
    "source" "DataSource" NOT NULL DEFAULT 'AUTOMATED',
    "updated_by_user_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "laundry_facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "laundry_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "laundry_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campus_facilities" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" "FacilityCategory" NOT NULL,
    "building_id" UUID,
    "location_text" TEXT NOT NULL,
    "open_hours" TEXT NOT NULL,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campus_facilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "module" "PlatformModule" NOT NULL,
    "priority_rank" INTEGER NOT NULL DEFAULT 5,
    "is_priority" BOOLEAN NOT NULL DEFAULT false,
    "is_muted" BOOLEAN NOT NULL DEFAULT false,
    "push_enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "module" "PlatformModule" NOT NULL,
    "event_type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "matches_requirement" BOOLEAN NOT NULL DEFAULT false,
    "requirement_reason" TEXT,
    "tier" INTEGER NOT NULL DEFAULT 2,
    "user_priority_snapshot" INTEGER NOT NULL DEFAULT 5,
    "surface" "NotificationSurface" NOT NULL DEFAULT 'IN_MODULE',
    "is_flagged" BOOLEAN NOT NULL DEFAULT false,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_supabase_user_id_key" ON "user_profiles"("supabase_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_reg_no_key" ON "user_profiles"("reg_no");

-- CreateIndex
CREATE UNIQUE INDEX "user_profiles_vit_email_key" ON "user_profiles"("vit_email");

-- CreateIndex
CREATE INDEX "vtop_import_logs_user_id_imported_at_idx" ON "vtop_import_logs"("user_id", "imported_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "form_templates_code_key" ON "form_templates"("code");

-- CreateIndex
CREATE INDEX "form_autofill_submissions_user_id_created_at_idx" ON "form_autofill_submissions"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "buildings_code_key" ON "buildings"("code");

-- CreateIndex
CREATE UNIQUE INDEX "floors_building_id_floor_number_key" ON "floors"("building_id", "floor_number");

-- CreateIndex
CREATE INDEX "nav_nodes_code_idx" ON "nav_nodes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "nav_nodes_floor_id_code_key" ON "nav_nodes"("floor_id", "code");

-- CreateIndex
CREATE INDEX "nav_edges_from_node_id_idx" ON "nav_edges"("from_node_id");

-- CreateIndex
CREATE INDEX "nav_edges_to_node_id_idx" ON "nav_edges"("to_node_id");

-- CreateIndex
CREATE UNIQUE INDEX "nav_edges_from_node_id_to_node_id_key" ON "nav_edges"("from_node_id", "to_node_id");

-- CreateIndex
CREATE UNIQUE INDEX "messes_code_key" ON "messes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "mess_menus_mess_id_day_of_week_meal_type_key" ON "mess_menus"("mess_id", "day_of_week", "meal_type");

-- CreateIndex
CREATE INDEX "mess_reviews_mess_id_created_at_idx" ON "mess_reviews"("mess_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "mess_queue_snapshots_mess_id_created_at_idx" ON "mess_queue_snapshots"("mess_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "mess_credit_listings_status_valid_date_idx" ON "mess_credit_listings"("status", "valid_date");

-- CreateIndex
CREATE INDEX "mess_credit_listings_mess_id_status_idx" ON "mess_credit_listings"("mess_id", "status");

-- CreateIndex
CREATE INDEX "mess_credit_inquiries_listing_id_created_at_idx" ON "mess_credit_inquiries"("listing_id", "created_at");

-- CreateIndex
CREATE INDEX "mess_credit_watches_user_id_is_active_idx" ON "mess_credit_watches"("user_id", "is_active");

-- CreateIndex
CREATE INDEX "lost_found_items_kind_status_category_idx" ON "lost_found_items"("kind", "status", "category");

-- CreateIndex
CREATE INDEX "lost_found_matches_score_idx" ON "lost_found_matches"("score" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "lost_found_matches_lost_item_id_found_item_id_key" ON "lost_found_matches"("lost_item_id", "found_item_id");

-- CreateIndex
CREATE INDEX "marketplace_items_status_category_idx" ON "marketplace_items"("status", "category");

-- CreateIndex
CREATE INDEX "collaborator_posts_is_open_domain_idx" ON "collaborator_posts"("is_open", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "collaborator_interests_post_id_user_id_key" ON "collaborator_interests"("post_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "courses_code_key" ON "courses"("code");

-- CreateIndex
CREATE INDEX "timetable_slots_user_id_day_of_week_start_minute_idx" ON "timetable_slots"("user_id", "day_of_week", "start_minute");

-- CreateIndex
CREATE INDEX "shared_notes_course_id_faculty_name_idx" ON "shared_notes"("course_id", "faculty_name");

-- CreateIndex
CREATE INDEX "study_groups_course_id_idx" ON "study_groups"("course_id");

-- CreateIndex
CREATE INDEX "cab_fare_query_logs_user_id_created_at_idx" ON "cab_fare_query_logs"("user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "clubs_name_key" ON "clubs"("name");

-- CreateIndex
CREATE INDEX "campus_events_starts_at_idx" ON "campus_events"("starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_registrations_event_id_user_id_key" ON "event_registrations"("event_id", "user_id");

-- CreateIndex
CREATE INDEX "meetups_meetup_at_idx" ON "meetups"("meetup_at");

-- CreateIndex
CREATE UNIQUE INDEX "laundry_facilities_code_key" ON "laundry_facilities"("code");

-- CreateIndex
CREATE UNIQUE INDEX "laundry_subscriptions_user_id_facility_id_key" ON "laundry_subscriptions"("user_id", "facility_id");

-- CreateIndex
CREATE INDEX "campus_facilities_category_is_available_idx" ON "campus_facilities"("category", "is_available");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_user_id_module_key" ON "notification_preferences"("user_id", "module");

-- CreateIndex
CREATE INDEX "notifications_user_id_tier_user_priority_snapshot_created_a_idx" ON "notifications"("user_id", "tier", "user_priority_snapshot", "created_at" DESC);

-- CreateIndex
CREATE INDEX "notifications_user_id_surface_is_read_idx" ON "notifications"("user_id", "surface", "is_read");

-- AddForeignKey
ALTER TABLE "vtop_import_logs" ADD CONSTRAINT "vtop_import_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_autofill_submissions" ADD CONSTRAINT "form_autofill_submissions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "form_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_autofill_submissions" ADD CONSTRAINT "form_autofill_submissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "floors" ADD CONSTRAINT "floors_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nav_nodes" ADD CONSTRAINT "nav_nodes_floor_id_fkey" FOREIGN KEY ("floor_id") REFERENCES "floors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nav_edges" ADD CONSTRAINT "nav_edges_from_node_id_fkey" FOREIGN KEY ("from_node_id") REFERENCES "nav_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nav_edges" ADD CONSTRAINT "nav_edges_to_node_id_fkey" FOREIGN KEY ("to_node_id") REFERENCES "nav_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_menus" ADD CONSTRAINT "mess_menus_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_reviews" ADD CONSTRAINT "mess_reviews_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_reviews" ADD CONSTRAINT "mess_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_queue_snapshots" ADD CONSTRAINT "mess_queue_snapshots_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_queue_snapshots" ADD CONSTRAINT "mess_queue_snapshots_reported_by_user_id_fkey" FOREIGN KEY ("reported_by_user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_listings" ADD CONSTRAINT "mess_credit_listings_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_listings" ADD CONSTRAINT "mess_credit_listings_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_inquiries" ADD CONSTRAINT "mess_credit_inquiries_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "mess_credit_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_inquiries" ADD CONSTRAINT "mess_credit_inquiries_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_watches" ADD CONSTRAINT "mess_credit_watches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mess_credit_watches" ADD CONSTRAINT "mess_credit_watches_mess_id_fkey" FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_items" ADD CONSTRAINT "lost_found_items_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_items" ADD CONSTRAINT "lost_found_items_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_matches" ADD CONSTRAINT "lost_found_matches_lost_item_id_fkey" FOREIGN KEY ("lost_item_id") REFERENCES "lost_found_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lost_found_matches" ADD CONSTRAINT "lost_found_matches_found_item_id_fkey" FOREIGN KEY ("found_item_id") REFERENCES "lost_found_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketplace_items" ADD CONSTRAINT "marketplace_items_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaborator_posts" ADD CONSTRAINT "collaborator_posts_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaborator_interests" ADD CONSTRAINT "collaborator_interests_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "collaborator_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collaborator_interests" ADD CONSTRAINT "collaborator_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_notes" ADD CONSTRAINT "shared_notes_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shared_notes" ADD CONSTRAINT "shared_notes_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note_votes" ADD CONSTRAINT "note_votes_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "shared_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note_votes" ADD CONSTRAINT "note_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_group_members" ADD CONSTRAINT "study_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "study_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_group_members" ADD CONSTRAINT "study_group_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cab_fare_query_logs" ADD CONSTRAINT "cab_fare_query_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_admin_user_id_fkey" FOREIGN KEY ("admin_user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus_events" ADD CONSTRAINT "campus_events_club_id_fkey" FOREIGN KEY ("club_id") REFERENCES "clubs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus_events" ADD CONSTRAINT "campus_events_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "campus_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_registrations" ADD CONSTRAINT "event_registrations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetups" ADD CONSTRAINT "meetups_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetup_participants" ADD CONSTRAINT "meetup_participants_meetup_id_fkey" FOREIGN KEY ("meetup_id") REFERENCES "meetups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meetup_participants" ADD CONSTRAINT "meetup_participants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laundry_facilities" ADD CONSTRAINT "laundry_facilities_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laundry_subscriptions" ADD CONSTRAINT "laundry_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "laundry_subscriptions" ADD CONSTRAINT "laundry_subscriptions_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "laundry_facilities"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campus_facilities" ADD CONSTRAINT "campus_facilities_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
