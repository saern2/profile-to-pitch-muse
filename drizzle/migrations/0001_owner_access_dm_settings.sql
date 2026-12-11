GRANT SELECT, INSERT, UPDATE ON public.dm_user_settings TO authenticated;

CREATE POLICY "Users can select their own DM settings"
ON public.dm_user_settings
FOR SELECT
TO authenticated
USING ((select auth.uid()) = user_id);

CREATE POLICY "Users can insert their own DM settings"
ON public.dm_user_settings
FOR INSERT
TO authenticated
WITH CHECK ((select auth.uid()) = user_id);

CREATE POLICY "Users can update their own DM settings"
ON public.dm_user_settings
FOR UPDATE
TO authenticated
USING ((select auth.uid()) = user_id)
WITH CHECK ((select auth.uid()) = user_id);

COMMENT ON TABLE public.dm_user_settings IS 'Each authenticated user can read and edit only their own business settings and encrypted OpenRouter key.';