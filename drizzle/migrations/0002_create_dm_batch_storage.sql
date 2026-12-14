CREATE TABLE public.dm_user_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  label text NOT NULL DEFAULT '',
  key_ciphertext text NOT NULL,
  key_hint text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  last_outcome text,
  last_checked_at timestamptz,
  cooldown_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dm_user_api_keys_user_position_idx
  ON public.dm_user_api_keys (user_id, position);

ALTER TABLE public.dm_user_api_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dm_user_api_keys FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.dm_user_api_keys TO authenticated;

CREATE POLICY dm_user_api_keys_select_own
  ON public.dm_user_api_keys
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY dm_user_api_keys_insert_own
  ON public.dm_user_api_keys
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY dm_user_api_keys_update_own
  ON public.dm_user_api_keys
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY dm_user_api_keys_delete_own
  ON public.dm_user_api_keys
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE TABLE public.dm_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'done')),
  total integer NOT NULL,
  callback_token_hash text NOT NULL,
  dispatch_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.dm_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dm_batches FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dm_batches TO authenticated;

CREATE POLICY dm_batches_select_own
  ON public.dm_batches
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY dm_batches_insert_own
  ON public.dm_batches
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY dm_batches_update_own
  ON public.dm_batches
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE TABLE public.dm_batch_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES public.dm_batches (id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid(),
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

CREATE INDEX dm_batch_items_batch_position_idx
  ON public.dm_batch_items (batch_id, position);

ALTER TABLE public.dm_batch_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.dm_batch_items FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.dm_batch_items TO authenticated;

CREATE POLICY dm_batch_items_select_own
  ON public.dm_batch_items
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY dm_batch_items_insert_own
  ON public.dm_batch_items
  FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY dm_batch_items_update_own
  ON public.dm_batch_items
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

CREATE FUNCTION public.record_dm_batch_result(
  p_batch_id uuid,
  p_item_id uuid,
  p_token text,
  p_result jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_user_id uuid;
  v_token_hash text;
  v_report jsonb;
  v_key_id_text text;
  v_key_id uuid;
  v_outcome text;
BEGIN
  SELECT b.user_id, b.callback_token_hash
    INTO v_user_id, v_token_hash
    FROM public.dm_batches AS b
    WHERE b.id = p_batch_id;

  IF NOT FOUND
     OR p_token IS NULL
     OR p_token = ''
     OR encode(sha256(convert_to(p_token, 'UTF8')), 'hex') IS DISTINCT FROM v_token_hash THEN
    RAISE EXCEPTION 'Invalid callback token or batch';
  END IF;

  UPDATE public.dm_batch_items AS i
    SET status = CASE
          WHEN p_result->>'status' IN ('done', 'failed') THEN p_result->>'status'
          ELSE 'failed'
        END,
        result = p_result,
        error = p_result->>'error',
        message = p_result->>'message',
        updated_at = now()
    WHERE i.id = p_item_id
      AND i.batch_id = p_batch_id;

  FOR v_report IN
    SELECT entry.value
      FROM jsonb_array_elements(
        CASE
          WHEN jsonb_typeof(p_result->'keyReports') = 'array' THEN p_result->'keyReports'
          ELSE '[]'::jsonb
        END
      ) AS entry(value)
  LOOP
    IF jsonb_typeof(v_report) IS DISTINCT FROM 'object' THEN
      CONTINUE;
    END IF;

    v_key_id_text := v_report->>'id';
    IF v_key_id_text IS NULL
       OR v_key_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      CONTINUE;
    END IF;

    v_key_id := v_key_id_text::uuid;
    v_outcome := v_report->>'outcome';

    UPDATE public.dm_user_api_keys AS k
      SET last_outcome = v_outcome,
          last_checked_at = now(),
          cooldown_until = CASE v_outcome
            WHEN 'invalid' THEN now() + interval '24 hours'
            WHEN 'no_credit' THEN now() + interval '6 hours'
            WHEN 'rate_limited' THEN now() + interval '10 minutes'
            WHEN 'ok' THEN NULL
            ELSE NULL
          END
      WHERE k.id = v_key_id
        AND k.user_id = v_user_id;
  END LOOP;

  UPDATE public.dm_batches AS b
    SET updated_at = now(),
        status = CASE
          WHEN EXISTS (
            SELECT 1
              FROM public.dm_batch_items AS i
              WHERE i.batch_id = p_batch_id
                AND i.status = 'queued'
          ) THEN 'running'
          ELSE 'done'
        END
    WHERE b.id = p_batch_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_dm_batch_result(uuid, uuid, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_dm_batch_result(uuid, uuid, text, jsonb) TO anon, authenticated;