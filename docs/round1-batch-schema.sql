-- Fieldnote round 1: bulk LinkedIn links + backup OpenRouter keys.
-- Apply once, through Lovable (or its SQL editor). Safe to re-run. Does not touch dm_user_settings.

CREATE TABLE IF NOT EXISTS public.dm_user_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '',
  key_ciphertext text NOT NULL,
  key_hint text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  last_outcome text,
  last_checked_at timestamptz,
  cooldown_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dm_user_api_keys_user_position_idx
  ON public.dm_user_api_keys (user_id, position);

CREATE TABLE IF NOT EXISTS public.dm_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done')),
  total integer NOT NULL,
  callback_token_hash text NOT NULL,
  dispatch_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dm_batch_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.dm_batches (id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
  position integer NOT NULL,
  linkedin_url text NOT NULL,
  context text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done', 'failed')),
  result jsonb,
  error text,
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dm_batch_items_batch_position_idx
  ON public.dm_batch_items (batch_id, position);

ALTER TABLE public.dm_user_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dm_batch_items ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.dm_user_api_keys, public.dm_batches, public.dm_batch_items FROM anon, PUBLIC;
GRANT ALL ON public.dm_user_api_keys, public.dm_batches, public.dm_batch_items TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.dm_user_api_keys TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.dm_batches TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.dm_batch_items TO authenticated;

DROP POLICY IF EXISTS "Users can select their own API keys" ON public.dm_user_api_keys;
DROP POLICY IF EXISTS "Users can insert their own API keys" ON public.dm_user_api_keys;
DROP POLICY IF EXISTS "Users can update their own API keys" ON public.dm_user_api_keys;
DROP POLICY IF EXISTS "Users can delete their own API keys" ON public.dm_user_api_keys;
CREATE POLICY "Users can select their own API keys" ON public.dm_user_api_keys
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
CREATE POLICY "Users can insert their own API keys" ON public.dm_user_api_keys
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "Users can update their own API keys" ON public.dm_user_api_keys
  FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "Users can delete their own API keys" ON public.dm_user_api_keys
  FOR DELETE TO authenticated USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can select their own batches" ON public.dm_batches;
DROP POLICY IF EXISTS "Users can insert their own batches" ON public.dm_batches;
DROP POLICY IF EXISTS "Users can update their own batches" ON public.dm_batches;
CREATE POLICY "Users can select their own batches" ON public.dm_batches
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
CREATE POLICY "Users can insert their own batches" ON public.dm_batches
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "Users can update their own batches" ON public.dm_batches
  FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "Users can select their own batch items" ON public.dm_batch_items;
DROP POLICY IF EXISTS "Users can insert their own batch items" ON public.dm_batch_items;
DROP POLICY IF EXISTS "Users can update their own batch items" ON public.dm_batch_items;
CREATE POLICY "Users can select their own batch items" ON public.dm_batch_items
  FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);
CREATE POLICY "Users can insert their own batch items" ON public.dm_batch_items
  FOR INSERT TO authenticated WITH CHECK ((select auth.uid()) = user_id);
CREATE POLICY "Users can update their own batch items" ON public.dm_batch_items
  FOR UPDATE TO authenticated USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- Called by n8n once per row. The per-batch token is the only authorization.
CREATE OR REPLACE FUNCTION public.record_dm_batch_result(
  p_batch_id uuid,
  p_item_id uuid,
  p_token text,
  p_result jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch public.dm_batches%ROWTYPE;
  v_status text;
  v_report jsonb;
  v_outcome text;
BEGIN
  SELECT * INTO v_batch FROM public.dm_batches WHERE id = p_batch_id FOR UPDATE;
  IF NOT FOUND
     OR p_token IS NULL
     OR encode(sha256(convert_to(p_token, 'UTF8')), 'hex') <> v_batch.callback_token_hash THEN
    RAISE EXCEPTION 'invalid batch or token' USING ERRCODE = '42501';
  END IF;

  v_status := p_result->>'status';
  IF v_status IS NULL OR v_status NOT IN ('done', 'failed') THEN
    v_status := 'failed';
  END IF;

  UPDATE public.dm_batch_items
     SET status = v_status,
         result = p_result,
         error = p_result->>'error',
         message = p_result->>'message',
         updated_at = now()
   WHERE id = p_item_id AND batch_id = p_batch_id;

  IF jsonb_typeof(p_result->'keyReports') = 'array' THEN
    FOR v_report IN SELECT * FROM jsonb_array_elements(p_result->'keyReports') LOOP
      CONTINUE WHEN jsonb_typeof(v_report) <> 'object';
      CONTINUE WHEN coalesce(v_report->>'id', '') !~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
      v_outcome := v_report->>'outcome';
      UPDATE public.dm_user_api_keys
         SET last_outcome = v_outcome,
             last_checked_at = now(),
             cooldown_until = CASE v_outcome
               WHEN 'invalid' THEN now() + interval '24 hours'
               WHEN 'no_credit' THEN now() + interval '6 hours'
               WHEN 'rate_limited' THEN now() + interval '10 minutes'
               WHEN 'ok' THEN NULL
               ELSE cooldown_until
             END
       WHERE id = (v_report->>'id')::uuid AND user_id = v_batch.user_id;
    END LOOP;
  END IF;

  UPDATE public.dm_batches
     SET updated_at = now(),
         status = CASE WHEN EXISTS (
           SELECT 1 FROM public.dm_batch_items WHERE batch_id = p_batch_id AND status = 'queued'
         ) THEN 'running' ELSE 'done' END
   WHERE id = p_batch_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_dm_batch_result(uuid, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_dm_batch_result(uuid, uuid, text, jsonb) TO anon, authenticated, service_role;
