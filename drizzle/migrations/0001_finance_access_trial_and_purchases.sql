CREATE TABLE public.finance_access (user_id uuid PRIMARY KEY, trial_started_at timestamptz NOT NULL DEFAULT now(), legacy_access boolean NOT NULL DEFAULT false);
GRANT SELECT ON public.finance_access TO authenticated;
GRANT ALL ON public.finance_access TO service_role;
ALTER TABLE public.finance_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own finance access" ON public.finance_access FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
INSERT INTO public.finance_access(user_id,legacy_access) SELECT id,true FROM public.profiles ON CONFLICT DO NOTHING;
CREATE TABLE public.finance_purchases (session_id text PRIMARY KEY, user_id uuid NOT NULL, environment text NOT NULL CHECK (environment IN ('sandbox','live')), paid boolean NOT NULL DEFAULT false);
GRANT SELECT ON public.finance_purchases TO authenticated;
GRANT ALL ON public.finance_purchases TO service_role;
ALTER TABLE public.finance_purchases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own finance purchases" ON public.finance_purchases FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE INDEX finance_purchases_user_environment_idx ON public.finance_purchases(user_id, environment);
CREATE FUNCTION public.start_finance_trial() RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE started timestamptz;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized'; END IF;
 INSERT INTO public.finance_access(user_id) VALUES(auth.uid()) ON CONFLICT DO NOTHING;
 SELECT trial_started_at INTO started FROM public.finance_access WHERE user_id = auth.uid();
 RETURN started;
END $$;
REVOKE ALL ON FUNCTION public.start_finance_trial() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_finance_trial() TO authenticated;
CREATE FUNCTION public.has_finance_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
 SELECT public.has_role(auth.uid(),'admin') OR EXISTS(SELECT 1 FROM public.finance_access WHERE user_id=auth.uid() AND (legacy_access OR trial_started_at + interval '3 days' > now())) OR EXISTS(SELECT 1 FROM public.finance_purchases WHERE user_id=auth.uid() AND environment='live' AND paid);
$$;
REVOKE ALL ON FUNCTION public.has_finance_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_finance_access() TO authenticated,service_role;
ALTER POLICY "read own or admin contas" ON public.docs USING ((owner = (select auth.uid()) AND (select public.has_finance_access())) OR ((parent='contas') AND (select public.has_role((select auth.uid()),'admin'))));
ALTER POLICY "insert own" ON public.docs WITH CHECK ((owner = (select auth.uid())) AND ((path ~~ (('data/users/' || (select auth.uid())::text) || '/%')) OR (path = ('contas/' || (select auth.uid())::text))) AND (select public.has_finance_access()));
ALTER POLICY "update own" ON public.docs USING (owner=(select auth.uid()) AND (select public.has_finance_access())) WITH CHECK (owner=(select auth.uid()) AND (select public.has_finance_access()));
ALTER POLICY "delete own" ON public.docs USING (owner=(select auth.uid()) AND (select public.has_finance_access()));