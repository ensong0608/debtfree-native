-- Replace ERRCODE 40001 (serialization_failure) with P0001 (raise_exception) in deterministic
-- optimistic-concurrency checks so PostgREST 14 does not auto-retry stale-version RPCs.

CREATE OR REPLACE FUNCTION public.debtfree_accept_household_invitation(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_inv public.debtfree_household_invitations%ROWTYPE;
  v_locked public.debtfree_household_invitations%ROWTYPE;
  v_owner uuid;
  v_owners uuid[];
  v_before uuid[];
  v_after uuid[];
  v_email text;
  v_confirmed timestamptz;
  v_state text;
  v_version bigint;
  v_existing_status text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid invitation' USING ERRCODE = '22023';
  END IF;

  -- Discovery only; none of these reads authorize a mutation.
  SELECT * INTO v_inv
    FROM public.debtfree_household_invitations i
    WHERE i.token_hash = p_token_hash AND i.status = 'pending';
  IF NOT FOUND OR v_inv.invited_by IS NULL THEN
    RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE = 'P0002';
  END IF;

  SELECT pg_catalog.array_agg(hm.user_id ORDER BY hm.user_id)
    INTO v_owners
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id AND hm.status = 'active' AND hm.role = 'owner';
  IF COALESCE(pg_catalog.cardinality(v_owners), 0) <> 1 OR v_owners[1] IS DISTINCT FROM v_inv.invited_by THEN
    RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE = 'P0002';
  END IF;
  v_owner := v_owners[1];

  SELECT pg_catalog.array_agg(hm.user_id ORDER BY hm.user_id)
    INTO v_before
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id AND hm.status = 'active';

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor, v_inv.invited_by, v_owner], 'update', false);

  -- Auth owns email changes independently of household locks; lock the current
  -- Auth row before household rows so confirmation and email cannot race.
  SELECT pg_catalog.lower(pg_catalog.btrim(u.email)), u.email_confirmed_at
    INTO v_email, v_confirmed
    FROM auth.users u
    WHERE u.id = v_actor
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  PERFORM public.debtfree_internal_lock_households(ARRAY[v_inv.household_id], 'update');
  SELECT h.lifecycle_state, h.membership_version
    INTO v_state, v_version
    FROM public.households h
    WHERE h.id = v_inv.household_id;
  IF v_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  PERFORM hm.user_id
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id
    ORDER BY hm.user_id
    FOR UPDATE;
  SELECT pg_catalog.array_agg(hm.user_id ORDER BY hm.user_id)
    INTO v_after
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id AND hm.status = 'active';
  SELECT pg_catalog.array_agg(hm.user_id ORDER BY hm.user_id)
    INTO v_owners
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id AND hm.status = 'active' AND hm.role = 'owner';
  IF v_before IS DISTINCT FROM v_after OR COALESCE(pg_catalog.cardinality(v_owners), 0) <> 1 OR v_owners[1] IS DISTINCT FROM v_owner THEN
    RAISE EXCEPTION 'Household participants changed; retry operation' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_locked
    FROM public.debtfree_household_invitations i
    WHERE i.id = v_inv.id
    FOR UPDATE;
  IF NOT FOUND OR v_locked.household_id IS DISTINCT FROM v_inv.household_id OR v_locked.invited_by IS DISTINCT FROM v_inv.invited_by
     OR v_locked.token_hash IS DISTINCT FROM p_token_hash OR v_locked.status <> 'pending'
     OR v_locked.expires_at <= pg_catalog.clock_timestamp() THEN
    RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE = '42501';
  END IF;

  IF v_locked.invitee_email IS NOT NULL THEN
    IF v_confirmed IS NULL OR v_email IS NULL THEN
      RAISE EXCEPTION 'Confirmed email required' USING ERRCODE = '42501';
    END IF;
    IF v_locked.invitee_email IS DISTINCT FROM v_email THEN
      RAISE EXCEPTION 'Invitation unavailable' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT hm.status INTO v_existing_status
    FROM public.household_members hm
    WHERE hm.household_id = v_inv.household_id AND hm.user_id = v_actor;
  IF FOUND AND v_existing_status = 'active' THEN
    RAISE EXCEPTION 'Already a household member' USING ERRCODE = '23505';
  END IF;

  IF (SELECT count(*) FROM public.household_members hm WHERE hm.household_id = v_inv.household_id AND hm.status = 'active') >= 3
     OR (SELECT count(*) FROM public.household_members hm WHERE hm.household_id = v_inv.household_id AND hm.status = 'active')
       + (SELECT count(*) FROM public.debtfree_household_invitations i WHERE i.household_id = v_inv.household_id AND i.status = 'pending' AND i.expires_at > pg_catalog.clock_timestamp()) > 3 THEN
    RAISE EXCEPTION 'Household capacity reached' USING ERRCODE = 'P0001';
  END IF;

  IF v_version = 9223372036854775807 THEN
    RAISE EXCEPTION 'Membership version exhausted' USING ERRCODE = '22003';
  END IF;

  INSERT INTO public.household_members (household_id, user_id, role, status)
    VALUES (v_inv.household_id, v_actor, v_locked.requested_role, 'active')
    ON CONFLICT (household_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'active';

  UPDATE public.debtfree_household_invitations
    SET status = 'accepted',
        accepted_by = v_actor,
        accepted_at = pg_catalog.clock_timestamp(),
        updated_at = pg_catalog.clock_timestamp()
    WHERE id = v_inv.id;

  UPDATE public.households
    SET membership_version = membership_version + 1
    WHERE id = v_inv.household_id
    RETURNING membership_version INTO v_version;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'accepted',
    'userId', v_actor,
    'householdId', v_inv.household_id,
    'role', CASE WHEN v_locked.requested_role = 'admin' THEN 'member' ELSE v_locked.requested_role END,
    'membershipVersion', v_version::text
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_ensure_personal_household(p_household_name text, p_currency_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_discovered text[];
  v_household_id text;
  v_name text;
  v_currency text;
  v_context jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_household_name IS NULL OR pg_catalog.btrim(p_household_name) = ''
     OR pg_catalog.length(pg_catalog.btrim(p_household_name)) > 120
     OR p_currency_code IS NULL OR p_currency_code !~ '^[A-Za-z]{3}$' THEN
    RAISE EXCEPTION 'Invalid initial household identity' USING ERRCODE = '22023';
  END IF;
  v_name := pg_catalog.btrim(p_household_name);
  v_currency := pg_catalog.upper(p_currency_code);

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'update', false);
  SELECT COALESCE(pg_catalog.array_agg(hm.household_id ORDER BY hm.household_id COLLATE "C"), ARRAY[]::text[])
    INTO v_discovered
  FROM public.household_members AS hm
  JOIN public.households AS h ON h.id = hm.household_id AND h.lifecycle_state = 'active'
  WHERE hm.user_id = v_actor AND hm.status = 'active';

  IF pg_catalog.cardinality(v_discovered) > 1 THEN
    RAISE EXCEPTION 'Multiple active household contexts exist; select one from the verified context list' USING ERRCODE = '21000';
  ELSIF pg_catalog.cardinality(v_discovered) = 1 THEN
    v_household_id := v_discovered[1];
    PERFORM public.debtfree_internal_lock_households(ARRAY[v_household_id], 'share');
    PERFORM hm.user_id
    FROM public.household_members AS hm
    WHERE hm.household_id = v_household_id AND hm.user_id = v_actor AND hm.status = 'active'
    FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Household membership changed; refresh contexts and retry' USING ERRCODE = 'P0001';
    END IF;
    SELECT pg_catalog.jsonb_build_object(
      'userId', v_actor::text,
      'householdId', h.id,
      'householdName', h.name,
      'currencyCode', pg_catalog.upper(h.currency),
      'role', CASE WHEN hm.role = 'admin' THEN 'member' ELSE hm.role END,
      'membershipVersion', h.membership_version::text
    ) INTO v_context
    FROM public.household_members AS hm
    JOIN public.households AS h ON h.id = hm.household_id
    WHERE hm.household_id = v_household_id AND hm.user_id = v_actor AND hm.status = 'active'
      AND h.lifecycle_state = 'active'
      AND hm.role IN ('owner', 'admin', 'viewer')
      AND h.membership_version >= 1
      AND pg_catalog.btrim(h.name) <> '' AND pg_catalog.length(h.name) <= 120
      AND h.currency ~ '^[A-Za-z]{3}$';
    IF v_context IS NULL THEN
      RAISE EXCEPTION 'An active household context is unavailable or invalid' USING ERRCODE = 'P0002';
    END IF;
    RETURN v_context;
  END IF;

  -- Preserve backed-up auth metadata; guard unassigned financial rows and legacy profiles:
  IF EXISTS (SELECT 1 FROM public.debts AS r WHERE r.user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.transactions AS r WHERE r.user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.recurring_bills AS r WHERE r.user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.reconciliation_anchors AS r WHERE r.user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.debtfree_deleted_debt_ids AS r WHERE r.deleted_user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.debtfree_deleted_bill_ids AS r WHERE r.user_id = v_actor AND r.household_id IS NULL)
     OR EXISTS (SELECT 1 FROM public.household_profiles AS r WHERE r.user_id = v_actor) THEN
    RAISE EXCEPTION 'Legacy financial data requires migration before continuing' USING ERRCODE = '42501';
  END IF;

  -- Safely create a fresh personal household:
  v_household_id := 'hh-' || pg_catalog.gen_random_uuid()::text;
  INSERT INTO public.households (id, name, currency, created_by)
  VALUES (v_household_id, v_name, v_currency, v_actor);
  INSERT INTO public.household_members (household_id, user_id, role, status)
  VALUES (v_household_id, v_actor, 'owner', 'active');

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('debtfree.finance:' || v_household_id, 0)
  );
  INSERT INTO public.household_settings (household_id, revision, settings)
  VALUES (
    v_household_id,
    0,
    pg_catalog.jsonb_build_object(
      'householdId', v_household_id,
      'householdName', v_name,
      'currencyCode', v_currency
    )
  )
  ON CONFLICT (household_id) DO NOTHING;

  RETURN pg_catalog.jsonb_build_object(
    'userId', v_actor::text,
    'householdId', v_household_id,
    'householdName', v_name,
    'currencyCode', v_currency,
    'role', 'owner',
    'membershipVersion', '1'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_finalize_account_deletion(p_account_id uuid, p_operation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v public.debtfree_account_lifecycle%ROWTYPE; v_house text;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_account_id IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[p_account_id],'update',true);
  SELECT * INTO v FROM public.debtfree_account_lifecycle WHERE account_id=p_account_id;
  IF v.deletion_operation_id IS DISTINCT FROM p_operation_id THEN RAISE EXCEPTION 'Deletion operation mismatch' USING ERRCODE='42501'; END IF;
  IF v.deletion_state='deleted' THEN RETURN pg_catalog.jsonb_build_object('status','deleted','operationId',p_operation_id,'success',true); END IF;
  IF v.deletion_state NOT IN ('dispatched','uncertain') OR EXISTS (SELECT 1 FROM auth.users WHERE id=p_account_id) THEN
    RAISE EXCEPTION 'Auth deletion is not confirmed' USING ERRCODE = 'P0001';
  END IF;
  IF pg_catalog.cardinality(v.deletion_household_ids)>0 THEN
    PERFORM public.debtfree_internal_lock_households(v.deletion_household_ids,'update');
  END IF;
  PERFORM hm.user_id FROM public.household_members hm WHERE hm.household_id=ANY(v.deletion_household_ids)
    ORDER BY hm.household_id COLLATE "C",hm.user_id FOR UPDATE;
  FOREACH v_house IN ARRAY v.deletion_household_ids LOOP
    IF NOT EXISTS (SELECT 1 FROM public.households h WHERE h.id=v_house AND h.lifecycle_state='pending_delete'
        AND h.pending_delete_operation_id=p_operation_id AND h.pending_delete_version=h.membership_version)
       OR EXISTS (SELECT 1 FROM public.household_members hm WHERE hm.household_id=v_house AND hm.status='active') THEN
      RAISE EXCEPTION 'Pending household deletion changed; reconciliation required' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debtfree.finance:' || v_house,0));
  END LOOP;
  FOREACH v_house IN ARRAY v.deletion_household_ids LOOP
    PERFORM public.debtfree_internal_assert_empty_household(v_house);
    DELETE FROM public.households WHERE id=v_house AND lifecycle_state='pending_delete' AND pending_delete_operation_id=p_operation_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pending household deletion changed' USING ERRCODE = 'P0001'; END IF;
  END LOOP;
  UPDATE public.debtfree_account_lifecycle SET deletion_state='deleted',fence_version=fence_version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE account_id=p_account_id;
  RETURN pg_catalog.jsonb_build_object('status','deleted','operationId',p_operation_id,'success',true);
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_get_household_invitation_delivery(p_invitation_id uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_inv public.debtfree_household_invitations%ROWTYPE;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service delivery authority required' USING ERRCODE = '42501';
  END IF;
  IF p_invitation_id IS NULL OR p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid delivery request' USING ERRCODE = '22023';
  END IF;
  SELECT i.* INTO v_inv
  FROM public.debtfree_household_invitations AS i
  WHERE i.id = p_invitation_id
    AND i.token_hash = p_token_hash
    AND i.status = 'pending'
    AND i.expires_at > pg_catalog.clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation delivery is stale' USING ERRCODE = 'P0001';
  END IF;
  RETURN pg_catalog.jsonb_build_object(
    'invitationId', v_inv.id,
    'householdId', v_inv.household_id,
    'email', v_inv.invitee_email,
    'role', CASE WHEN v_inv.requested_role = 'admin' THEN 'member' ELSE v_inv.requested_role END,
    'expiresAt', v_inv.expires_at
  );
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_internal_invitation_owner_lock(p_household_id text, p_expected_version bigint, p_mode text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid := (SELECT auth.uid()); v_version bigint; v_state text; v_role text;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('share','update') OR p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id) OR pg_catalog.length(p_household_id) > 120
     OR (p_expected_version IS NOT NULL AND p_expected_version < 1) THEN
    RAISE EXCEPTION 'Invalid invitation request' USING ERRCODE = '22023';
  END IF;
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], p_mode, false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], p_mode);
  SELECT h.lifecycle_state, h.membership_version INTO v_state, v_version FROM public.households h WHERE h.id = p_household_id;
  IF v_state IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501'; END IF;
  IF p_mode = 'update' THEN
    SELECT hm.role INTO v_role FROM public.household_members hm WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active' FOR UPDATE;
  ELSE
    SELECT hm.role INTO v_role FROM public.household_members hm WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active' FOR SHARE;
  END IF;
  IF NOT FOUND OR v_role IS DISTINCT FROM 'owner'
     OR (SELECT count(*) FROM public.household_members hm WHERE hm.household_id=p_household_id AND hm.status='active' AND hm.role='owner') <> 1 THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  IF p_expected_version IS NOT NULL AND v_version <> p_expected_version THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN v_version;
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_internal_lock_account_guards(p_account_ids uuid[], p_lock_mode text DEFAULT 'share'::text, p_allow_nonactive boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_role text := COALESCE((SELECT auth.role()), '');
  v_account_id uuid;
  v_state text;
BEGIN
  IF p_lock_mode IS NULL OR p_lock_mode NOT IN ('share', 'update')
     OR p_account_ids IS NULL
     OR cardinality(p_account_ids) = 0
     OR array_position(p_account_ids, NULL) IS NOT NULL
     OR p_allow_nonactive IS NULL THEN
    RAISE EXCEPTION 'Invalid account lifecycle lock request' USING ERRCODE = '22023';
  END IF;
  IF v_actor IS NULL AND v_role <> 'service_role' THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF v_actor IS NOT NULL AND v_role <> 'service_role'
     AND NOT (v_actor = ANY (p_account_ids)) THEN
    RAISE EXCEPTION 'Lifecycle participant set is incomplete' USING ERRCODE = 'P0001';
  END IF;

  -- All participating Auth account guards precede household and membership
  -- locks. Sorting is mandatory for multi-account operations.
  FOR v_account_id IN
    SELECT DISTINCT requested.account_id
    FROM pg_catalog.unnest(p_account_ids) AS requested(account_id)
    ORDER BY requested.account_id
  LOOP
    IF p_lock_mode = 'update' THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('debtfree.account:' || v_account_id::text, 0)
      );
      INSERT INTO public.debtfree_account_lifecycle (account_id)
      VALUES (v_account_id)
      ON CONFLICT (account_id) DO NOTHING;
      SELECT lifecycle.deletion_state INTO v_state
      FROM public.debtfree_account_lifecycle AS lifecycle
      WHERE lifecycle.account_id = v_account_id
      FOR UPDATE;
    ELSE
      -- Read/write operations use the shared guard. A lifecycle transition
      -- takes the exclusive form before changing the durable fence state.
      PERFORM pg_catalog.pg_advisory_xact_lock_shared(
        pg_catalog.hashtextextended('debtfree.account:' || v_account_id::text, 0)
      );
      SELECT lifecycle.deletion_state INTO v_state
      FROM public.debtfree_account_lifecycle AS lifecycle
      WHERE lifecycle.account_id = v_account_id;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Account lifecycle state unavailable' USING ERRCODE = 'P0002';
    END IF;
    IF v_state <> 'active' AND NOT p_allow_nonactive THEN
      RAISE EXCEPTION 'Account deletion is pending; retry after lifecycle reconciliation'
        USING ERRCODE = '42501';
    END IF;
  END LOOP;
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_leave_household(p_household_id text, p_expected_membership_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_lifecycle_state text;
  v_version bigint;
  v_actor_role text;
  v_owner_count bigint;
  v_remaining_active bigint;
  v_fallback_hh text;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF p_expected_membership_version IS NULL OR p_expected_membership_version < 1 THEN
    RAISE EXCEPTION 'Invalid membership version' USING ERRCODE = '22023';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'update', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'update');

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_version
  FROM public.households AS h
  WHERE h.id = p_household_id;
  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  PERFORM hm.user_id
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
  ORDER BY hm.user_id
  FOR UPDATE;

  SELECT hm.role INTO v_actor_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household membership not active' USING ERRCODE = '42501';
  END IF;
  IF v_actor_role = 'owner' THEN
    RAISE EXCEPTION 'Household owner cannot leave without transferring ownership first' USING ERRCODE = '23514';
  END IF;

  SELECT count(*) INTO v_owner_count
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.status = 'active' AND hm.role = 'owner';
  IF v_owner_count <> 1 THEN
    RAISE EXCEPTION 'Household ownership invariant violation' USING ERRCODE = 'P0001';
  END IF;
  IF v_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.household_members
  SET status = 'revoked'
  WHERE household_id = p_household_id AND user_id = v_actor AND status = 'active';

  UPDATE public.households
  SET membership_version = membership_version + 1
  WHERE id = p_household_id
  RETURNING membership_version INTO v_version;

  -- The account guard serializes membership changes. Bootstrap only when no
  -- active membership in an active household remains; never restore an old row.
  SELECT count(*) INTO v_remaining_active
  FROM public.household_members hm JOIN public.households h ON h.id = hm.household_id
  WHERE hm.user_id = v_actor AND hm.status = 'active' AND h.lifecycle_state = 'active';
  IF v_remaining_active = 0 THEN
    v_fallback_hh := public.debtfree_ensure_personal_household('My Household', 'USD')->>'householdId';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'left',
    'householdId', p_household_id,
    'userId', v_actor::text,
    'membershipVersion', v_version::text,
    'fallbackHouseholdId', v_fallback_hh
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_list_household_contexts()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_discovered text[];
  v_locked text[];
  v_contexts jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  -- Membership lifecycle operations take the exclusive account guard. Holding
  -- its shared form stabilizes discovery while household/member rows are locked.
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'share', false);
  SELECT COALESCE(pg_catalog.array_agg(hm.household_id ORDER BY hm.household_id COLLATE "C"), ARRAY[]::text[])
    INTO v_discovered
  FROM public.household_members AS hm
  WHERE hm.user_id = v_actor AND hm.status = 'active';

  IF pg_catalog.cardinality(v_discovered) > 0 THEN
    PERFORM public.debtfree_internal_lock_households(v_discovered, 'share');
    PERFORM hm.user_id
    FROM public.household_members AS hm
    WHERE hm.user_id = v_actor AND hm.status = 'active'
      AND hm.household_id = ANY(v_discovered)
    ORDER BY hm.household_id COLLATE "C", hm.user_id
    FOR SHARE;
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(hm.household_id ORDER BY hm.household_id COLLATE "C"), ARRAY[]::text[])
    INTO v_locked
  FROM public.household_members AS hm
  WHERE hm.user_id = v_actor AND hm.status = 'active';
  IF v_discovered IS DISTINCT FROM v_locked THEN
    RAISE EXCEPTION 'Household membership changed; refresh contexts and retry' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.household_members AS hm
    JOIN public.households AS h ON h.id = hm.household_id
    WHERE hm.user_id = v_actor AND hm.status = 'active'
      AND (h.lifecycle_state <> 'active'
        OR hm.role NOT IN ('owner', 'admin', 'viewer')
        OR h.membership_version < 1
        OR pg_catalog.btrim(h.name) = '' OR pg_catalog.length(h.name) > 120
        OR h.currency !~ '^[A-Za-z]{3}$')
  ) THEN
    RAISE EXCEPTION 'An active household context is unavailable or invalid' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'userId', v_actor::text,
        'householdId', h.id,
        'householdName', h.name,
        'currencyCode', pg_catalog.upper(h.currency),
        'role', CASE WHEN hm.role = 'admin' THEN 'member' ELSE hm.role END,
        'membershipVersion', h.membership_version::text
      ) ORDER BY hm.household_id COLLATE "C"
    ), '[]'::jsonb
  ) INTO v_contexts
  FROM public.household_members AS hm
  JOIN public.households AS h ON h.id = hm.household_id
  WHERE hm.user_id = v_actor AND hm.status = 'active' AND h.lifecycle_state = 'active';

  RETURN v_contexts;
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_list_household_members(p_household_id text, p_expected_membership_version bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_lifecycle_state text;
  v_version bigint;
  v_caller_role text;
  v_members jsonb;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF p_expected_membership_version IS NOT NULL AND p_expected_membership_version < 1 THEN
    RAISE EXCEPTION 'Invalid expected membership version' USING ERRCODE = '22023';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'share', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'share');

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_version
  FROM public.households AS h
  WHERE h.id = p_household_id;
  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  SELECT hm.role INTO v_caller_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
    AND hm.user_id = v_actor
    AND hm.status = 'active'
  FOR SHARE;
  IF NOT FOUND OR v_caller_role NOT IN ('owner', 'admin', 'viewer') THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  IF p_expected_membership_version IS NOT NULL
     AND v_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'Household membership changed; refresh contexts and retry' USING ERRCODE = 'P0001';
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'userId', hm.user_id::text,
      'role', CASE WHEN hm.role = 'admin' THEN 'member' ELSE hm.role END,
      'emailHint', CASE
        WHEN u.email IS NULL OR pg_catalog.strpos(u.email, '@') = 0 THEN NULL
        ELSE pg_catalog.left(pg_catalog.split_part(u.email, '@', 1), 1)
             || '***@' || pg_catalog.split_part(u.email, '@', 2)
      END,
      'isSelf', hm.user_id = v_actor,
      'joinedAt', hm.created_at
    ) ORDER BY
      CASE hm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,
      hm.created_at,
      hm.user_id
  ), '[]'::jsonb)
  INTO v_members
  FROM public.household_members AS hm
  LEFT JOIN auth.users AS u ON u.id = hm.user_id
  WHERE hm.household_id = p_household_id
    AND hm.status = 'active';

  RETURN pg_catalog.jsonb_build_object(
    'status', 'ok',
    'householdId', p_household_id,
    'membershipVersion', v_version::text,
    'members', v_members
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_mark_account_deletion_dispatched(p_account_id uuid, p_operation_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v public.debtfree_account_lifecycle%ROWTYPE; v_houses text[]; v_item jsonb; v_house text; v_role text;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_account_id IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[p_account_id],'update',true);
  SELECT * INTO v FROM public.debtfree_account_lifecycle WHERE account_id=p_account_id;
  IF v.deletion_operation_id IS DISTINCT FROM p_operation_id OR v.deletion_state='active' THEN RAISE EXCEPTION 'Deletion operation mismatch' USING ERRCODE='42501'; END IF;
  IF v.deletion_state='fenced' THEN
    PERFORM public.debtfree_internal_require_deletion_cutover();
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_account_id)
       OR pg_catalog.jsonb_typeof(v.deletion_membership_snapshot) IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Deletion fence requires reconciliation' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(pg_catalog.array_agg(x.item->>'householdId' ORDER BY (x.item->>'householdId') COLLATE "C"),ARRAY[]::text[])
      INTO v_houses FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item);
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item)
        WHERE pg_catalog.jsonb_typeof(x.item)<>'object' OR x.item->>'householdId' IS NULL
          OR x.item->>'role' NOT IN ('owner','admin','viewer') OR x.item->>'membershipVersion' !~ '^[1-9][0-9]{0,18}$')
       OR (SELECT count(DISTINCT x.item->>'householdId') FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item)) <> pg_catalog.cardinality(v_houses)
       OR EXISTS (SELECT 1 FROM pg_catalog.unnest(v.deletion_household_ids) AS x(id) WHERE NOT (x.id=ANY(v_houses))) THEN
      RAISE EXCEPTION 'Deletion fence snapshot is malformed' USING ERRCODE = 'P0001';
    END IF;
    IF pg_catalog.cardinality(v_houses)>0 THEN PERFORM public.debtfree_internal_lock_households(v_houses,'update'); END IF;
    PERFORM hm.user_id FROM public.household_members hm WHERE hm.household_id=ANY(v_houses)
      ORDER BY hm.household_id COLLATE "C",hm.user_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM public.household_members hm WHERE hm.user_id=p_account_id AND hm.status='active') THEN
      RAISE EXCEPTION 'Deletion membership fence changed' USING ERRCODE = 'P0001';
    END IF;
    FOR v_item IN SELECT item FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item) ORDER BY (item->>'householdId') COLLATE "C" LOOP
      v_house := v_item->>'householdId'; v_role := v_item->>'role';
      IF NOT EXISTS (SELECT 1 FROM public.households h JOIN public.household_members hm
          ON hm.household_id=h.id AND hm.user_id=p_account_id
          WHERE h.id=v_house AND hm.status='revoked' AND hm.role=v_role
            AND ((v_house=ANY(v.deletion_household_ids) AND v_role='owner' AND h.lifecycle_state='pending_delete'
                  AND h.pending_delete_operation_id=p_operation_id AND h.pending_delete_version=h.membership_version
                  AND (h.membership_version-1)::text=v_item->>'membershipVersion')
              OR (NOT (v_house=ANY(v.deletion_household_ids)) AND h.lifecycle_state='active'
                  AND (SELECT count(*) FROM public.household_members owner_member
                       WHERE owner_member.household_id=h.id AND owner_member.status='active' AND owner_member.role='owner')=1)))
         OR (v_house=ANY(v.deletion_household_ids) AND EXISTS (SELECT 1 FROM public.household_members hm
               WHERE hm.household_id=v_house AND hm.status='active')) THEN
        RAISE EXCEPTION 'Deletion household fence changed' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
    FOREACH v_house IN ARRAY v.deletion_household_ids LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debtfree.finance:' || v_house,0));
    END LOOP;
    IF pg_catalog.cardinality(v.deletion_household_ids)>0 THEN PERFORM public.debtfree_internal_assert_empty_legacy_profile(p_account_id); END IF;
    FOREACH v_house IN ARRAY v.deletion_household_ids LOOP PERFORM public.debtfree_internal_assert_empty_household(v_house); END LOOP;
    UPDATE public.debtfree_account_lifecycle SET deletion_state='dispatched',dispatch_started_at=pg_catalog.clock_timestamp(),
      fence_version=fence_version+1,updated_at=pg_catalog.clock_timestamp() WHERE account_id=p_account_id RETURNING * INTO v;
    RETURN pg_catalog.jsonb_build_object('status','dispatched','operationId',p_operation_id,'shouldDispatch',true,'fenceVersion',v.fence_version::text);
  END IF;
  RETURN pg_catalog.jsonb_build_object('status',v.deletion_state,'operationId',p_operation_id,'shouldDispatch',false,'fenceVersion',v.fence_version::text);
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_prepare_account_deletion(p_account_id uuid, p_operation_id uuid, p_delete_empty_household_ids text[], p_expected_membership_versions jsonb, p_pending_commands_clear boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_guard public.debtfree_account_lifecycle%ROWTYPE; v_houses text[]; v_selected text[];
  v_before jsonb; v_after jsonb; v_request jsonb; v_snapshot jsonb; v_house text; v_role text; v_version bigint; v_count integer;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_account_id IS NULL OR p_operation_id IS NULL OR p_pending_commands_clear IS DISTINCT FROM true
     OR p_delete_empty_household_ids IS NULL OR pg_catalog.cardinality(p_delete_empty_household_ids) > 50
     OR pg_catalog.array_position(p_delete_empty_household_ids,NULL) IS NOT NULL
     OR p_expected_membership_versions IS NULL OR pg_catalog.jsonb_typeof(p_expected_membership_versions) <> 'object'
     OR (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_expected_membership_versions)) > 100
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(p_delete_empty_household_ids) AS x(id) WHERE x.id='' OR x.id<>pg_catalog.btrim(x.id) OR pg_catalog.length(x.id)>120)
     OR (SELECT count(DISTINCT x.id) FROM pg_catalog.unnest(p_delete_empty_household_ids) AS x(id)) <> pg_catalog.cardinality(p_delete_empty_household_ids)
     OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(p_expected_membership_versions) AS x(key,value)
       WHERE x.key='' OR x.key<>pg_catalog.btrim(x.key) OR pg_catalog.length(x.key)>120
          OR pg_catalog.jsonb_typeof(x.value)<>'string' OR (x.value #>> '{}') !~ '^[1-9][0-9]*$') THEN
    RAISE EXCEPTION 'Invalid deletion preflight' USING ERRCODE='22023';
  END IF;
  SELECT COALESCE(pg_catalog.array_agg(x.id ORDER BY x.id COLLATE "C"), ARRAY[]::text[]) INTO v_selected
    FROM pg_catalog.unnest(p_delete_empty_household_ids) AS x(id);
  v_request := pg_catalog.jsonb_build_object('selectedHouseholds',pg_catalog.to_jsonb(v_selected),'expectedVersions',p_expected_membership_versions);

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[p_account_id], 'update', true);
  SELECT * INTO v_guard FROM public.debtfree_account_lifecycle WHERE account_id=p_account_id;
  IF v_guard.deletion_state <> 'active' THEN
    IF v_guard.deletion_operation_id IS DISTINCT FROM p_operation_id OR v_guard.deletion_request IS DISTINCT FROM v_request THEN
      RAISE EXCEPTION 'Different account deletion operation is outstanding' USING ERRCODE='42501';
    END IF;
    IF v_guard.deletion_state = 'fenced' THEN PERFORM public.debtfree_internal_require_deletion_cutover(); END IF;
    RETURN pg_catalog.jsonb_build_object('status',v_guard.deletion_state,'operationId',p_operation_id,'fenceVersion',v_guard.fence_version::text);
  END IF;
  PERFORM public.debtfree_internal_require_deletion_cutover();
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_account_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;

  SELECT COALESCE(pg_catalog.array_agg(hm.household_id ORDER BY hm.household_id COLLATE "C"), ARRAY[]::text[])
    INTO v_houses FROM public.household_members hm WHERE hm.user_id=p_account_id AND hm.status='active';
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(hm.household_id,hm.user_id,hm.role,hm.status)
    ORDER BY hm.household_id COLLATE "C",hm.user_id),'[]'::jsonb) INTO v_before
    FROM public.household_members hm WHERE hm.household_id = ANY(v_houses);
  IF pg_catalog.cardinality(v_houses)>0 THEN PERFORM public.debtfree_internal_lock_households(v_houses,'update'); END IF;
  PERFORM hm.user_id FROM public.household_members hm WHERE hm.household_id=ANY(v_houses)
    ORDER BY hm.household_id COLLATE "C",hm.user_id FOR UPDATE;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(hm.household_id,hm.user_id,hm.role,hm.status)
    ORDER BY hm.household_id COLLATE "C",hm.user_id),'[]'::jsonb) INTO v_after
    FROM public.household_members hm WHERE hm.household_id = ANY(v_houses);
  IF v_before IS DISTINCT FROM v_after OR v_houses IS DISTINCT FROM
    (SELECT COALESCE(pg_catalog.array_agg(hm.household_id ORDER BY hm.household_id COLLATE "C"), ARRAY[]::text[])
     FROM public.household_members hm WHERE hm.user_id=p_account_id AND hm.status='active') THEN
    RAISE EXCEPTION 'Household participants changed; retry' USING ERRCODE = 'P0001';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_expected_membership_versions)) <> pg_catalog.cardinality(v_houses)
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(v_houses) AS x(id) JOIN public.households h ON h.id=x.id
       WHERE h.lifecycle_state <> 'active' OR p_expected_membership_versions->>x.id IS DISTINCT FROM h.membership_version::text
          OR h.membership_version >= 9223372036854775807)
     OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(p_expected_membership_versions) AS x(id) WHERE NOT (x.id=ANY(v_houses))) THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;
  -- Retained households must keep exactly one active owner. The selected set
  -- must be exactly the caller's owner households and each must be sole-member.
  FOREACH v_house IN ARRAY v_houses LOOP
    SELECT hm.role INTO v_role FROM public.household_members hm WHERE hm.household_id=v_house AND hm.user_id=p_account_id AND hm.status='active';
    SELECT count(*) INTO v_count FROM public.household_members hm WHERE hm.household_id=v_house AND hm.status='active' AND hm.role='owner';
    IF v_count <> 1 THEN RAISE EXCEPTION 'Household ownership is uncertain' USING ERRCODE='42501'; END IF;
    IF v_role='owner' THEN
      IF NOT (v_house=ANY(v_selected)) OR (SELECT count(*) FROM public.household_members hm WHERE hm.household_id=v_house AND hm.status='active') <> 1 THEN
        RAISE EXCEPTION 'Transfer ownership or explicitly delete a sole-member empty household' USING ERRCODE='42501';
      END IF;
    ELSIF v_house=ANY(v_selected) THEN RAISE EXCEPTION 'Only an owner may delete a household' USING ERRCODE='42501'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.unnest(v_selected) AS x(id) WHERE NOT (x.id=ANY(v_houses)))
     OR EXISTS (SELECT 1 FROM public.households h WHERE h.created_by=p_account_id
       AND NOT EXISTS (SELECT 1 FROM public.household_members hm WHERE hm.household_id=h.id AND hm.status='active' AND hm.role='owner')) THEN
    RAISE EXCEPTION 'Household ownership is uncertain' USING ERRCODE='42501';
  END IF;
  FOREACH v_house IN ARRAY v_selected LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('debtfree.finance:' || v_house,0));
  END LOOP;
  IF pg_catalog.cardinality(v_selected)>0 THEN PERFORM public.debtfree_internal_assert_empty_legacy_profile(p_account_id); END IF;
  FOREACH v_house IN ARRAY v_selected LOOP
    PERFORM public.debtfree_internal_assert_empty_household(v_house);
  END LOOP;
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'householdId',hm.household_id,'role',hm.role,'membershipVersion',h.membership_version::text)
    ORDER BY hm.household_id COLLATE "C"),'[]'::jsonb) INTO v_snapshot
  FROM public.household_members hm JOIN public.households h ON h.id=hm.household_id
  WHERE hm.user_id=p_account_id AND hm.status='active';
  UPDATE public.household_members SET status='revoked' WHERE user_id=p_account_id AND household_id=ANY(v_houses) AND status='active';
  UPDATE public.households h SET membership_version=h.membership_version+1,
    lifecycle_state=CASE WHEN h.id=ANY(v_selected) THEN 'pending_delete' ELSE h.lifecycle_state END,
    pending_delete_operation_id=CASE WHEN h.id=ANY(v_selected) THEN p_operation_id ELSE NULL END,
    pending_delete_version=CASE WHEN h.id=ANY(v_selected) THEN h.membership_version+1 ELSE NULL END
    WHERE h.id=ANY(v_houses);
  UPDATE public.debtfree_account_lifecycle SET deletion_state='fenced', deletion_operation_id=p_operation_id,
    deletion_household_ids=v_selected, deletion_request=v_request, deletion_membership_snapshot=v_snapshot, fence_version=fence_version+1,
    fenced_at=pg_catalog.clock_timestamp(), dispatch_started_at=NULL, updated_at=pg_catalog.clock_timestamp()
    WHERE account_id=p_account_id RETURNING * INTO v_guard;
  RETURN pg_catalog.jsonb_build_object('status','prepared','operationId',p_operation_id,'fenceVersion',v_guard.fence_version::text);
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_remove_household_member(p_household_id text, p_expected_membership_version bigint, p_member_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_lifecycle_state text;
  v_version bigint;
  v_actor_role text;
  v_target_role text;
  v_owner_count bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF p_expected_membership_version IS NULL OR p_expected_membership_version < 1
     OR p_member_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid member removal parameters' USING ERRCODE = '22023';
  END IF;
  IF p_member_user_id = v_actor THEN
    RAISE EXCEPTION 'Owner cannot remove themselves; leave or delete account instead' USING ERRCODE = '23514';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor, p_member_user_id], 'update', true);
  IF EXISTS (
    SELECT 1 FROM public.debtfree_account_lifecycle AS al
    WHERE al.account_id = v_actor AND al.deletion_state <> 'active'
  ) THEN
    RAISE EXCEPTION 'Account is not active' USING ERRCODE = '42501';
  END IF;
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'update');

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_version
  FROM public.households AS h
  WHERE h.id = p_household_id;
  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  PERFORM hm.user_id
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
  ORDER BY hm.user_id
  FOR UPDATE;

  SELECT hm.role INTO v_actor_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active';

  SELECT count(*) INTO v_owner_count
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.status = 'active' AND hm.role = 'owner';

  IF v_actor_role IS DISTINCT FROM 'owner' OR v_owner_count <> 1 THEN
    RAISE EXCEPTION 'Only the household owner can remove members' USING ERRCODE = '42501';
  END IF;
  IF v_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;

  SELECT hm.role INTO v_target_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = p_member_user_id AND hm.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target household member is not active' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Household owner cannot be removed' USING ERRCODE = '23514';
  END IF;

  UPDATE public.household_members
  SET status = 'revoked'
  WHERE household_id = p_household_id AND user_id = p_member_user_id AND status = 'active';

  UPDATE public.households
  SET membership_version = membership_version + 1
  WHERE id = p_household_id
  RETURNING membership_version INTO v_version;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'removed',
    'householdId', p_household_id,
    'userId', p_member_user_id::text,
    'membershipVersion', v_version::text
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_repair_debt_category(p_household_id text, p_expected_membership_version bigint, p_debt_id uuid, p_expected_debt_version bigint, p_category text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_auth record;
  v_debt record;
  v_saved_version bigint;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id,
    p_expected_membership_version,
    ARRAY['owner', 'admin']
  );

  IF p_debt_id IS NULL OR p_expected_debt_version IS NULL
     OR p_expected_debt_version < 1 OR p_category IS NULL
     OR p_category NOT IN (
       'Credit card', 'Personal loan', 'Auto loan', 'Student loan',
       'Medical debt', 'Other loan', 'Mortgage'
     ) THEN
    RAISE EXCEPTION 'Invalid debt category repair request' USING ERRCODE = '22023';
  END IF;

  SELECT d.id, d.category, d.version, d.annual_fee_amount
    INTO v_debt
  FROM public.debts AS d
  WHERE d.id = p_debt_id
    AND d.household_id = p_household_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Debt account not found in this household' USING ERRCODE = '42501';
  END IF;
  IF v_debt.version IS DISTINCT FROM p_expected_debt_version THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Debt account changed before category repair' USING ERRCODE = 'P0001';
  END IF;
  IF v_debt.category IN (
    'Credit card', 'Personal loan', 'Auto loan', 'Student loan',
    'Medical debt', 'Other loan', 'Mortgage'
  ) THEN
    RAISE EXCEPTION 'Debt category is already supported' USING ERRCODE = '22023';
  END IF;
  IF v_debt.annual_fee_amount IS NOT NULL AND p_category <> 'Credit card' THEN
    RAISE EXCEPTION 'Annual fees can only be attached to a credit card' USING ERRCODE = '23514';
  END IF;

  UPDATE public.debts AS d
  SET category = p_category,
      version = d.version + 1,
      updated_at = pg_catalog.now()
  WHERE d.id = p_debt_id
    AND d.household_id = p_household_id
    AND d.version = p_expected_debt_version
  RETURNING d.version INTO v_saved_version;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Debt account changed before category repair' USING ERRCODE = 'P0001';
  END IF;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'householdId', p_household_id,
    'membershipVersion', v_auth.r_membership_version,
    'debtId', p_debt_id,
    'category', p_category,
    'version', v_saved_version
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_rollback_undispatched_account_deletion(p_account_id uuid, p_operation_id uuid, p_expected_fence_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v public.debtfree_account_lifecycle%ROWTYPE; v_houses text[]; v_item jsonb; v_house text; v_old_version bigint; v_role text;
BEGIN
  IF COALESCE((SELECT auth.role()), '') <> 'service_role' THEN RAISE EXCEPTION 'Service role required' USING ERRCODE='42501'; END IF;
  IF p_account_id IS NULL OR p_operation_id IS NULL OR p_expected_fence_version IS NULL OR p_expected_fence_version<1 THEN RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[p_account_id],'update',true);
  SELECT * INTO v FROM public.debtfree_account_lifecycle WHERE account_id=p_account_id;
  IF v.deletion_operation_id IS DISTINCT FROM p_operation_id OR v.deletion_state <> 'fenced'
     OR v.dispatch_started_at IS NOT NULL OR v.fence_version <> p_expected_fence_version
     OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id=p_account_id)
     OR pg_catalog.jsonb_typeof(v.deletion_membership_snapshot) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Undispatched deletion rollback is unavailable' USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(pg_catalog.array_agg(x.item->>'householdId' ORDER BY (x.item->>'householdId') COLLATE "C"),ARRAY[]::text[])
    INTO v_houses FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item);
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item)
      WHERE pg_catalog.jsonb_typeof(x.item)<>'object' OR x.item->>'householdId' IS NULL
        OR x.item->>'role' NOT IN ('owner','admin','viewer') OR x.item->>'membershipVersion' !~ '^[1-9][0-9]{0,18}$')
     OR (SELECT count(DISTINCT x.item->>'householdId') FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item)) <> pg_catalog.cardinality(v_houses)
     OR EXISTS (SELECT 1 FROM pg_catalog.unnest(v.deletion_household_ids) AS x(id) WHERE NOT (x.id=ANY(v_houses))) THEN
    RAISE EXCEPTION 'Deletion rollback snapshot is malformed' USING ERRCODE = 'P0001';
  END IF;
  IF pg_catalog.cardinality(v_houses)>0 THEN PERFORM public.debtfree_internal_lock_households(v_houses,'update'); END IF;
  PERFORM hm.user_id FROM public.household_members hm WHERE hm.household_id=ANY(v_houses)
    ORDER BY hm.household_id COLLATE "C",hm.user_id FOR UPDATE;
  FOR v_item IN SELECT item FROM pg_catalog.jsonb_array_elements(v.deletion_membership_snapshot) AS x(item) ORDER BY (item->>'householdId') COLLATE "C" LOOP
    v_house := v_item->>'householdId'; v_role := v_item->>'role'; v_old_version := (v_item->>'membershipVersion')::bigint;
    IF v_old_version >= 9223372036854775806 OR NOT EXISTS (
      SELECT 1 FROM public.households h JOIN public.household_members hm ON hm.household_id=h.id AND hm.user_id=p_account_id
      WHERE h.id=v_house AND h.membership_version=v_old_version+1 AND hm.status='revoked' AND hm.role=v_role
        AND ((v_house=ANY(v.deletion_household_ids) AND v_role='owner' AND h.lifecycle_state='pending_delete'
              AND h.pending_delete_operation_id=p_operation_id AND h.pending_delete_version=h.membership_version)
          OR (NOT (v_house=ANY(v.deletion_household_ids)) AND h.lifecycle_state='active'
              AND h.pending_delete_operation_id IS NULL AND h.pending_delete_version IS NULL))
    ) THEN RAISE EXCEPTION 'Household changed; deletion rollback requires review' USING ERRCODE = 'P0001'; END IF;
  END LOOP;
  UPDATE public.household_members SET status='active' WHERE user_id=p_account_id AND household_id=ANY(v_houses) AND status='revoked';
  UPDATE public.households SET membership_version=membership_version+1,lifecycle_state='active',
    pending_delete_operation_id=NULL,pending_delete_version=NULL WHERE id=ANY(v_houses);
  UPDATE public.debtfree_account_lifecycle SET deletion_state='active',deletion_operation_id=NULL,
    deletion_household_ids=ARRAY[]::text[],deletion_request=NULL,deletion_membership_snapshot=NULL,
    fenced_at=NULL,dispatch_started_at=NULL,fence_version=fence_version+1,updated_at=pg_catalog.clock_timestamp()
    WHERE account_id=p_account_id RETURNING * INTO v;
  RETURN pg_catalog.jsonb_build_object('status','active','operationId',p_operation_id,'fenceVersion',v.fence_version::text);
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_set_household_invitation_delivery(p_household_id text, p_invitation_id uuid, p_delivery_proof text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_version bigint; v_hash text; v_state text; v_inv public.debtfree_household_invitations%ROWTYPE;
BEGIN
  IF p_invitation_id IS NULL OR p_delivery_proof IS NULL OR p_delivery_proof !~ '^[0-9a-f]{64}:(sent|uncertain)$' THEN RAISE EXCEPTION 'Invalid delivery proof' USING ERRCODE='22023'; END IF;
  v_hash := pg_catalog.split_part(p_delivery_proof,':',1); v_state := pg_catalog.split_part(p_delivery_proof,':',2);
  v_version := public.debtfree_internal_invitation_owner_lock(p_household_id,NULL,'share');
  SELECT * INTO v_inv FROM public.debtfree_household_invitations i WHERE i.id=p_invitation_id AND i.household_id=p_household_id FOR UPDATE;
  IF NOT FOUND OR v_inv.status <> 'pending' OR v_inv.expires_at <= pg_catalog.clock_timestamp() OR v_inv.token_hash <> v_hash THEN RAISE EXCEPTION 'Invitation delivery is stale' USING ERRCODE = 'P0001'; END IF;
  UPDATE public.debtfree_household_invitations SET delivery_state=v_state,updated_at=pg_catalog.clock_timestamp() WHERE id=p_invitation_id;
  RETURN pg_catalog.jsonb_build_object('status','updated','membershipVersion',v_version::text,'deliveryState',v_state);
END
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_transfer_household_ownership(p_household_id text, p_expected_membership_version bigint, p_new_owner_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_lifecycle_state text;
  v_version bigint;
  v_actor_role text;
  v_target_role text;
  v_owner_count bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF p_expected_membership_version IS NULL OR p_expected_membership_version < 1
     OR p_new_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid ownership transfer parameters' USING ERRCODE = '22023';
  END IF;
  IF p_new_owner_user_id = v_actor THEN
    RAISE EXCEPTION 'Cannot transfer ownership to yourself' USING ERRCODE = '23514';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor, p_new_owner_user_id], 'update', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'update');

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_version
  FROM public.households AS h
  WHERE h.id = p_household_id;
  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  PERFORM hm.user_id
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
  ORDER BY hm.user_id
  FOR UPDATE;

  SELECT hm.role INTO v_actor_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active';

  SELECT count(*) INTO v_owner_count
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.status = 'active' AND hm.role = 'owner';

  IF v_actor_role IS DISTINCT FROM 'owner' OR v_owner_count <> 1 THEN
    RAISE EXCEPTION 'Only the current owner can transfer household ownership' USING ERRCODE = '42501';
  END IF;
  IF v_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;

  SELECT hm.role INTO v_target_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = p_new_owner_user_id AND hm.status = 'active';
  IF NOT FOUND OR v_target_role NOT IN ('admin', 'viewer') THEN
    RAISE EXCEPTION 'Target new owner must be an active member of this household' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.household_members
  SET role = CASE
    WHEN user_id = v_actor THEN 'admin'
    WHEN user_id = p_new_owner_user_id THEN 'owner'
    ELSE role
  END
  WHERE household_id = p_household_id
    AND user_id IN (v_actor, p_new_owner_user_id)
    AND status = 'active';

  UPDATE public.households
  SET membership_version = membership_version + 1
  WHERE id = p_household_id
  RETURNING membership_version INTO v_version;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'transferred',
    'householdId', p_household_id,
    'previousOwnerUserId', v_actor::text,
    'newOwnerUserId', p_new_owner_user_id::text,
    'membershipVersion', v_version::text
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_update_household_member_role(p_household_id text, p_expected_membership_version bigint, p_member_user_id uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid := (SELECT auth.uid());
  v_normalized_role text;
  v_lifecycle_state text;
  v_version bigint;
  v_actor_role text;
  v_target_role text;
  v_owner_count bigint;
BEGIN
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF p_expected_membership_version IS NULL OR p_expected_membership_version < 1
     OR p_member_user_id IS NULL OR p_role IS NULL THEN
    RAISE EXCEPTION 'Invalid membership role parameters' USING ERRCODE = '22023';
  END IF;

  v_normalized_role := CASE WHEN p_role = 'member' THEN 'admin' ELSE p_role END;
  IF v_normalized_role NOT IN ('admin', 'viewer') THEN
    RAISE EXCEPTION 'Member role must be admin/member or viewer' USING ERRCODE = '22023';
  END IF;
  IF p_member_user_id = v_actor THEN
    RAISE EXCEPTION 'Owner cannot change their own role; transfer ownership instead' USING ERRCODE = '23514';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor, p_member_user_id], 'update', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'update');

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_version
  FROM public.households AS h
  WHERE h.id = p_household_id;
  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  PERFORM hm.user_id
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
  ORDER BY hm.user_id
  FOR UPDATE;

  SELECT hm.role INTO v_actor_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = v_actor AND hm.status = 'active';

  SELECT count(*) INTO v_owner_count
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.status = 'active' AND hm.role = 'owner';

  IF v_actor_role IS DISTINCT FROM 'owner' OR v_owner_count <> 1 THEN
    RAISE EXCEPTION 'Only the household owner can update member roles' USING ERRCODE = '42501';
  END IF;
  IF v_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'Household membership version changed' USING ERRCODE = 'P0001';
  END IF;

  SELECT hm.role INTO v_target_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id AND hm.user_id = p_member_user_id AND hm.status = 'active';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target household member is not active' USING ERRCODE = 'P0002';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Owner role cannot be overwritten; use ownership transfer' USING ERRCODE = '23514';
  END IF;

  UPDATE public.household_members
  SET role = v_normalized_role
  WHERE household_id = p_household_id AND user_id = p_member_user_id AND status = 'active';

  UPDATE public.households
  SET membership_version = membership_version + 1
  WHERE id = p_household_id
  RETURNING membership_version INTO v_version;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'updated',
    'householdId', p_household_id,
    'userId', p_member_user_id::text,
    'role', CASE WHEN v_normalized_role = 'admin' THEN 'member' ELSE v_normalized_role END,
    'membershipVersion', v_version::text
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.debtfree_upsert_household_loan_atomic(p_household_id text, p_expected_membership_version bigint, p_debt jsonb, p_expected_version bigint, p_idempotency_key text, p_expected_settings_revision bigint, p_settings jsonb, p_legacy_bill_proof jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_auth record;
  v_saved_settings jsonb;
  v_saved_debt jsonb;
  v_settings jsonb;
  v_revision bigint;
  v_id text;
  v_schedule jsonb;
  v_last jsonb;
  v_term jsonb;
  v_previous text := '';
  v_scale integer;
  v_escrow numeric;
  v_old_relation jsonb;
  v_new_relation jsonb;
  v_bill record;
  v_first date;
  v_first_term jsonb;
BEGIN
  SELECT * INTO v_auth FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner', 'admin']
  );
  IF p_debt IS NULL OR p_settings IS NULL OR
     p_debt ->> 'category' NOT IN ('Mortgage', 'Auto loan') THEN
    RAISE EXCEPTION 'Unified save requires a mortgage or auto loan' USING ERRCODE = '22023';
  END IF;
  v_id := (p_debt ->> 'id')::uuid::text;
  SELECT settings, revision INTO v_settings, v_revision
  FROM public.household_settings WHERE household_id = p_household_id FOR UPDATE;
  IF NOT FOUND OR v_revision IS DISTINCT FROM p_expected_settings_revision THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Stale loan settings revision' USING ERRCODE = 'P0001';
  END IF;
  -- This endpoint edits only the target loan's schedule, escrow and canonical marker.
  IF (p_settings - ARRAY['obligationSchedules','mortgageEscrowByDebtId','mortgageExtraPaymentByDebtId','loanBillPairingByDebtId','debtPaymentSplitPlansByDebtId','billPaymentSplitPlansByBillId'])
     IS DISTINCT FROM
     (v_settings - ARRAY['obligationSchedules','mortgageEscrowByDebtId','mortgageExtraPaymentByDebtId','loanBillPairingByDebtId','debtPaymentSplitPlansByDebtId','billPaymentSplitPlansByBillId']) THEN
    RAISE EXCEPTION 'Unrelated household settings changed in loan save' USING ERRCODE = '22023';
  END IF;
  IF (COALESCE(p_settings->'obligationSchedules','{}') - ('debt:' || v_id)) IS DISTINCT FROM
     (COALESCE(v_settings->'obligationSchedules','{}') - ('debt:' || v_id))
     OR (COALESCE(p_settings->'mortgageEscrowByDebtId','{}') - v_id) IS DISTINCT FROM
        (COALESCE(v_settings->'mortgageEscrowByDebtId','{}') - v_id)
     OR (COALESCE(p_settings->'mortgageExtraPaymentByDebtId','{}') - v_id) IS DISTINCT FROM
        (COALESCE(v_settings->'mortgageExtraPaymentByDebtId','{}') - v_id)
     OR (COALESCE(p_settings->'loanBillPairingByDebtId','{}') - v_id) IS DISTINCT FROM
        (COALESCE(v_settings->'loanBillPairingByDebtId','{}') - v_id) THEN
    RAISE EXCEPTION 'Unrelated loan settings changed' USING ERRCODE = '22023';
  END IF;
  IF (COALESCE(p_settings->'debtPaymentSplitPlansByDebtId','{}') - v_id) IS DISTINCT FROM
     (COALESCE(v_settings->'debtPaymentSplitPlansByDebtId','{}') - v_id) THEN
    RAISE EXCEPTION 'Unrelated loan split plan changed' USING ERRCODE = '22023';
  END IF;
  v_old_relation := v_settings->'loanBillPairingByDebtId'->v_id;
  v_new_relation := p_settings->'loanBillPairingByDebtId'->v_id;
  IF (v_old_relation - 'canonical') IS DISTINCT FROM (v_new_relation - 'canonical')
     OR (v_new_relation ? 'canonical' AND (pg_catalog.jsonb_typeof(v_new_relation->'canonical') IS DISTINCT FROM 'boolean' OR v_new_relation->>'canonical' <> 'true')) THEN
    RAISE EXCEPTION 'Historical loan identity cannot be detached or reassigned' USING ERRCODE = '22023';
  END IF;
  IF (COALESCE(p_settings->'billPaymentSplitPlansByBillId','{}') - COALESCE(v_old_relation->>'billId','')) IS DISTINCT FROM
     (COALESCE(v_settings->'billPaymentSplitPlansByBillId','{}') - COALESCE(v_old_relation->>'billId','')) THEN
    RAISE EXCEPTION 'Unrelated bill split plan changed' USING ERRCODE = '22023';
  END IF;
  IF v_old_relation->>'status' = 'linked' AND COALESCE((v_old_relation->>'canonical')::boolean,false) = false THEN
    SELECT * INTO v_bill FROM public.recurring_bills
      WHERE id = v_old_relation->>'billId' AND household_id = p_household_id FOR UPDATE;
    IF NOT FOUND OR p_legacy_bill_proof IS NULL THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Legacy bill proof is unavailable' USING ERRCODE = 'P0001';
    END IF;
    IF p_legacy_bill_proof->>'id' IS DISTINCT FROM v_bill.id
       OR (p_legacy_bill_proof->>'updatedAt')::timestamptz IS DISTINCT FROM v_bill.updated_at
       OR p_legacy_bill_proof->>'currency' IS DISTINCT FROM v_auth.r_currency
       OR (p_legacy_bill_proof->>'amountMinor')::numeric IS DISTINCT FROM v_bill.amount * pg_catalog.power(10::numeric, public.debtfree_internal_currency_scale(v_auth.r_currency))
       OR (p_legacy_bill_proof->>'dueDay')::integer IS DISTINCT FROM v_bill.due_day
       OR p_legacy_bill_proof->>'category' IS DISTINCT FROM v_bill.category
       OR p_legacy_bill_proof->>'paymentMethod' IS DISTINCT FROM v_bill.payment_method
       OR (p_legacy_bill_proof->>'active')::boolean IS DISTINCT FROM v_bill.active
       OR v_bill.active IS DISTINCT FROM true OR v_bill.payment_method <> 'debit'
       OR (p_debt->>'category' = 'Auto loan' AND v_bill.category <> 'other_bill')
       OR (p_debt->>'category' = 'Mortgage' AND v_bill.category NOT IN ('housing','other_bill'))
       OR (SELECT count(*) FROM pg_catalog.jsonb_each(COALESCE(v_settings->'loanBillPairingByDebtId','{}')) pair WHERE pair.value->>'status'='linked' AND pair.value->>'billId'=v_bill.id) <> 1 THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Legacy bill changed or ownership is ambiguous' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  v_schedule := p_settings->'obligationSchedules'->('debt:' || v_id);
  IF (p_debt->>'balance')::numeric > 0 AND
     ((p_debt->>'minimum_payment')::numeric <= 0 OR NULLIF(p_debt->>'due_day','') IS NULL OR (p_debt->>'due_day')::integer NOT BETWEEN 1 AND 31
       OR v_schedule IS NULL) THEN
    RAISE EXCEPTION 'Positive loans require a due day and schedule' USING ERRCODE = '23514';
  END IF;
  v_scale := public.debtfree_internal_currency_scale(v_auth.r_currency);
  IF v_schedule IS NOT NULL THEN
    IF pg_catalog.jsonb_typeof(v_schedule->'terms') IS DISTINCT FROM 'array'
       OR pg_catalog.jsonb_array_length(v_schedule->'terms') NOT BETWEEN 1 AND 1200
       OR pg_catalog.jsonb_typeof(v_schedule->'acknowledgedPaidCycles') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Invalid loan schedule' USING ERRCODE = '23514';
    END IF;
    IF pg_catalog.jsonb_array_length(v_schedule->'acknowledgedPaidCycles') > 1200 THEN
      RAISE EXCEPTION 'Invalid acknowledgement history' USING ERRCODE='23514';
    END IF;
    v_first := (v_schedule->>'firstDueDate')::date;
    v_first_term := v_schedule->'terms'->0;
    IF v_first IS NULL OR v_first_term->>'effectiveMonth' IS DISTINCT FROM pg_catalog.to_char(v_first,'YYYY-MM')
       OR EXTRACT(DAY FROM v_first)::integer IS DISTINCT FROM LEAST(
         (v_first_term->>'dueDay')::integer,
         EXTRACT(DAY FROM (pg_catalog.date_trunc('month',v_first) + interval '1 month - 1 day'))::integer)
       OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements_text(v_schedule->'acknowledgedPaidCycles') cycle
          WHERE cycle !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR cycle < pg_catalog.to_char(v_first,'YYYY-MM'))
       OR (SELECT count(*) FROM pg_catalog.jsonb_array_elements_text(v_schedule->'acknowledgedPaidCycles'))
          <> (SELECT count(DISTINCT value) FROM pg_catalog.jsonb_array_elements_text(v_schedule->'acknowledgedPaidCycles')) THEN
      RAISE EXCEPTION 'Invalid first due date or acknowledgements' USING ERRCODE='23514';
    END IF;
    FOR v_term IN SELECT value FROM pg_catalog.jsonb_array_elements(v_schedule->'terms') LOOP
      IF NOT (v_term ?& ARRAY['effectiveMonth','dueDay','amount'])
         OR NOT ((v_term->'amount') ?& ARRAY['currency','minorUnits'])
         OR v_term->>'effectiveMonth' !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
         OR v_term->>'effectiveMonth' <= v_previous
         OR (v_term->>'dueDay')::integer NOT BETWEEN 1 AND 31
         OR v_term->'amount'->>'currency' IS DISTINCT FROM v_auth.r_currency
         OR (v_term->'amount'->>'minorUnits')::numeric < 0
         OR (v_term->'amount'->>'minorUnits')::numeric <> pg_catalog.trunc((v_term->'amount'->>'minorUnits')::numeric) THEN
        RAISE EXCEPTION 'Invalid loan schedule terms' USING ERRCODE = '23514';
      END IF;
      v_previous := v_term->>'effectiveMonth';
      v_last := v_term;
    END LOOP;
    IF (p_debt->>'balance')::numeric > 0 AND (
       (v_last->>'dueDay')::integer IS DISTINCT FROM (p_debt->>'due_day')::integer
       OR (v_last->'amount'->>'minorUnits')::numeric IS DISTINCT FROM
          ((p_debt->>'minimum_payment')::numeric * pg_catalog.power(10::numeric, v_scale))) THEN
      RAISE EXCEPTION 'Loan and latest schedule terms must agree' USING ERRCODE = '23514';
    END IF;
  END IF;
  v_escrow := (p_settings->'mortgageEscrowByDebtId'->>v_id)::numeric;
  IF v_escrow IS NOT NULL AND (p_debt->>'category' <> 'Mortgage'
      OR v_escrow < 0 OR v_escrow > (p_debt->>'minimum_payment')::numeric) THEN
    RAISE EXCEPTION 'Mortgage escrow exceeds the payment' USING ERRCODE = '23514';
  END IF;
  v_saved_settings := public.debtfree_save_household_settings(
    p_household_id, p_expected_settings_revision, p_expected_membership_version, p_settings
  );
  IF v_saved_settings->>'status' IS DISTINCT FROM 'saved' THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Loan settings save rejected' USING ERRCODE = 'P0001';
  END IF;
  v_saved_debt := public.debtfree_upsert_household_debt_atomic(
    p_household_id, p_expected_membership_version, p_debt, p_expected_version, p_idempotency_key
  );
  IF v_saved_debt->>'success' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'Loan save rejected' USING ERRCODE = 'P0001';
  END IF;
  SELECT settings, revision INTO v_settings, v_revision
  FROM public.household_settings WHERE household_id = p_household_id;
  RETURN v_saved_debt || pg_catalog.jsonb_build_object('settings',v_settings,'revision',v_revision);
END;
$function$
;
