ALTER TABLE public.finance_access ALTER COLUMN trial_started_at DROP DEFAULT;
CREATE OR REPLACE FUNCTION public.start_finance_trial()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  RAISE EXCEPTION 'O teste grátis não está mais disponível. Adquira o acesso vitalício por R$ 19,90.';
END;
$$;
COMMENT ON FUNCTION public.start_finance_trial() IS 'DEPRECATED: new trials retired; existing trial timestamps remain unchanged.';