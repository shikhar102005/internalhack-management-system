BEGIN;

-- The Fastify API owns application writes. Enable RLS on the app's tables and
-- remove implicit Data API grants, leaving the Prisma connection's role intact.
DO $$
DECLARE
  app_table text;
  client_role text;
BEGIN
  FOREACH app_table IN ARRAY ARRAY[
    'user_profiles', 'vtop_import_logs', 'form_templates', 'form_autofill_submissions',
    'buildings', 'floors', 'nav_nodes', 'nav_edges', 'messes', 'mess_menus',
    'mess_reviews', 'mess_queue_snapshots', 'mess_credit_listings', 'mess_credit_inquiries',
    'mess_credit_watches', 'mess_credit_balances', 'mess_credit_transactions',
    'mess_credit_usage_logs', 'lost_found_items', 'lost_found_matches', 'marketplace_items',
    'collaborator_posts', 'collaborator_interests', 'courses', 'timetable_slots',
    'shared_notes', 'note_votes', 'study_groups', 'study_group_members', 'transport_routes',
    'cab_fare_query_logs', 'clubs', 'campus_events', 'event_registrations', 'meetups',
    'meetup_participants', 'laundry_facilities', 'laundry_subscriptions', 'campus_facilities',
    'notification_preferences', 'notifications', 'hostel_requests', 'notification_outbox',
    '_prisma_migrations'
  ] LOOP
    IF app_table = '_prisma_migrations' AND to_regclass('public._prisma_migrations') IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', app_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', app_table);
    FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', app_table, client_role);
    END LOOP;
  END LOOP;
END $$;

-- Plain PostgreSQL installations have no Supabase client roles or Auth schema.
DO $$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL
    OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    RETURN;
  END IF;

  CREATE SCHEMA campus_private;
  REVOKE ALL ON SCHEMA campus_private FROM PUBLIC;
  GRANT USAGE ON SCHEMA campus_private TO authenticated;

  CREATE FUNCTION campus_private.current_profile_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $function$
      SELECT id FROM public.user_profiles WHERE supabase_user_id = (SELECT auth.uid())::text;
    $function$;

  CREATE FUNCTION campus_private.can_read_credit_inquiry(inquiry_listing_id uuid, inquiry_sender_id uuid)
    RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
    AS $function$
      SELECT EXISTS (
        SELECT 1
        FROM public.mess_credit_listings AS listing
        CROSS JOIN (SELECT campus_private.current_profile_id() AS id) AS viewer
        WHERE listing.id = inquiry_listing_id AND (
          listing.seller_id = viewer.id OR inquiry_sender_id = viewer.id OR (
            inquiry_sender_id = listing.seller_id AND EXISTS (
              SELECT 1 FROM public.mess_credit_inquiries AS inquiry
              WHERE inquiry.listing_id = listing.id AND inquiry.sender_id = viewer.id
            )
          )
        )
      );
    $function$;

  REVOKE ALL ON FUNCTION campus_private.current_profile_id() FROM PUBLIC;
  REVOKE ALL ON FUNCTION campus_private.can_read_credit_inquiry(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION campus_private.current_profile_id() TO authenticated;
  GRANT EXECUTE ON FUNCTION campus_private.can_read_credit_inquiry(uuid, uuid) TO authenticated;

  -- Keep existing Realtime feeds readable where intended. Private feeds are
  -- scoped to each user's linked notification or conversation rows.
  GRANT SELECT ON public.notifications, public.mess_credit_inquiries, public.mess_credit_listings,
    public.mess_queue_snapshots, public.laundry_facilities TO authenticated;
  CREATE POLICY notification_owner ON public.notifications
    FOR SELECT TO authenticated USING (user_id = (SELECT campus_private.current_profile_id()));
  CREATE POLICY inquiry_participant ON public.mess_credit_inquiries
    FOR SELECT TO authenticated USING (campus_private.can_read_credit_inquiry(listing_id, sender_id));
  CREATE POLICY listing_read ON public.mess_credit_listings FOR SELECT TO authenticated USING (true);
  CREATE POLICY queue_read ON public.mess_queue_snapshots FOR SELECT TO authenticated USING (true);
  CREATE POLICY laundry_read ON public.laundry_facilities FOR SELECT TO authenticated USING (true);
END $$;

COMMIT;
