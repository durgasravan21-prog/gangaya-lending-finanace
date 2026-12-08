-- Performance & Anti-N+1 Indexes for Gangaya Finance PostgreSQL / Supabase
-- Covers normalized ledger tables + JSON document lookup performance

CREATE INDEX IF NOT EXISTS idx_borrowers_phone_active
  ON public.borrowers (phone)
  WHERE archived = FALSE AND blocked = FALSE;

CREATE INDEX IF NOT EXISTS idx_borrowers_village_active
  ON public.borrowers (village_id, archived);

CREATE INDEX IF NOT EXISTS idx_loans_borrower_status_date
  ON public.loans (borrower_id, status, disbursed_date DESC);

CREATE INDEX IF NOT EXISTS idx_payments_borrower_date
  ON public.payments (borrower_id, payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_payment_proofs_status_created
  ON public.payment_proofs (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_proofs_borrower_status
  ON public.payment_proofs (borrower_id, status);

CREATE INDEX IF NOT EXISTS idx_kyc_documents_status
  ON public.kyc_documents (status)
  WHERE locked = FALSE;

CREATE INDEX IF NOT EXISTS idx_audit_log_created_action
  ON public.audit_log (created_at DESC, action);
