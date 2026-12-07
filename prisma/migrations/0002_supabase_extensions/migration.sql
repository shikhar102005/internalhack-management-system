-- Enable fuzzy text search extension (used for Lost & Found matching and room search)
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN trigram indexes for fast similarity / ILIKE search
CREATE INDEX IF NOT EXISTS idx_lost_found_items_title_trgm
  ON lost_found_items USING gin (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_lost_found_items_description_trgm
  ON lost_found_items USING gin (description gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_nav_nodes_searchable_trgm
  ON nav_nodes USING gin (searchable_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_shared_notes_title_trgm
  ON shared_notes USING gin (title gin_trgm_ops);

-- Safely enroll real-time tables into Supabase Realtime publication if it exists
DO $$
DECLARE
  tbl text;
  realtime_tables text[] := ARRAY[
    'notifications',
    'mess_queue_snapshots',
    'mess_credit_listings',
    'mess_credit_inquiries',
    'laundry_facilities'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH tbl IN ARRAY realtime_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
      END IF;
    END LOOP;
  END IF;
END $$;
