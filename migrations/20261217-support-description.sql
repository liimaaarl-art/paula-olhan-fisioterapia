BEGIN;
ALTER TABLE public.olhan_support_tickets
  DROP CONSTRAINT olhan_support_tickets_description_check,
  ADD CONSTRAINT olhan_support_tickets_description_check
  CHECK (char_length(btrim(description)) >= 3 AND char_length(description) <= 2000);
COMMIT;
