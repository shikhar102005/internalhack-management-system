ALTER TABLE "mess_credit_usage_logs"
  DROP CONSTRAINT "mess_credit_usage_logs_mess_id_fkey",
  ADD CONSTRAINT "mess_credit_usage_logs_mess_id_fkey"
  FOREIGN KEY ("mess_id") REFERENCES "messes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
