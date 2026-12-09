CREATE TABLE public.dm_user_settings (
  user_id uuid PRIMARY KEY,
  sender_name text NOT NULL,
  sender_company text NOT NULL,
  offer_summary text NOT NULL,
  target_audience text,
  pain_points text,
  desired_cta text,
  tone text,
  max_chars integer NOT NULL DEFAULT 280,
  model text NOT NULL DEFAULT 'openrouter/free',
  openrouter_key_ciphertext text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.dm_user_settings TO service_role;
ALTER TABLE public.dm_user_settings ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.dm_user_settings IS 'User business settings and encrypted provider key. Access only through authenticated server functions.';