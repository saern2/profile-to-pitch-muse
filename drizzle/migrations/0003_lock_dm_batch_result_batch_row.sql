CREATE OR REPLACE FUNCTION public.record_dm_batch_result(p_batch_id uuid, p_item_id uuid, p_token text, p_result jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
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
    WHERE b.id = p_batch_id
    FOR UPDATE;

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