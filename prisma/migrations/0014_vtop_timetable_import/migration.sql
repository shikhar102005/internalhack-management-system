BEGIN;

CREATE TABLE "vtop_timetable_imports" (
  "user_id" UUID NOT NULL,
  "snapshot" JSONB NOT NULL,
  CONSTRAINT "vtop_timetable_imports_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "vtop_timetable_imports_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

ALTER TABLE public.vtop_timetable_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.vtop_timetable_imports FROM PUBLIC;
DO $$
DECLARE
  client_role text;
BEGIN
  FOR client_role IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated') LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.vtop_timetable_imports FROM %I', client_role);
  END LOOP;
END $$;

COMMIT;
