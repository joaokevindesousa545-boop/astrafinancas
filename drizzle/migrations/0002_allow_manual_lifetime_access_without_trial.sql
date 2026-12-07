ALTER TABLE public.finance_access ALTER COLUMN trial_started_at DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.start_finance_trial()
RETURNS timestamp with time zone
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE started timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
  INSERT INTO public.finance_access(user_id)
  VALUES (auth.uid())
  ON CONFLICT (user_id) DO UPDATE
    SET trial_started_at = COALESCE(public.finance_access.trial_started_at, EXCLUDED.trial_started_at)
  RETURNING trial_started_at INTO started;
  RETURN started;
END;
$$;