-- Gangaya Finance Normalized PostgreSQL Schema + Row-Level Security (RLS)
-- Compatible with Supabase Postgres + Private Storage Bucket

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Villages
CREATE TABLE IF NOT EXISTS public.villages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  te TEXT NOT NULL DEFAULT '',
  collection_day TEXT NOT NULL CHECK (collection_day IN ('Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Borrowers (no raw Aadhaar; strong scrypt$ passwords stored server-side)
CREATE TABLE IF NOT EXISTS public.borrowers (
  id TEXT PRIMARY KEY,
  village_id TEXT REFERENCES public.villages(id) ON UPDATE CASCADE,
  name TEXT NOT NULL,
  te TEXT NOT NULL DEFAULT '',
  phone VARCHAR(10) NOT NULL UNIQUE CHECK (phone ~ '^\d{10}$'),
  email TEXT DEFAULT '',
  dob DATE CHECK (dob IS NULL OR dob <= CURRENT_DATE - INTERVAL '18 years'),
  occupation TEXT DEFAULT '',
  monthly_income_paise BIGINT NOT NULL DEFAULT 0 CHECK (monthly_income_paise >= 0),
  address TEXT DEFAULT '',
  aadhaar_last4 VARCHAR(4) CHECK (aadhaar_last4 IS NULL OR aadhaar_last4 ~ '^\d{4}$'),
  custom_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  pass_hash TEXT NOT NULL DEFAULT '',
  sec_ver INTEGER NOT NULL DEFAULT 1,
  device_lock BOOLEAN NOT NULL DEFAULT FALSE,
  trusted_devices JSONB NOT NULL DEFAULT '[]'::jsonb,
  activated BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  blocked BOOLEAN NOT NULL DEFAULT FALSE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  consent_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Loans & Installment Terms (strictly integer paise)
CREATE TABLE IF NOT EXISTS public.loans (
  id TEXT PRIMARY KEY,
  borrower_id TEXT NOT NULL REFERENCES public.borrowers(id) ON DELETE RESTRICT,
  principal_paise BIGINT NOT NULL CHECK (principal_paise > 0),
  repay_paise BIGINT NOT NULL CHECK (repay_paise >= principal_paise),
  installment_paise BIGINT NOT NULL CHECK (installment_paise > 0 AND installment_paise <= repay_paise),
  weeks INTEGER NOT NULL DEFAULT 20 CHECK (weeks BETWEEN 1 AND 104),
  disbursed_date DATE NOT NULL,
  disbursed_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed','cancelled')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Payments & Official Receipts (integer paise + unique 12-digit UTR)
CREATE TABLE IF NOT EXISTS public.payments (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL UNIQUE,
  borrower_id TEXT NOT NULL REFERENCES public.borrowers(id) ON DELETE RESTRICT,
  loan_id TEXT REFERENCES public.loans(id) ON DELETE RESTRICT,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  mode TEXT NOT NULL CHECK (mode IN ('cash','upi')),
  utr VARCHAR(12) CHECK (utr IS NULL OR utr = '' OR utr ~ '^\d{12}$'),
  payment_date DATE NOT NULL,
  recorded_by TEXT NOT NULL,
  balance_after_paise BIGINT NOT NULL CHECK (balance_after_paise >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_utr ON public.payments(utr) WHERE utr IS NOT NULL AND utr <> '';

-- 5. UPI Payment Proofs & Private KYC Storage References
CREATE TABLE IF NOT EXISTS public.payment_proofs (
  id TEXT PRIMARY KEY,
  borrower_id TEXT NOT NULL REFERENCES public.borrowers(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  utr VARCHAR(12) NOT NULL CHECK (utr ~ '^\d{12}$'),
  storage_path TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  reject_reason TEXT DEFAULT '',
  receipt_id TEXT DEFAULT '',
  agent_flag TEXT DEFAULT '',
  submitted_date DATE NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.kyc_documents (
  borrower_id TEXT PRIMARY KEY REFERENCES public.borrowers(id) ON DELETE CASCADE,
  address TEXT DEFAULT '',
  aadhaar_last4 VARCHAR(4) CHECK (aadhaar_last4 IS NULL OR aadhaar_last4 ~ '^\d{4}$'),
  aadhaar_storage_path TEXT DEFAULT '',
  xerox_storage_path TEXT DEFAULT '',
  dig_sign_storage_path TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','requested','submitted','verified')),
  locked BOOLEAN NOT NULL DEFAULT FALSE,
  redo BOOLEAN NOT NULL DEFAULT FALSE,
  redo_reason TEXT DEFAULT '',
  verified_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Immutable Append-Only Audit Log (triggers block UPDATE / DELETE)
CREATE TABLE IF NOT EXISTS public.audit_log (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  ip TEXT DEFAULT '',
  action TEXT NOT NULL,
  target_id TEXT DEFAULT '',
  before_state JSONB,
  after_state JSONB,
  details TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.prevent_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_no_update ON public.audit_log;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE OR DELETE ON public.audit_log
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_mutation();

-- 7. Distributed Rate Limits, DPDP Erasure Requests & Daily Backup Snapshots
CREATE TABLE IF NOT EXISTS public.rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0,
  reset_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.dpdp_requests (
  id TEXT PRIMARY KEY,
  borrower_id TEXT NOT NULL REFERENCES public.borrowers(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('erasure','correction','export')),
  reason TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.db_backups (
  id TEXT PRIMARY KEY,
  day_key DATE NOT NULL,
  sha256_checksum TEXT NOT NULL,
  payload JSONB NOT NULL,
  row_counts JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Row Level Security (Deny All Direct Public/Anon Table Access; Enforce Per-Borrower Isolation)
ALTER TABLE public.villages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.borrowers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_proofs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kyc_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dpdp_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.db_backups ENABLE ROW LEVEL SECURITY;

-- Public read only on non-PII active villages directory
DROP POLICY IF EXISTS villages_public_read ON public.villages;
CREATE POLICY villages_public_read ON public.villages FOR SELECT TO anon, authenticated USING (true);

-- Authenticated borrower isolation (when using Supabase JWT sub = borrower id; service_role bypasses RLS server-side)
DROP POLICY IF EXISTS borrower_self_read ON public.borrowers;
CREATE POLICY borrower_self_read ON public.borrowers FOR SELECT TO authenticated USING (id = auth.uid()::text);

DROP POLICY IF EXISTS loans_self_read ON public.loans;
CREATE POLICY loans_self_read ON public.loans FOR SELECT TO authenticated USING (borrower_id = auth.uid()::text);

DROP POLICY IF EXISTS payments_self_read ON public.payments;
CREATE POLICY payments_self_read ON public.payments FOR SELECT TO authenticated USING (borrower_id = auth.uid()::text);

DROP POLICY IF EXISTS proofs_self_read ON public.payment_proofs;
CREATE POLICY proofs_self_read ON public.payment_proofs FOR SELECT TO authenticated USING (borrower_id = auth.uid()::text);

-- Private Storage Bucket for UPI Proofs & KYC Images (NO public URLs; signed URLs only via service_role)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('proofs-private', 'proofs-private', false, 2097152, ARRAY['image/png','image/jpeg','image/webp'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 2097152;
