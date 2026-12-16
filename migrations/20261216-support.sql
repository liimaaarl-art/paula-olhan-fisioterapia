BEGIN;
CREATE TABLE IF NOT EXISTS public.olhan_support_tickets (
  id uuid PRIMARY KEY,
  requester_id text NOT NULL,
  requester_role text NOT NULL CHECK (requester_role IN ('admin','collaborator')),
  category text NOT NULL CHECK (category IN ('acesso','agenda','evolucao','arquivos','outro')),
  description text NOT NULL CHECK (char_length(description) BETWEEN 8 AND 2000),
  attachments jsonb NOT NULL DEFAULT '[]',
  notified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS olhan_support_owner_date ON public.olhan_support_tickets(requester_id, created_at DESC);
ALTER TABLE public.olhan_support_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.olhan_support_tickets FROM PUBLIC;
COMMIT;
