-- Track A household extension state. Only the RPCs below may access this table.
CREATE TABLE public.household_v5_extensions (
  household_id text PRIMARY KEY REFERENCES public.households(id) ON DELETE CASCADE,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0 AND revision < 9223372036854775806),
  reset_epoch bigint NOT NULL DEFAULT 0 CHECK (reset_epoch >= 0 AND reset_epoch < 9223372036854775806),
  cadence_generation bigint NOT NULL DEFAULT 0 CHECK (cadence_generation >= 0 AND cadence_generation < 9223372036854775806),
  last_request_id text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by_user_id text
);
ALTER TABLE public.household_v5_extensions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.household_v5_extensions FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_v5_valid_date(p_value text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_value IS NULL OR p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR pg_catalog.substring(p_value, 1, 4) = '0000' THEN RETURN false; END IF;
  RETURN pg_catalog.to_char(p_value::date, 'YYYY-MM-DD') = p_value;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_valid_date(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_v5_safe_integer(p_value jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE n numeric;
BEGIN
  IF pg_catalog.jsonb_typeof(p_value) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  n := (p_value #>> '{}')::numeric;
  RETURN n >= 0 AND n <= 9007199254740991 AND n = pg_catalog.trunc(n);
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_safe_integer(jsonb) FROM PUBLIC, anon, authenticated;

-- ECMAScript String.trim whitespace, used by the client nonempty predicate.
CREATE FUNCTION public.debtfree_v5_nonempty(p_value text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT p_value IS NOT NULL AND pg_catalog.translate(p_value,
    pg_catalog.chr(9)||pg_catalog.chr(10)||pg_catalog.chr(11)||pg_catalog.chr(12)||pg_catalog.chr(13)||pg_catalog.chr(32)||
    pg_catalog.chr(160)||pg_catalog.chr(5760)||pg_catalog.chr(8192)||pg_catalog.chr(8193)||pg_catalog.chr(8194)||pg_catalog.chr(8195)||
    pg_catalog.chr(8196)||pg_catalog.chr(8197)||pg_catalog.chr(8198)||pg_catalog.chr(8199)||pg_catalog.chr(8200)||pg_catalog.chr(8201)||
    pg_catalog.chr(8202)||pg_catalog.chr(8232)||pg_catalog.chr(8233)||pg_catalog.chr(8239)||pg_catalog.chr(8287)||pg_catalog.chr(12288)||pg_catalog.chr(65279), '') <> ''
$$;
REVOKE ALL ON FUNCTION public.debtfree_v5_nonempty(text) FROM PUBLIC, anon, authenticated;

-- Date.parse accepts ISO dates such as February 29 in a non-leap year and
-- normalizes the day. PostgreSQL's direct timestamptz cast rejects them.
CREATE FUNCTION public.debtfree_v5_valid_timestamp(p_value text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE m integer; d integer; parts text[]; h integer; minute integer; second integer;
BEGIN
  parts := pg_catalog.regexp_match(p_value, '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([0-9]{2}):([0-9]{2})(:([0-9]{2})(\.([0-9]+))?)?([Zz]|[+-]([0-9]{2}):?([0-9]{2}))?$');
  IF parts IS NULL THEN RETURN false; END IF;
  m := pg_catalog.substring(p_value,6,2)::integer;
  d := pg_catalog.substring(p_value,9,2)::integer;
  IF m < 1 OR m > 12 OR d < 1 OR d > 31 THEN RETURN false; END IF;
  h := parts[1]::integer; minute := parts[2]::integer; second := COALESCE(parts[4]::integer,0);
  IF h > 24 OR minute > 59 OR second > 59 OR
     (h = 24 AND (minute <> 0 OR second <> 0 OR COALESCE(parts[6], '') ~ '[1-9]')) OR
     (parts[8] IS NOT NULL AND (parts[8]::integer > 23 OR parts[9]::integer > 59)) THEN RETURN false; END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_valid_timestamp(text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_validate_v5_extensions_json(p_data jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE k text; v jsonb; f jsonb; x jsonb; d1 numeric; d2 numeric;
BEGIN
  IF pg_catalog.jsonb_typeof(p_data) IS DISTINCT FROM 'object' OR EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_object_keys(p_data) AS t(key)
    WHERE key <> ALL (ARRAY['primaryPaydayDate','primarySemiMonthlyDays','syncedPrimaryPayFrequency','promoShieldTermsByDebtId','monthlyFollowThroughByMonth'])
  ) THEN RETURN false; END IF;
  IF p_data ? 'primaryPaydayDate' AND p_data->'primaryPaydayDate' <> 'null'::jsonb AND
     (pg_catalog.jsonb_typeof(p_data->'primaryPaydayDate') <> 'string' OR NOT public.debtfree_v5_valid_date(p_data->>'primaryPaydayDate')) THEN RETURN false; END IF;
  IF p_data ? 'primarySemiMonthlyDays' AND p_data->'primarySemiMonthlyDays' <> 'null'::jsonb THEN
    v := p_data->'primarySemiMonthlyDays';
    IF pg_catalog.jsonb_typeof(v) <> 'array' OR pg_catalog.jsonb_array_length(v) <> 2 OR
       NOT public.debtfree_v5_safe_integer(v->0) OR NOT public.debtfree_v5_safe_integer(v->1) THEN RETURN false; END IF;
    d1 := (v->>0)::numeric; d2 := (v->>1)::numeric;
    IF d1 < 1 OR d2 > 31 OR d1 >= d2 THEN RETURN false; END IF;
  END IF;
  IF p_data ? 'syncedPrimaryPayFrequency' AND p_data->'syncedPrimaryPayFrequency' <> 'null'::jsonb AND
     (pg_catalog.jsonb_typeof(p_data->'syncedPrimaryPayFrequency') <> 'string' OR p_data->>'syncedPrimaryPayFrequency' NOT IN ('weekly','biweekly','twice_monthly','monthly')) THEN RETURN false; END IF;
  IF p_data ? 'promoShieldTermsByDebtId' THEN
    x := p_data->'promoShieldTermsByDebtId';
    IF pg_catalog.jsonb_typeof(x) <> 'object' OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(x)) > 100 THEN RETURN false; END IF;
    FOR k,v IN SELECT * FROM pg_catalog.jsonb_each(x) LOOP
      IF NOT public.debtfree_v5_nonempty(k) OR pg_catalog.jsonb_typeof(v) IS DISTINCT FROM 'object' OR
         (SELECT count(*) FROM pg_catalog.jsonb_object_keys(v)) <> 5 OR NOT v ?& ARRAY['offerType','offerFingerprint','promoBalanceMinorUnits','accruedDeferredInterestMinorUnits','statementAsOfDate'] OR
         pg_catalog.jsonb_typeof(v->'offerType') <> 'string' OR v->>'offerType' NOT IN ('intro_apr','deferred_interest') THEN RETURN false; END IF;
      f := v->'offerFingerprint';
      IF pg_catalog.jsonb_typeof(f) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(f)) <> 3 OR NOT f ?& ARRAY['promoAprThousandths','postPromoAprThousandths','promoEndDate'] OR
         NOT public.debtfree_v5_safe_integer(f->'promoAprThousandths') OR NOT public.debtfree_v5_safe_integer(f->'postPromoAprThousandths') OR pg_catalog.jsonb_typeof(f->'promoEndDate') <> 'string' OR NOT public.debtfree_v5_valid_date(f->>'promoEndDate') OR
         (v->'promoBalanceMinorUnits' <> 'null'::jsonb AND NOT public.debtfree_v5_safe_integer(v->'promoBalanceMinorUnits')) OR
         (v->'accruedDeferredInterestMinorUnits' <> 'null'::jsonb AND NOT public.debtfree_v5_safe_integer(v->'accruedDeferredInterestMinorUnits')) OR
         (v->'statementAsOfDate' <> 'null'::jsonb AND (pg_catalog.jsonb_typeof(v->'statementAsOfDate') <> 'string' OR NOT public.debtfree_v5_valid_date(v->>'statementAsOfDate'))) THEN RETURN false; END IF;
    END LOOP;
  END IF;
  IF p_data ? 'monthlyFollowThroughByMonth' THEN
    x := p_data->'monthlyFollowThroughByMonth';
    IF pg_catalog.jsonb_typeof(x) <> 'object' OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(x)) > 24 THEN RETURN false; END IF;
    FOR k,v IN SELECT * FROM pg_catalog.jsonb_each(x) LOOP
      IF k !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR pg_catalog.substring(k,1,4) = '0000' OR pg_catalog.jsonb_typeof(v) IS DISTINCT FROM 'object' OR
         (SELECT count(*) FROM pg_catalog.jsonb_object_keys(v)) <> 6 OR NOT v ?& ARRAY['goalKind','targetMinorUnits','savingsGoalId','savingsGoalNameSnapshot','agreedAt','agreedByUserId'] OR
         pg_catalog.jsonb_typeof(v->'goalKind') <> 'string' OR v->>'goalKind' NOT IN ('debt_extra','savings_goal') OR NOT public.debtfree_v5_safe_integer(v->'targetMinorUnits') OR
         (v->'savingsGoalId' <> 'null'::jsonb AND (pg_catalog.jsonb_typeof(v->'savingsGoalId') <> 'string' OR NOT public.debtfree_v5_nonempty(v->>'savingsGoalId'))) OR
         (v->'savingsGoalNameSnapshot' <> 'null'::jsonb AND (pg_catalog.jsonb_typeof(v->'savingsGoalNameSnapshot') <> 'string' OR NOT public.debtfree_v5_nonempty(v->>'savingsGoalNameSnapshot'))) OR
         pg_catalog.jsonb_typeof(v->'agreedAt') <> 'string' OR NOT public.debtfree_v5_valid_timestamp(v->>'agreedAt') OR
         pg_catalog.jsonb_typeof(v->'agreedByUserId') <> 'string' OR NOT public.debtfree_v5_nonempty(v->>'agreedByUserId') THEN RETURN false; END IF;
    END LOOP;
  END IF;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_validate_v5_extensions_json(jsonb) FROM PUBLIC, anon, authenticated;

-- The existing authorization helper raises on version mismatch. Lock and check
-- membership first, then use that helper only when the expected version matches.
CREATE FUNCTION public.debtfree_v5_authorize(p_household_id text, p_expected bigint, p_roles text[])
RETURNS TABLE(actor uuid, membership_version bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_actor uuid := (SELECT auth.uid()); v_role text; v_state text; v_version bigint;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000'; END IF;
  IF p_household_id IS NULL OR p_household_id = '' OR p_household_id <> pg_catalog.btrim(p_household_id) OR pg_catalog.length(p_household_id) > 120 OR (p_expected IS NOT NULL AND p_expected < 1) THEN
    RAISE EXCEPTION 'Invalid household authorization parameters' USING ERRCODE = '22023';
  END IF;
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'share', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'share');
  SELECT h.lifecycle_state, h.membership_version INTO v_state, v_version FROM public.households h WHERE h.id = p_household_id;
  IF v_state IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  SELECT hm.role INTO v_role FROM public.household_members hm WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active' FOR SHARE;
  IF NOT FOUND OR NOT (v_role = ANY(p_roles)) THEN RAISE EXCEPTION 'Household finance access denied' USING ERRCODE = '42501'; END IF;
  IF p_expected IS NULL OR p_expected = v_version THEN
    PERFORM public.debtfree_internal_finance_authorize(p_household_id, v_version, p_roles);
  END IF;
  RETURN QUERY SELECT v_actor, v_version;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_authorize(text,bigint,text[]) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_v5_snapshot(p_status text, p_household_id text, p_membership_version bigint)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object('status',p_status,'householdId',p_household_id,'membershipVersion',p_membership_version::text,
    'revision',COALESCE(e.revision,0)::text,'resetEpoch',COALESCE(e.reset_epoch,0)::text,
    'cadenceGeneration',COALESCE(e.cadence_generation,0)::text,'lastRequestId',e.last_request_id,'data',COALESCE(e.data,'{}'::jsonb))
  FROM (SELECT 1) seed LEFT JOIN public.household_v5_extensions e ON e.household_id = p_household_id
$$;
REVOKE ALL ON FUNCTION public.debtfree_v5_snapshot(text,text,bigint) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_read_household_v5_extensions(p_household_id text, p_expected_membership_version bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record;
BEGIN
  SELECT * INTO a FROM public.debtfree_v5_authorize(p_household_id,p_expected_membership_version,ARRAY['owner','admin','viewer']);
  IF p_expected_membership_version IS NOT NULL AND a.membership_version <> p_expected_membership_version THEN
    RETURN pg_catalog.jsonb_build_object('status','membership_version_conflict','householdId',p_household_id,'membershipVersion',a.membership_version::text);
  END IF;
  RETURN public.debtfree_v5_snapshot('ok',p_household_id,a.membership_version);
END $$;
REVOKE ALL ON FUNCTION public.debtfree_read_household_v5_extensions(text,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debtfree_read_household_v5_extensions(text,bigint) TO authenticated;

CREATE FUNCTION public.debtfree_v5_check_counters(p_revision bigint, p_reset bigint, p_cadence bigint, p_advance_reset boolean DEFAULT false, p_advance_cadence boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF p_revision >= 9223372036854775805 OR (p_advance_reset AND p_reset >= 9223372036854775805) OR (p_advance_cadence AND p_cadence >= 9223372036854775805) THEN
    RAISE EXCEPTION 'Household V5 counter exhausted' USING ERRCODE = '22023';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_check_counters(bigint,bigint,bigint,boolean,boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_v5_valid_anchor(p_frequency text, p_date text, p_days jsonb, p_allow_clear boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE v jsonb;
BEGIN
  IF p_allow_clear AND p_date IS NULL AND p_days IS NULL THEN RETURN true; END IF;
  IF p_frequency = 'twice_monthly' AND p_date IS NULL AND p_days IS NOT NULL THEN
    v := pg_catalog.jsonb_build_object('primarySemiMonthlyDays',p_days);
    RETURN p_days <> 'null'::jsonb AND public.debtfree_validate_v5_extensions_json(v);
  END IF;
  RETURN p_frequency IN ('weekly','biweekly','monthly') AND p_days IS NULL AND public.debtfree_v5_valid_date(p_date);
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_valid_anchor(text,text,jsonb,boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_adopt_legacy_primary_payday(p_household_id text, p_expected_membership_version bigint, p_client_request_id text, p_payday_date text DEFAULT NULL, p_semi_monthly_days jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; e public.household_v5_extensions%ROWTYPE; v_freq text; v_data jsonb;
BEGIN
  IF p_expected_membership_version IS NULL OR p_client_request_id IS NULL OR pg_catalog.btrim(p_client_request_id) = '' THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM public.debtfree_v5_authorize(p_household_id,p_expected_membership_version,ARRAY['owner','admin']);
  IF a.membership_version <> p_expected_membership_version THEN RETURN pg_catalog.jsonb_build_object('status','membership_version_conflict','householdId',p_household_id,'membershipVersion',a.membership_version::text); END IF;
  SELECT settings->>'primaryPayFrequency' INTO v_freq FROM public.household_settings WHERE household_id=p_household_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household settings unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=p_household_id FOR UPDATE;
  IF FOUND AND (e.revision > 0 OR e.reset_epoch > 0 OR e.cadence_generation > 0 OR e.data ? 'primaryPaydayDate' OR e.data ? 'primarySemiMonthlyDays') THEN
    RETURN public.debtfree_v5_snapshot('already_initialized',p_household_id,a.membership_version);
  END IF;
  IF NOT COALESCE(public.debtfree_v5_valid_anchor(v_freq,p_payday_date,p_semi_monthly_days,false),false) THEN RAISE EXCEPTION 'Invalid payday anchor' USING ERRCODE = '22023'; END IF;
  v_data := COALESCE(e.data,'{}'::jsonb) || pg_catalog.jsonb_build_object('primaryPaydayDate',p_payday_date,'primarySemiMonthlyDays',p_semi_monthly_days,'syncedPrimaryPayFrequency',v_freq);
  INSERT INTO public.household_v5_extensions(household_id,revision,last_request_id,data,updated_by_user_id) VALUES(p_household_id,1,p_client_request_id,v_data,a.actor::text)
  ON CONFLICT (household_id) DO UPDATE SET revision=1,last_request_id=EXCLUDED.last_request_id,data=EXCLUDED.data,updated_at=pg_catalog.now(),updated_by_user_id=EXCLUDED.updated_by_user_id;
  RETURN public.debtfree_v5_snapshot('saved',p_household_id,a.membership_version);
END $$;
REVOKE ALL ON FUNCTION public.debtfree_adopt_legacy_primary_payday(text,bigint,text,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debtfree_adopt_legacy_primary_payday(text,bigint,text,text,jsonb) TO authenticated;

CREATE FUNCTION public.debtfree_save_primary_income_with_payday(p_household_id text, p_expected_settings_revision bigint, p_expected_v5_revision bigint, p_expected_membership_version bigint, p_client_request_id text, p_settings jsonb, p_payday_date text DEFAULT NULL, p_semi_monthly_days jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; e public.household_v5_extensions%ROWTYPE; v_old_freq text; v_new_freq text; v_result jsonb; v_skip text;
BEGIN
  IF p_expected_membership_version IS NULL THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM public.debtfree_v5_authorize(p_household_id,p_expected_membership_version,ARRAY['owner','admin']);
  IF a.membership_version <> p_expected_membership_version THEN RETURN pg_catalog.jsonb_build_object('status','membership_version_conflict','householdId',p_household_id,'membershipVersion',a.membership_version::text); END IF;
  IF p_expected_v5_revision IS NULL OR p_expected_v5_revision < 0 OR p_client_request_id IS NULL OR pg_catalog.btrim(p_client_request_id) = '' THEN RAISE EXCEPTION 'Invalid request' USING ERRCODE = '22023'; END IF;
  SELECT settings->>'primaryPayFrequency' INTO v_old_freq FROM public.household_settings WHERE household_id=p_household_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household settings unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=p_household_id FOR UPDATE;
  IF COALESCE(e.revision,0) <> p_expected_v5_revision THEN RAISE EXCEPTION 'Household V5 extensions revision conflict.' USING ERRCODE = 'P0001'; END IF;
  v_skip := pg_catalog.current_setting('bitless.skip_v5_cadence_trigger',true);
  PERFORM pg_catalog.set_config('bitless.skip_v5_cadence_trigger','1',true);
  v_result := public.debtfree_save_household_settings(p_household_id,p_expected_settings_revision,p_expected_membership_version,p_settings);
  PERFORM pg_catalog.set_config('bitless.skip_v5_cadence_trigger',COALESCE(v_skip,''),true);
  IF COALESCE(v_result->>'status','') <> 'saved' THEN RETURN pg_catalog.jsonb_build_object('status',COALESCE(v_result->>'status','rejected'),'settingsResult',v_result); END IF;
  v_new_freq := v_result->'settings'->>'primaryPayFrequency';
  IF NOT COALESCE(public.debtfree_v5_valid_anchor(v_new_freq,p_payday_date,p_semi_monthly_days,true),false) THEN RAISE EXCEPTION 'Invalid payday anchor' USING ERRCODE = '22023'; END IF;
  SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=p_household_id FOR UPDATE;
  PERFORM public.debtfree_v5_check_counters(COALESCE(e.revision,0),COALESCE(e.reset_epoch,0),COALESCE(e.cadence_generation,0),false,v_old_freq IS DISTINCT FROM v_new_freq);
  INSERT INTO public.household_v5_extensions(household_id,revision,cadence_generation,last_request_id,data,updated_by_user_id)
  VALUES(p_household_id,1,CASE WHEN v_old_freq IS DISTINCT FROM v_new_freq THEN 1 ELSE 0 END,p_client_request_id,pg_catalog.jsonb_build_object('primaryPaydayDate',p_payday_date,'primarySemiMonthlyDays',p_semi_monthly_days,'syncedPrimaryPayFrequency',v_new_freq),a.actor::text)
  ON CONFLICT (household_id) DO UPDATE SET revision=household_v5_extensions.revision+1,cadence_generation=household_v5_extensions.cadence_generation+CASE WHEN v_old_freq IS DISTINCT FROM v_new_freq THEN 1 ELSE 0 END,last_request_id=EXCLUDED.last_request_id,data=household_v5_extensions.data || EXCLUDED.data,updated_at=pg_catalog.now(),updated_by_user_id=EXCLUDED.updated_by_user_id;
  RETURN pg_catalog.jsonb_build_object('status','saved','householdId',p_household_id,'membershipVersion',a.membership_version::text,'settingsResult',v_result,'v5Extensions',public.debtfree_v5_snapshot('ok',p_household_id,a.membership_version));
END $$;
REVOKE ALL ON FUNCTION public.debtfree_save_primary_income_with_payday(text,bigint,bigint,bigint,text,jsonb,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debtfree_save_primary_income_with_payday(text,bigint,bigint,bigint,text,jsonb,text,jsonb) TO authenticated;

CREATE FUNCTION public.debtfree_v5_promo_matches(p_entry jsonb, p_offer jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  RETURN pg_catalog.jsonb_typeof(p_offer) = 'object' AND pg_catalog.jsonb_typeof(p_offer->'promoApr') = 'number' AND pg_catalog.jsonb_typeof(p_offer->'postPromoApr') = 'number' AND
    pg_catalog.round((p_offer->>'promoApr')::numeric * 1000) = (p_entry->'offerFingerprint'->>'promoAprThousandths')::numeric AND
    pg_catalog.round((p_offer->>'postPromoApr')::numeric * 1000) = (p_entry->'offerFingerprint'->>'postPromoAprThousandths')::numeric AND
    p_offer->>'promoEndDate' = p_entry->'offerFingerprint'->>'promoEndDate';
EXCEPTION WHEN OTHERS THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_promo_matches(jsonb,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.debtfree_save_household_v5_extensions(p_household_id text, p_expected_revision bigint, p_expected_membership_version bigint, p_client_request_id text, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; e public.household_v5_extensions%ROWTYPE; v_settings jsonb; v_data jsonb; v_map jsonb; v jsonb; k text; v_goal text;
BEGIN
  IF p_expected_membership_version IS NULL OR p_expected_revision IS NULL OR p_expected_revision < 0 OR p_client_request_id IS NULL OR pg_catalog.btrim(p_client_request_id) = '' OR pg_catalog.jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_patch) t(key) WHERE key <> ALL(ARRAY['promoShieldTermsByDebtId','monthlyFollowThroughByMonth'])) THEN RAISE EXCEPTION 'Invalid V5 patch' USING ERRCODE = '22023'; END IF;
  SELECT * INTO a FROM public.debtfree_v5_authorize(p_household_id,p_expected_membership_version,ARRAY['owner','admin']);
  IF a.membership_version <> p_expected_membership_version THEN RETURN pg_catalog.jsonb_build_object('status','membership_version_conflict','householdId',p_household_id,'membershipVersion',a.membership_version::text); END IF;
  SELECT settings INTO v_settings FROM public.household_settings WHERE household_id=p_household_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Household settings unavailable' USING ERRCODE = 'P0002'; END IF;
  SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=p_household_id FOR UPDATE;
  IF COALESCE(e.revision,0) <> p_expected_revision THEN RAISE EXCEPTION 'Household V5 extensions revision conflict.' USING ERRCODE = 'P0001'; END IF;
  PERFORM public.debtfree_v5_check_counters(COALESCE(e.revision,0),COALESCE(e.reset_epoch,0),COALESCE(e.cadence_generation,0));
  v_data := COALESCE(e.data,'{}'::jsonb);
  IF p_patch ? 'promoShieldTermsByDebtId' THEN
    IF pg_catalog.jsonb_typeof(p_patch->'promoShieldTermsByDebtId') <> 'object' THEN RAISE EXCEPTION 'Invalid promo patch' USING ERRCODE = '22023'; END IF;
    v_map := COALESCE(v_data->'promoShieldTermsByDebtId','{}'::jsonb);
    FOR k,v IN SELECT * FROM pg_catalog.jsonb_each(p_patch->'promoShieldTermsByDebtId') LOOP
      IF NOT public.debtfree_v5_nonempty(k) THEN RAISE EXCEPTION 'Invalid debt id' USING ERRCODE = '22023'; END IF;
      IF v = 'null'::jsonb THEN v_map := v_map-k; CONTINUE; END IF;
      IF NOT public.debtfree_validate_v5_extensions_json(pg_catalog.jsonb_build_object('promoShieldTermsByDebtId',pg_catalog.jsonb_build_object(k,v))) OR
         NOT EXISTS (SELECT 1 FROM public.debts d WHERE d.id::text=k AND d.household_id=p_household_id AND d.balance>0 AND d.category='Credit card') OR
         COALESCE((v_settings->'archivedPaidOffDebtIds') ? k,false) OR
         NOT COALESCE(public.debtfree_v5_promo_matches(v,v_settings->'promoTermsByDebtId'->k),false) THEN RAISE EXCEPTION 'Invalid promo offer' USING ERRCODE = '22023'; END IF;
      v_map := v_map || pg_catalog.jsonb_build_object(k,v);
    END LOOP;
    v_data := pg_catalog.jsonb_set(v_data,ARRAY['promoShieldTermsByDebtId'],v_map,true);
  END IF;
  IF p_patch ? 'monthlyFollowThroughByMonth' THEN
    IF pg_catalog.jsonb_typeof(p_patch->'monthlyFollowThroughByMonth') <> 'object' THEN RAISE EXCEPTION 'Invalid follow-through patch' USING ERRCODE = '22023'; END IF;
    v_map := COALESCE(v_data->'monthlyFollowThroughByMonth','{}'::jsonb);
    FOR k,v IN SELECT * FROM pg_catalog.jsonb_each(p_patch->'monthlyFollowThroughByMonth') LOOP
      IF k !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR pg_catalog.substring(k,1,4) = '0000' THEN RAISE EXCEPTION 'Invalid month' USING ERRCODE = '22023'; END IF;
      IF v = 'null'::jsonb THEN v_map := v_map-k; CONTINUE; END IF;
      IF pg_catalog.jsonb_typeof(v) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(v)) <> 6 OR NOT v ?& ARRAY['goalKind','targetMinorUnits','savingsGoalId','savingsGoalNameSnapshot','agreedAt','agreedByUserId'] THEN RAISE EXCEPTION 'Invalid follow-through' USING ERRCODE = '22023'; END IF;
      v_goal := NULL;
      IF v->>'goalKind' = 'debt_extra' AND v->'savingsGoalId' <> 'null'::jsonb THEN RAISE EXCEPTION 'Invalid savings goal' USING ERRCODE = '22023'; END IF;
      IF v->>'goalKind' = 'savings_goal' AND v->'savingsGoalId' <> 'null'::jsonb THEN
        SELECT name INTO v_goal FROM public.savings_goals WHERE household_id=p_household_id AND id::text=v->>'savingsGoalId' AND active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid savings goal' USING ERRCODE = '22023'; END IF;
      END IF;
      v := v || pg_catalog.jsonb_build_object('savingsGoalNameSnapshot',v_goal,'agreedAt',pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'agreedByUserId',a.actor::text);
      IF NOT public.debtfree_validate_v5_extensions_json(pg_catalog.jsonb_build_object('monthlyFollowThroughByMonth',pg_catalog.jsonb_build_object(k,v))) THEN RAISE EXCEPTION 'Invalid follow-through' USING ERRCODE = '22023'; END IF;
      v_map := v_map || pg_catalog.jsonb_build_object(k,v);
    END LOOP;
    FOR k IN SELECT key FROM pg_catalog.jsonb_object_keys(v_map) t(key) ORDER BY key DESC OFFSET 24 LOOP v_map := v_map-k; END LOOP;
    v_data := pg_catalog.jsonb_set(v_data,ARRAY['monthlyFollowThroughByMonth'],v_map,true);
  END IF;
  IF NOT public.debtfree_validate_v5_extensions_json(v_data) THEN RAISE EXCEPTION 'Invalid V5 data' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.household_v5_extensions(household_id,revision,last_request_id,data,updated_by_user_id) VALUES(p_household_id,1,p_client_request_id,v_data,a.actor::text)
  ON CONFLICT (household_id) DO UPDATE SET revision=household_v5_extensions.revision+1,last_request_id=EXCLUDED.last_request_id,data=EXCLUDED.data,updated_at=pg_catalog.now(),updated_by_user_id=EXCLUDED.updated_by_user_id;
  RETURN public.debtfree_v5_snapshot('saved',p_household_id,a.membership_version);
END $$;
REVOKE ALL ON FUNCTION public.debtfree_save_household_v5_extensions(text,bigint,bigint,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.debtfree_save_household_v5_extensions(text,bigint,bigint,text,jsonb) TO authenticated;

CREATE FUNCTION public.debtfree_v5_settings_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.household_v5_extensions%ROWTYPE; v_data jsonb; v_map jsonb; k text; v jsonb; changed boolean := false; cadence boolean;
BEGIN
  IF COALESCE(pg_catalog.current_setting('bitless.skip_v5_triggers',true),'') = '1' THEN RETURN NEW; END IF;
  cadence := COALESCE(pg_catalog.current_setting('bitless.skip_v5_cadence_trigger',true),'') <> '1' AND OLD.settings->>'primaryPayFrequency' IS DISTINCT FROM NEW.settings->>'primaryPayFrequency';
  IF NOT cadence AND OLD.settings->'promoTermsByDebtId' IS NOT DISTINCT FROM NEW.settings->'promoTermsByDebtId' AND OLD.settings->'archivedPaidOffDebtIds' IS NOT DISTINCT FROM NEW.settings->'archivedPaidOffDebtIds' THEN RETURN NEW; END IF;
  SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=NEW.household_id FOR UPDATE;
  IF NOT FOUND AND NOT cadence THEN RETURN NEW; END IF;
  v_data := COALESCE(e.data,'{}'::jsonb);
  IF cadence THEN v_data := v_data || pg_catalog.jsonb_build_object('primaryPaydayDate',NULL,'primarySemiMonthlyDays',NULL,'syncedPrimaryPayFrequency',NEW.settings->>'primaryPayFrequency'); changed := true; END IF;
  IF pg_catalog.jsonb_typeof(v_data->'promoShieldTermsByDebtId') = 'object' THEN
    v_map := v_data->'promoShieldTermsByDebtId';
    FOR k,v IN SELECT * FROM pg_catalog.jsonb_each(v_map) LOOP
      IF COALESCE((NEW.settings->'archivedPaidOffDebtIds') ? k,false) OR NOT COALESCE(public.debtfree_v5_promo_matches(v,NEW.settings->'promoTermsByDebtId'->k),false) THEN v_map := v_map-k; changed := true; END IF;
    END LOOP;
    v_data := pg_catalog.jsonb_set(v_data,ARRAY['promoShieldTermsByDebtId'],v_map,true);
  END IF;
  IF changed THEN
    PERFORM public.debtfree_v5_check_counters(COALESCE(e.revision,0),COALESCE(e.reset_epoch,0),COALESCE(e.cadence_generation,0),false,cadence);
    INSERT INTO public.household_v5_extensions(household_id,revision,cadence_generation,data) VALUES(NEW.household_id,1,CASE WHEN cadence THEN 1 ELSE 0 END,v_data)
    ON CONFLICT (household_id) DO UPDATE SET revision=household_v5_extensions.revision+1,cadence_generation=household_v5_extensions.cadence_generation+CASE WHEN cadence THEN 1 ELSE 0 END,data=EXCLUDED.data,updated_at=pg_catalog.now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_settings_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER debtfree_v5_settings_after_update AFTER UPDATE ON public.household_settings FOR EACH ROW EXECUTE FUNCTION public.debtfree_v5_settings_trigger();

CREATE FUNCTION public.debtfree_v5_debt_trigger()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE e public.household_v5_extensions%ROWTYPE;
BEGIN
  IF COALESCE(pg_catalog.current_setting('bitless.skip_v5_triggers',true),'') = '1' THEN RETURN COALESCE(NEW,OLD); END IF;
  IF TG_OP = 'DELETE' OR NEW.balance <= 0 OR NEW.category IS DISTINCT FROM 'Credit card' THEN
    SELECT * INTO e FROM public.household_v5_extensions WHERE household_id=OLD.household_id FOR UPDATE;
    IF FOUND AND COALESCE((e.data->'promoShieldTermsByDebtId') ? OLD.id::text,false) THEN
      PERFORM public.debtfree_v5_check_counters(e.revision,e.reset_epoch,e.cadence_generation);
      UPDATE public.household_v5_extensions SET revision=revision+1,data=pg_catalog.jsonb_set(data,ARRAY['promoShieldTermsByDebtId'],(data->'promoShieldTermsByDebtId')-OLD.id::text),updated_at=pg_catalog.now() WHERE household_id=OLD.household_id;
    END IF;
  END IF;
  RETURN COALESCE(NEW,OLD);
END $$;
REVOKE ALL ON FUNCTION public.debtfree_v5_debt_trigger() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER debtfree_v5_debt_after_change AFTER UPDATE OR DELETE ON public.debts FOR EACH ROW EXECUTE FUNCTION public.debtfree_v5_debt_trigger();

CREATE OR REPLACE FUNCTION public.debtfree_reset_household_financial_data_atomic(
  p_household_id text,
  p_expected_membership_version bigint,
  p_operation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth record;
  v_rec record;
  v_settings jsonb;
  v_settings_revision bigint;
  v_next_settings_revision bigint;
  v_next_settings jsonb;
  v_receipt jsonb;
  v_skip_v5_triggers text;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner']
  );

  IF p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Reset operation ID is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rec
  FROM public.debtfree_household_reset_receipts
  WHERE household_id = p_household_id AND operation_id = p_operation_id;
  IF FOUND THEN
    RETURN pg_catalog.jsonb_set(
      v_rec.receipt,
      ARRAY['membershipVersion'],
      pg_catalog.to_jsonb(v_auth.r_membership_version::text),
      true
    );
  END IF;

  v_skip_v5_triggers := pg_catalog.current_setting('bitless.skip_v5_triggers', true);
  PERFORM pg_catalog.set_config('bitless.skip_v5_triggers', '1', true);
  PERFORM public.debtfree_v5_check_counters(COALESCE(e.revision, 0), COALESCE(e.reset_epoch, 0), COALESCE(e.cadence_generation, 0), true, true)
  FROM (SELECT 1) AS seed LEFT JOIN public.household_v5_extensions e ON e.household_id = p_household_id;

  SELECT hs.revision, hs.settings
    INTO v_settings_revision, v_settings
  FROM public.household_settings AS hs
  WHERE hs.household_id = p_household_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household settings unavailable' USING ERRCODE = 'P0002';
  END IF;
  IF v_settings_revision >= 9223372036854775806 THEN
    RAISE EXCEPTION 'Household settings revision exhausted' USING ERRCODE = '22003';
  END IF;

  DELETE FROM public.reconciliation_anchors WHERE household_id = p_household_id;
  DELETE FROM public.transactions WHERE household_id = p_household_id;
  DELETE FROM public.recurring_bills WHERE household_id = p_household_id;
  DELETE FROM public.savings_goals WHERE household_id = p_household_id;
  DELETE FROM public.cash_accounts WHERE household_id = p_household_id;
  DELETE FROM public.debts WHERE household_id = p_household_id;

  v_next_settings := pg_catalog.jsonb_build_object(
    'householdId', p_household_id,
    'householdName', v_auth.r_household_name,
    'currencyCode', v_auth.r_currency
  );
  IF pg_catalog.jsonb_typeof(v_settings) = 'object' THEN
    IF v_settings ->> 'countryCode' IN ('US', 'CA', 'GB', 'AU') THEN
      v_next_settings := v_next_settings || pg_catalog.jsonb_build_object(
        'countryCode', v_settings ->> 'countryCode'
      );
    END IF;
    IF v_settings ? 'householdTimeZone'
       AND pg_catalog.jsonb_typeof(v_settings -> 'householdTimeZone') = 'string'
       AND EXISTS (
         SELECT 1 FROM pg_catalog.pg_timezone_names AS t
         WHERE t.name = v_settings ->> 'householdTimeZone'
       ) THEN
      v_next_settings := v_next_settings || pg_catalog.jsonb_build_object(
        'householdTimeZone', v_settings ->> 'householdTimeZone'
      );
    END IF;
  END IF;

  v_next_settings_revision := v_settings_revision + 1;
  UPDATE public.household_settings
  SET settings = v_next_settings,
      revision = v_next_settings_revision,
      updated_at = pg_catalog.now()
  WHERE household_id = p_household_id;

  INSERT INTO public.household_v5_extensions(household_id, revision, reset_epoch, cadence_generation, last_request_id, data, updated_by_user_id)
  VALUES (p_household_id, 1, 1, 1, NULL, '{"primaryPaydayDate": null, "primarySemiMonthlyDays": null}'::jsonb, v_auth.r_actor::text)
  ON CONFLICT (household_id) DO UPDATE SET revision = household_v5_extensions.revision + 1,
    reset_epoch = household_v5_extensions.reset_epoch + 1, cadence_generation = household_v5_extensions.cadence_generation + 1,
    last_request_id = NULL, data = EXCLUDED.data, updated_at = pg_catalog.now(), updated_by_user_id = EXCLUDED.updated_by_user_id;
  PERFORM pg_catalog.set_config('bitless.skip_v5_triggers', COALESCE(v_skip_v5_triggers, ''), true);

  v_receipt := pg_catalog.jsonb_build_object(
    'success', true,
    'operationId', p_operation_id,
    'householdId', p_household_id,
    'membershipVersion', v_auth.r_membership_version::text,
    'settingsRevision', v_next_settings_revision,
    'settings', v_next_settings
  );

  INSERT INTO public.debtfree_household_reset_receipts (
    household_id, operation_id, actor_user_id, receipt
  ) VALUES (
    p_household_id, p_operation_id, v_auth.r_actor, v_receipt
  );

  RETURN v_receipt;
END;
$$;
