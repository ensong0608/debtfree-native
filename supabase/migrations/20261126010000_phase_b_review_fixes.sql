-- ============================================================================
-- Phase B Review Fixes (Terra P1/P2 findings):
--  1. Disallow silent GREATEST(0, ...) clamp on goal withdrawals / reversals
--  2. Require non-null CAS versions whenever cash_account / to_cash_account / savings_goal is affected
--  3. Enforce strict element-level validation of variableCategoryRollovers JSONB
-- ============================================================================

CREATE OR REPLACE FUNCTION public.debtfree_internal_valid_variable_category_rollovers(p_rollovers jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_entry record;
  v_key text;
BEGIN
  IF p_rollovers IS NULL THEN
    RETURN true;
  END IF;
  IF pg_catalog.jsonb_typeof(p_rollovers) <> 'object' THEN
    RETURN false;
  END IF;

  FOR v_entry IN SELECT key, value FROM pg_catalog.jsonb_each(p_rollovers)
  LOOP
    IF pg_catalog.btrim(v_entry.key) = '' OR v_entry.key <> pg_catalog.btrim(v_entry.key) OR pg_catalog.length(v_entry.key) > 120 THEN
      RETURN false;
    END IF;
    IF pg_catalog.jsonb_typeof(v_entry.value) = 'boolean' THEN
      CONTINUE;
    END IF;
    IF pg_catalog.jsonb_typeof(v_entry.value) <> 'object' THEN
      RETURN false;
    END IF;
    IF pg_catalog.jsonb_typeof(v_entry.value -> 'enabled') <> 'boolean' THEN
      RETURN false;
    END IF;
    FOR v_key IN SELECT pg_catalog.jsonb_object_keys(v_entry.value)
    LOOP
      IF v_key NOT IN ('enabled', 'startMonth') THEN
        RETURN false;
      END IF;
    END LOOP;
    IF v_entry.value ? 'startMonth' THEN
      IF pg_catalog.jsonb_typeof(v_entry.value -> 'startMonth') <> 'string'
         OR (v_entry.value ->> 'startMonth') !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.debtfree_validate_household_settings_json()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.settings IS NOT NULL AND NEW.settings ? 'variableCategoryRollovers' THEN
    IF NOT public.debtfree_internal_valid_variable_category_rollovers(NEW.settings -> 'variableCategoryRollovers') THEN
      RAISE EXCEPTION 'Invalid variableCategoryRollovers setting entries' USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_household_settings_rollovers ON public.household_settings;
CREATE TRIGGER trg_validate_household_settings_rollovers
  BEFORE INSERT OR UPDATE ON public.household_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.debtfree_validate_household_settings_json();

CREATE OR REPLACE FUNCTION public.debtfree_save_household_settings(
  p_household_id text,
  p_expected_revision bigint,
  p_expected_membership_version bigint,
  p_settings jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_role text;
  v_membership_version bigint;
  v_lifecycle_state text;
  v_revision bigint;
  v_current_settings jsonb;
  v_next_settings jsonb;
  v_allowed_keys text[] := ARRAY[
    'householdId',
    'householdName',
    'countryCode',
    'currencyCode',
    'householdTimeZone',
    'primaryIncomeName',
    'primaryIncomeAmount',
    'primaryGrossIncomeAmount',
    'primaryPayFrequency',
    'primaryMonthlyIncome',
    'additionalIncomes',
    'strategy',
    'extraMonthlyPayment',
    'obligationSchedules',
    'debtPaymentSplitPlansByDebtId',
    'billPaymentSplitPlansByBillId',
    'mortgageEscrowByDebtId',
    'mortgageExtraPaymentByDebtId',
    'loanBillPairingByDebtId',
    'recurringBillCategoryLabelByBillId',
    'archivedPaidOffDebtIds',
    'promoTermsByDebtId',
    'customPayoffOrder',
    'minimumModeByDebtId',
    'variableCategoryCaps',
    'irregularBillScheduleByBillId',
    'variableCategoryRollovers'
  ];
BEGIN
  v_actor := (SELECT auth.uid());
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_household_id IS NULL OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120
     OR p_expected_membership_version IS NULL OR p_expected_membership_version < 1
     OR p_expected_revision IS NULL OR p_expected_revision < 0
     OR p_expected_revision >= 9223372036854775806
     OR p_settings IS NULL
     OR pg_catalog.jsonb_typeof(p_settings) <> 'object'
     OR NOT (p_settings ? 'householdName')
     OR NOT (p_settings ? 'currencyCode')
     OR (p_settings ? 'householdId'
         AND p_settings ->> 'householdId' IS DISTINCT FROM p_household_id)
     OR EXISTS (
       SELECT 1
       FROM pg_catalog.jsonb_object_keys(p_settings) AS supplied(key)
       WHERE supplied.key <> ALL (v_allowed_keys)
     ) THEN
    RAISE EXCEPTION 'Invalid household settings payload' USING ERRCODE = '22023';
  END IF;
  IF p_settings ? 'householdName'
     AND (pg_catalog.jsonb_typeof(p_settings -> 'householdName') <> 'string'
          OR pg_catalog.btrim(p_settings ->> 'householdName') = ''
          OR pg_catalog.length(p_settings ->> 'householdName') > 120) THEN
    RAISE EXCEPTION 'Invalid household name' USING ERRCODE = '22023';
  END IF;
  IF p_settings ? 'currencyCode'
     AND (pg_catalog.jsonb_typeof(p_settings -> 'currencyCode') <> 'string'
          OR p_settings ->> 'currencyCode' !~ '^[A-Za-z]{3}$') THEN
    RAISE EXCEPTION 'Invalid household currency' USING ERRCODE = '22023';
  END IF;
  IF p_settings ? 'strategy'
     AND (pg_catalog.jsonb_typeof(p_settings -> 'strategy') <> 'string'
          OR p_settings ->> 'strategy' NOT IN ('snowball', 'avalanche', 'custom')) THEN
    RAISE EXCEPTION 'Invalid payoff strategy' USING ERRCODE = '22023';
  END IF;
  IF (p_settings ? 'promoTermsByDebtId' AND pg_catalog.jsonb_typeof(p_settings -> 'promoTermsByDebtId') <> 'object')
     OR (p_settings ? 'minimumModeByDebtId' AND pg_catalog.jsonb_typeof(p_settings -> 'minimumModeByDebtId') <> 'object')
     OR (p_settings ? 'variableCategoryCaps' AND pg_catalog.jsonb_typeof(p_settings -> 'variableCategoryCaps') <> 'object')
     OR (p_settings ? 'irregularBillScheduleByBillId' AND pg_catalog.jsonb_typeof(p_settings -> 'irregularBillScheduleByBillId') <> 'object')
     OR (p_settings ? 'variableCategoryRollovers' AND NOT public.debtfree_internal_valid_variable_category_rollovers(p_settings -> 'variableCategoryRollovers'))
     OR (p_settings ? 'customPayoffOrder' AND (
          pg_catalog.jsonb_typeof(p_settings -> 'customPayoffOrder') <> 'array'
          OR EXISTS (
            SELECT 1 FROM pg_catalog.jsonb_array_elements(p_settings -> 'customPayoffOrder') AS item(value)
            WHERE pg_catalog.jsonb_typeof(item.value) <> 'string'
               OR pg_catalog.btrim(item.value #>> '{}') = ''
          )
        )) THEN
    RAISE EXCEPTION 'Invalid household settings payload' USING ERRCODE = '22023';
  END IF;

  PERFORM public.debtfree_internal_lock_account_guards(ARRAY[v_actor], 'share', false);
  PERFORM public.debtfree_internal_lock_households(ARRAY[p_household_id], 'share');
  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_membership_version
  FROM public.households AS h WHERE h.id = p_household_id;
  IF v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  SELECT hm.role INTO v_role
  FROM public.household_members AS hm
  WHERE hm.household_id = p_household_id
    AND hm.user_id = v_actor
    AND hm.status = 'active'
  FOR SHARE;
  IF NOT FOUND OR v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;
  IF v_membership_version IS DISTINCT FROM p_expected_membership_version THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'membership_version_conflict',
      'householdId', p_household_id,
      'membershipVersion', v_membership_version::text
    );
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('debtfree.finance:' || p_household_id, 0)
  );

  SELECT hs.revision, hs.settings
    INTO v_revision, v_current_settings
  FROM public.household_settings AS hs
  WHERE hs.household_id = p_household_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Household settings unavailable' USING ERRCODE = 'P0002';
  END IF;
  IF v_revision <> p_expected_revision THEN
    RETURN pg_catalog.jsonb_build_object(
      'status', 'conflict',
      'householdId', p_household_id,
      'membershipVersion', v_membership_version::text,
      'revision', v_revision,
      'settings', v_current_settings
    );
  END IF;

  v_next_settings := p_settings || pg_catalog.jsonb_build_object('householdId', p_household_id);
  IF NOT (v_next_settings ? 'archivedPaidOffDebtIds') AND (v_current_settings ? 'archivedPaidOffDebtIds') THEN
    v_next_settings := v_next_settings || pg_catalog.jsonb_build_object(
      'archivedPaidOffDebtIds', v_current_settings -> 'archivedPaidOffDebtIds'
    );
  END IF;

  IF (v_next_settings ->> 'householdName') IS DISTINCT FROM (v_current_settings ->> 'householdName') THEN
    UPDATE public.households SET name = v_next_settings ->> 'householdName' WHERE id = p_household_id;
  END IF;

  UPDATE public.household_settings
  SET settings = v_next_settings,
      revision = v_revision + 1,
      updated_at = pg_catalog.now()
  WHERE household_id = p_household_id;

  RETURN pg_catalog.jsonb_build_object(
    'status', 'saved',
    'householdId', p_household_id,
    'membershipVersion', v_membership_version::text,
    'revision', v_revision + 1,
    'settings', v_next_settings
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.debtfree_record_household_transaction_atomic(
  p_household_id text,
  p_expected_membership_version bigint,
  p_tx jsonb,
  p_idempotency_key text DEFAULT NULL,
  p_expected_version bigint DEFAULT NULL,
  p_expected_cash_version bigint DEFAULT NULL,
  p_expected_to_cash_version bigint DEFAULT NULL,
  p_expected_goal_version bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth record;
  v_tx_id text;
  v_account_id uuid;
  v_cash_account_id uuid;
  v_to_cash_account_id uuid;
  v_savings_goal_id uuid;
  v_date date;
  v_applies_to_date date;
  v_amount numeric(18, 4);
  v_category text;
  v_payee text;
  v_memo text;
  v_source text;
  v_reconciled boolean;
  v_principal numeric(18, 4);
  v_interest numeric(18, 4);
  v_escrow numeric(18, 4);
  v_fee numeric(18, 4);
  v_now timestamptz := pg_catalog.now();
  v_existing public.transactions%ROWTYPE;
  v_saved_tx public.transactions%ROWTYPE;
  v_current_balance numeric(18, 4);
  v_debt_category text;
  v_current_version bigint;
  v_delta numeric(18, 4);
  v_new_balance numeric(18, 4) := NULL;
  v_new_version bigint := NULL;
  v_cash_bal numeric(18, 4);
  v_cash_ver bigint;
  v_new_cash_balance numeric(18, 4) := NULL;
  v_new_cash_version bigint := NULL;
  v_to_cash_bal numeric(18, 4);
  v_to_cash_ver bigint;
  v_new_to_cash_balance numeric(18, 4) := NULL;
  v_new_to_cash_version bigint := NULL;
  v_goal_saved numeric(18, 4);
  v_goal_ver bigint;
  v_new_goal_saved numeric(18, 4) := NULL;
  v_new_goal_version bigint := NULL;
  v_lock_first uuid;
  v_lock_second uuid;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner', 'admin']
  );

  IF p_tx IS NULL OR pg_catalog.jsonb_typeof(p_tx) <> 'object' THEN
    RAISE EXCEPTION 'Transaction payload is required' USING ERRCODE = '22023';
  END IF;
  IF p_tx ? 'household_id'
     AND NULLIF(pg_catalog.btrim(p_tx ->> 'household_id'), '') IS NOT NULL
     AND (p_tx ->> 'household_id') IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'Transaction household mismatch' USING ERRCODE = '42501';
  END IF;

  v_tx_id := COALESCE(
    NULLIF(pg_catalog.btrim(p_idempotency_key), ''),
    NULLIF(pg_catalog.btrim(p_tx ->> 'id'), '')
  );
  IF v_tx_id IS NULL OR pg_catalog.length(v_tx_id) > 512 THEN
    RAISE EXCEPTION 'Transaction ID / idempotency key is required' USING ERRCODE = '23502';
  END IF;
  IF NULLIF(pg_catalog.btrim(p_tx ->> 'id'), '') IS DISTINCT FROM v_tx_id THEN
    RAISE EXCEPTION 'Transaction payload ID must match idempotency key' USING ERRCODE = '23514';
  END IF;

  v_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'account_id', '')), '')::uuid;
  v_cash_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'cash_account_id', '')), '')::uuid;
  v_to_cash_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'to_cash_account_id', '')), '')::uuid;
  v_savings_goal_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'savings_goal_id', '')), '')::uuid;
  v_date := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'date', '')), '')::date;
  v_applies_to_date := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'applies_to_date', '')), '')::date;
  v_amount := (p_tx ->> 'amount')::numeric(18, 4);
  v_category := pg_catalog.btrim(COALESCE(p_tx ->> 'category', ''));
  v_payee := pg_catalog.btrim(COALESCE(p_tx ->> 'payee', ''));
  v_memo := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'memo', '')), '');
  v_source := COALESCE(NULLIF(pg_catalog.btrim(p_tx ->> 'source'), ''), 'manual');
  v_reconciled := COALESCE((p_tx ->> 'reconciled')::boolean, false);
  v_principal := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'principal_amount', '')), '')::numeric(18, 4);
  v_interest := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'interest_amount', '')), '')::numeric(18, 4);
  v_escrow := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'escrow_amount', '')), '')::numeric(18, 4);
  v_fee := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'fee_amount', '')), '')::numeric(18, 4);

  IF v_date IS NULL OR v_amount IS NULL OR v_amount <= 0 OR v_payee = '' OR pg_catalog.length(v_payee) > 200 THEN
    RAISE EXCEPTION 'Invalid transaction date, amount, or payee' USING ERRCODE = '23514';
  END IF;
  IF v_source NOT IN ('manual', 'recurring_bill', 'reconciliation', 'system')
     OR v_category NOT IN (
       'purchase', 'subscription', 'utilities', 'interest', 'fee', 'annual_fee',
       'interest_adjustment', 'balance_adjustment', 'payment', 'refund', 'credit_adjustment',
       'debit_bill', 'debit_spending',
       'transfer', 'cash_deposit', 'cash_withdrawal', 'goal_contribution', 'goal_withdrawal'
     ) THEN
    RAISE EXCEPTION 'Invalid transaction category or source' USING ERRCODE = '23514';
  END IF;

  IF v_category = 'transfer' THEN
    IF v_account_id IS NOT NULL OR v_savings_goal_id IS NOT NULL
       OR v_cash_account_id IS NULL OR v_to_cash_account_id IS NULL
       OR v_cash_account_id = v_to_cash_account_id THEN
      RAISE EXCEPTION 'Transfer requires distinct source and destination cash accounts' USING ERRCODE = '23514';
    END IF;
  ELSIF v_category IN ('cash_deposit', 'cash_withdrawal') THEN
    IF v_account_id IS NOT NULL OR v_to_cash_account_id IS NOT NULL OR v_savings_goal_id IS NOT NULL
       OR v_cash_account_id IS NULL THEN
      RAISE EXCEPTION 'Cash adjustment requires a single cash account' USING ERRCODE = '23514';
    END IF;
  ELSIF v_category IN ('goal_contribution', 'goal_withdrawal') THEN
    IF v_account_id IS NOT NULL OR v_savings_goal_id IS NULL
       OR (v_to_cash_account_id IS NOT NULL AND (v_cash_account_id IS NULL OR v_cash_account_id = v_to_cash_account_id)) THEN
      RAISE EXCEPTION 'Savings goal transaction requires a valid savings goal' USING ERRCODE = '23514';
    END IF;
  ELSIF v_category IN ('debit_bill', 'debit_spending') THEN
    IF v_account_id IS NOT NULL OR v_to_cash_account_id IS NOT NULL OR v_savings_goal_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cashflow transaction cannot reference a debt account' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_account_id IS NULL OR v_to_cash_account_id IS NOT NULL OR v_savings_goal_id IS NOT NULL
       OR (v_cash_account_id IS NOT NULL AND v_category <> 'payment') THEN
      RAISE EXCEPTION 'Debt transaction requires a debt account ID' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF (v_principal IS NOT NULL AND v_principal < 0)
     OR (v_interest IS NOT NULL AND v_interest < 0)
     OR (v_escrow IS NOT NULL AND v_escrow < 0)
     OR (v_fee IS NOT NULL AND v_fee < 0)
     OR (
       (v_principal IS NOT NULL OR v_interest IS NOT NULL OR v_escrow IS NOT NULL OR v_fee IS NOT NULL)
       AND v_category <> 'payment'
     )
     OR (
       COALESCE(v_principal, 0) + COALESCE(v_interest, 0) + COALESCE(v_escrow, 0) + COALESCE(v_fee, 0) > v_amount
     ) THEN
    RAISE EXCEPTION 'Invalid transaction payment allocation breakdown' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_existing
  FROM public.transactions
  WHERE id = v_tx_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.household_id IS DISTINCT FROM p_household_id THEN
      RAISE EXCEPTION 'Transaction identity belongs to another household' USING ERRCODE = '23505';
    END IF;
    IF v_existing.deleted_at IS NULL
       AND v_existing.account_id IS NOT DISTINCT FROM v_account_id
       AND v_existing.cash_account_id IS NOT DISTINCT FROM v_cash_account_id
       AND v_existing.to_cash_account_id IS NOT DISTINCT FROM v_to_cash_account_id
       AND v_existing.savings_goal_id IS NOT DISTINCT FROM v_savings_goal_id
       AND v_existing.date = v_date
       AND v_existing.applies_to_date IS NOT DISTINCT FROM v_applies_to_date
       AND v_existing.amount = v_amount
       AND v_existing.category = v_category
       AND v_existing.payee = v_payee
       AND v_existing.memo IS NOT DISTINCT FROM v_memo
       AND v_existing.source = v_source
       AND v_existing.reconciled = v_reconciled
       AND v_existing.principal_amount IS NOT DISTINCT FROM v_principal
       AND v_existing.interest_amount IS NOT DISTINCT FROM v_interest
       AND v_existing.escrow_amount IS NOT DISTINCT FROM v_escrow
       AND v_existing.fee_amount IS NOT DISTINCT FROM v_fee THEN
      IF v_account_id IS NOT NULL THEN
        SELECT balance, version INTO v_new_balance, v_new_version
        FROM public.debts WHERE id = v_account_id AND household_id = p_household_id;
      END IF;
      IF v_cash_account_id IS NOT NULL THEN
        SELECT balance, version INTO v_new_cash_balance, v_new_cash_version
        FROM public.cash_accounts WHERE id = v_cash_account_id AND household_id = p_household_id;
      END IF;
      IF v_to_cash_account_id IS NOT NULL THEN
        SELECT balance, version INTO v_new_to_cash_balance, v_new_to_cash_version
        FROM public.cash_accounts WHERE id = v_to_cash_account_id AND household_id = p_household_id;
      END IF;
      IF v_savings_goal_id IS NOT NULL THEN
        SELECT saved_amount, version INTO v_new_goal_saved, v_new_goal_version
        FROM public.savings_goals WHERE id = v_savings_goal_id AND household_id = p_household_id;
      END IF;
      RETURN pg_catalog.jsonb_build_object(
        'success', true,
        'householdId', p_household_id,
        'membershipVersion', v_auth.r_membership_version::text,
        'status', 'idempotent_duplicate',
        'transaction_id', v_tx_id,
        'account_id', v_account_id,
        'new_balance', v_new_balance,
        'new_version', v_new_version,
        'cash_account_id', v_cash_account_id,
        'new_cash_balance', v_new_cash_balance,
        'new_cash_version', v_new_cash_version,
        'to_cash_account_id', v_to_cash_account_id,
        'new_to_cash_balance', v_new_to_cash_balance,
        'new_to_cash_version', v_new_to_cash_version,
        'savings_goal_id', v_savings_goal_id,
        'new_goal_saved_amount', v_new_goal_saved,
        'new_goal_version', v_new_goal_version,
        'updated_at', v_existing.updated_at,
        'row', pg_catalog.to_jsonb(v_existing)
      );
    END IF;
    RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Transaction ID % already exists with different financial data', v_tx_id
      USING ERRCODE = '23505';
  END IF;

  IF v_account_id IS NOT NULL THEN
    SELECT balance, category, version
      INTO v_current_balance, v_debt_category, v_current_version
    FROM public.debts
    WHERE id = v_account_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target debt account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_current_version IS DISTINCT FROM p_expected_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Account balance changed concurrently (expected %, actual %)',
        p_expected_version, v_current_version
        USING ERRCODE = 'P0001';
    END IF;

    v_delta := public.debtfree_calculate_tx_delta(v_category, v_debt_category, v_amount, v_principal);
    v_new_balance := GREATEST(0::numeric(18, 4), v_current_balance + v_delta);

    UPDATE public.debts
    SET balance = v_new_balance,
        updated_at = v_now
    WHERE id = v_account_id AND household_id = p_household_id
    RETURNING version INTO v_new_version;
  END IF;

  IF v_cash_account_id IS NOT NULL AND v_to_cash_account_id IS NOT NULL THEN
    v_lock_first := LEAST(v_cash_account_id, v_to_cash_account_id);
    v_lock_second := GREATEST(v_cash_account_id, v_to_cash_account_id);
    PERFORM 1 FROM public.cash_accounts WHERE id = v_lock_first AND household_id = p_household_id FOR UPDATE;
    PERFORM 1 FROM public.cash_accounts WHERE id = v_lock_second AND household_id = p_household_id FOR UPDATE;
  END IF;

  IF v_cash_account_id IS NOT NULL THEN
    SELECT balance, version INTO v_cash_bal, v_cash_ver
    FROM public.cash_accounts
    WHERE id = v_cash_account_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Source cash account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_cash_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected cash account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_cash_ver IS DISTINCT FROM p_expected_cash_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Cash account changed concurrently' USING ERRCODE = 'P0001';
    END IF;

    v_new_cash_balance := CASE
      WHEN v_category IN ('cash_deposit', 'goal_withdrawal') THEN v_cash_bal + v_amount
      ELSE v_cash_bal - v_amount
    END;
    UPDATE public.cash_accounts
    SET balance = v_new_cash_balance, updated_at = v_now
    WHERE id = v_cash_account_id AND household_id = p_household_id
    RETURNING version INTO v_new_cash_version;
  END IF;

  IF v_to_cash_account_id IS NOT NULL THEN
    SELECT balance, version INTO v_to_cash_bal, v_to_cash_ver
    FROM public.cash_accounts
    WHERE id = v_to_cash_account_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Destination cash account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_to_cash_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected destination cash account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_to_cash_ver IS DISTINCT FROM p_expected_to_cash_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Destination cash account changed concurrently' USING ERRCODE = 'P0001';
    END IF;

    v_new_to_cash_balance := CASE
      WHEN v_category = 'goal_withdrawal' THEN v_to_cash_bal - v_amount
      ELSE v_to_cash_bal + v_amount
    END;
    UPDATE public.cash_accounts
    SET balance = v_new_to_cash_balance, updated_at = v_now
    WHERE id = v_to_cash_account_id AND household_id = p_household_id
    RETURNING version INTO v_new_to_cash_version;
  END IF;

  IF v_savings_goal_id IS NOT NULL THEN
    SELECT saved_amount, version INTO v_goal_saved, v_goal_ver
    FROM public.savings_goals
    WHERE id = v_savings_goal_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Savings goal not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_goal_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected savings goal version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_goal_ver IS DISTINCT FROM p_expected_goal_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Savings goal changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    IF v_category = 'goal_withdrawal' AND v_goal_saved < v_amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_GOAL_BALANCE: Savings goal balance (%) is less than withdrawal amount (%)',
        v_goal_saved, v_amount
        USING ERRCODE = '22023';
    END IF;
    v_new_goal_saved := CASE
      WHEN v_category = 'goal_contribution' THEN v_goal_saved + v_amount
      ELSE v_goal_saved - v_amount
    END;
    UPDATE public.savings_goals
    SET saved_amount = v_new_goal_saved, updated_at = v_now
    WHERE id = v_savings_goal_id AND household_id = p_household_id
    RETURNING version INTO v_new_goal_version;
  END IF;

  INSERT INTO public.transactions (
    id, user_id, household_id, account_id, cash_account_id, to_cash_account_id, savings_goal_id,
    date, applies_to_date, amount, category, payee, memo, source, reconciled,
    created_at, updated_at, deleted_at,
    principal_amount, interest_amount, escrow_amount, fee_amount
  ) VALUES (
    v_tx_id, v_auth.r_actor, p_household_id, v_account_id, v_cash_account_id, v_to_cash_account_id, v_savings_goal_id,
    v_date, v_applies_to_date, v_amount, v_category, v_payee, v_memo, v_source, v_reconciled,
    v_now, v_now, NULL,
    v_principal, v_interest, v_escrow, v_fee
  )
  RETURNING * INTO v_saved_tx;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'householdId', p_household_id,
    'membershipVersion', v_auth.r_membership_version::text,
    'status', 'recorded',
    'transaction_id', v_tx_id,
    'account_id', v_account_id,
    'new_balance', v_new_balance,
    'new_version', v_new_version,
    'cash_account_id', v_cash_account_id,
    'new_cash_balance', v_new_cash_balance,
    'new_cash_version', v_new_cash_version,
    'to_cash_account_id', v_to_cash_account_id,
    'new_to_cash_balance', v_new_to_cash_balance,
    'new_to_cash_version', v_new_to_cash_version,
    'savings_goal_id', v_savings_goal_id,
    'new_goal_saved_amount', v_new_goal_saved,
    'new_goal_version', v_new_goal_version,
    'updated_at', v_saved_tx.updated_at,
    'row', pg_catalog.to_jsonb(v_saved_tx)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.debtfree_delete_household_transaction_atomic(
  p_household_id text,
  p_expected_membership_version bigint,
  p_tx_id text,
  p_idempotency_key text DEFAULT NULL,
  p_expected_version bigint DEFAULT NULL,
  p_expected_tx_version timestamptz DEFAULT NULL,
  p_expected_cash_version bigint DEFAULT NULL,
  p_expected_to_cash_version bigint DEFAULT NULL,
  p_expected_goal_version bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth record;
  v_tx_id text;
  v_tx public.transactions%ROWTYPE;
  v_saved_tx public.transactions%ROWTYPE;
  v_bal numeric(18, 4) := NULL;
  v_cat text;
  v_ver bigint := NULL;
  v_delta numeric(18, 4) := 0;
  v_cash_bal numeric(18, 4) := NULL;
  v_cash_ver bigint := NULL;
  v_to_cash_bal numeric(18, 4) := NULL;
  v_to_cash_ver bigint := NULL;
  v_goal_saved numeric(18, 4) := NULL;
  v_goal_ver bigint := NULL;
  v_lock_first uuid;
  v_lock_second uuid;
  v_now timestamptz;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner', 'admin']
  );

  v_tx_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx_id, '')), '');
  IF v_tx_id IS NULL OR pg_catalog.length(v_tx_id) > 512 THEN
    RAISE EXCEPTION 'Transaction ID is required' USING ERRCODE = '23502';
  END IF;
  IF NULLIF(pg_catalog.btrim(COALESCE(p_idempotency_key, '')), '') IS NOT NULL
     AND pg_catalog.btrim(p_idempotency_key) IS DISTINCT FROM v_tx_id THEN
    RAISE EXCEPTION 'Idempotency key must match transaction ID' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = v_tx_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction % not found', v_tx_id USING ERRCODE = '23503';
  END IF;
  IF v_tx.household_id IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'Transaction belongs to another household' USING ERRCODE = '42501';
  END IF;

  IF v_tx.deleted_at IS NOT NULL THEN
    IF v_tx.account_id IS NOT NULL THEN
      SELECT balance, version INTO v_bal, v_ver FROM public.debts WHERE id = v_tx.account_id AND household_id = p_household_id;
    END IF;
    IF v_tx.cash_account_id IS NOT NULL THEN
      SELECT balance, version INTO v_cash_bal, v_cash_ver FROM public.cash_accounts WHERE id = v_tx.cash_account_id AND household_id = p_household_id;
    END IF;
    IF v_tx.to_cash_account_id IS NOT NULL THEN
      SELECT balance, version INTO v_to_cash_bal, v_to_cash_ver FROM public.cash_accounts WHERE id = v_tx.to_cash_account_id AND household_id = p_household_id;
    END IF;
    IF v_tx.savings_goal_id IS NOT NULL THEN
      SELECT saved_amount, version INTO v_goal_saved, v_goal_ver FROM public.savings_goals WHERE id = v_tx.savings_goal_id AND household_id = p_household_id;
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'success', true,
      'householdId', p_household_id,
      'membershipVersion', v_auth.r_membership_version::text,
      'status', 'already_deleted',
      'transaction_id', v_tx_id,
      'account_id', v_tx.account_id,
      'new_balance', v_bal,
      'new_version', v_ver,
      'cash_account_id', v_tx.cash_account_id,
      'new_cash_balance', v_cash_bal,
      'new_cash_version', v_cash_ver,
      'to_cash_account_id', v_tx.to_cash_account_id,
      'new_to_cash_balance', v_to_cash_bal,
      'new_to_cash_version', v_to_cash_ver,
      'savings_goal_id', v_tx.savings_goal_id,
      'new_goal_saved_amount', v_goal_saved,
      'new_goal_version', v_goal_ver,
      'updated_at', v_tx.updated_at,
      'row', pg_catalog.to_jsonb(v_tx)
    );
  END IF;

  IF p_expected_tx_version IS NULL THEN
    RAISE EXCEPTION 'MISSING_REVISION: Expected transaction timestamp is required' USING ERRCODE = 'P0002';
  END IF;
  IF v_tx.updated_at IS DISTINCT FROM p_expected_tx_version THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Transaction changed concurrently' USING ERRCODE = 'P0001';
  END IF;

  IF v_tx.account_id IS NOT NULL THEN
    SELECT balance, category, version INTO v_bal, v_cat, v_ver
    FROM public.debts
    WHERE id = v_tx.account_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Debt account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_ver IS DISTINCT FROM p_expected_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Account balance changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    v_delta := public.debtfree_calculate_tx_delta(v_tx.category, v_cat, v_tx.amount, v_tx.principal_amount);
    v_bal := GREATEST(0::numeric(18, 4), v_bal - v_delta);
    UPDATE public.debts
    SET balance = v_bal, updated_at = pg_catalog.now()
    WHERE id = v_tx.account_id AND household_id = p_household_id
    RETURNING version INTO v_ver;
  END IF;

  IF v_tx.cash_account_id IS NOT NULL AND v_tx.to_cash_account_id IS NOT NULL THEN
    v_lock_first := LEAST(v_tx.cash_account_id, v_tx.to_cash_account_id);
    v_lock_second := GREATEST(v_tx.cash_account_id, v_tx.to_cash_account_id);
    PERFORM 1 FROM public.cash_accounts WHERE id = v_lock_first AND household_id = p_household_id FOR UPDATE;
    PERFORM 1 FROM public.cash_accounts WHERE id = v_lock_second AND household_id = p_household_id FOR UPDATE;
  END IF;

  IF v_tx.cash_account_id IS NOT NULL THEN
    SELECT balance, version INTO v_cash_bal, v_cash_ver
    FROM public.cash_accounts WHERE id = v_tx.cash_account_id AND household_id = p_household_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cash account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_cash_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected cash account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_cash_ver IS DISTINCT FROM p_expected_cash_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Cash account changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    v_cash_bal := CASE
      WHEN v_tx.category IN ('cash_deposit', 'goal_withdrawal') THEN v_cash_bal - v_tx.amount
      ELSE v_cash_bal + v_tx.amount
    END;
    UPDATE public.cash_accounts
    SET balance = v_cash_bal, updated_at = pg_catalog.now()
    WHERE id = v_tx.cash_account_id AND household_id = p_household_id
    RETURNING version INTO v_cash_ver;
  END IF;

  IF v_tx.to_cash_account_id IS NOT NULL THEN
    SELECT balance, version INTO v_to_cash_bal, v_to_cash_ver
    FROM public.cash_accounts WHERE id = v_tx.to_cash_account_id AND household_id = p_household_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Destination cash account not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_to_cash_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected destination cash account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_to_cash_ver IS DISTINCT FROM p_expected_to_cash_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Destination cash account changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    v_to_cash_bal := CASE
      WHEN v_tx.category = 'goal_withdrawal' THEN v_to_cash_bal + v_tx.amount
      ELSE v_to_cash_bal - v_tx.amount
    END;
    UPDATE public.cash_accounts
    SET balance = v_to_cash_bal, updated_at = pg_catalog.now()
    WHERE id = v_tx.to_cash_account_id AND household_id = p_household_id
    RETURNING version INTO v_to_cash_ver;
  END IF;

  IF v_tx.savings_goal_id IS NOT NULL THEN
    SELECT saved_amount, version INTO v_goal_saved, v_goal_ver
    FROM public.savings_goals WHERE id = v_tx.savings_goal_id AND household_id = p_household_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Savings goal not found in household' USING ERRCODE = '23503';
    END IF;
    IF p_expected_goal_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected savings goal version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_goal_ver IS DISTINCT FROM p_expected_goal_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Savings goal changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    IF v_tx.category = 'goal_contribution' AND v_goal_saved < v_tx.amount THEN
      RAISE EXCEPTION 'INSUFFICIENT_GOAL_BALANCE: Cannot delete contribution because savings goal balance (%) is less than %',
        v_goal_saved, v_tx.amount
        USING ERRCODE = '22023';
    END IF;
    v_goal_saved := CASE
      WHEN v_tx.category = 'goal_contribution' THEN v_goal_saved - v_tx.amount
      ELSE v_goal_saved + v_tx.amount
    END;
    UPDATE public.savings_goals
    SET saved_amount = v_goal_saved, updated_at = pg_catalog.now()
    WHERE id = v_tx.savings_goal_id AND household_id = p_household_id
    RETURNING version INTO v_goal_ver;
  END IF;

  v_now := GREATEST(pg_catalog.now(), v_tx.updated_at + interval '1 millisecond');
  UPDATE public.transactions
  SET deleted_at = v_now,
      updated_at = v_now
  WHERE id = v_tx_id AND household_id = p_household_id
  RETURNING * INTO v_saved_tx;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'householdId', p_household_id,
    'membershipVersion', v_auth.r_membership_version::text,
    'status', 'deleted',
    'transaction_id', v_tx_id,
    'account_id', v_tx.account_id,
    'new_balance', v_bal,
    'new_version', v_ver,
    'cash_account_id', v_tx.cash_account_id,
    'new_cash_balance', v_cash_bal,
    'new_cash_version', v_cash_ver,
    'to_cash_account_id', v_tx.to_cash_account_id,
    'new_to_cash_balance', v_to_cash_bal,
    'new_to_cash_version', v_to_cash_ver,
    'savings_goal_id', v_tx.savings_goal_id,
    'new_goal_saved_amount', v_goal_saved,
    'new_goal_version', v_goal_ver,
    'updated_at', v_saved_tx.updated_at,
    'row', pg_catalog.to_jsonb(v_saved_tx)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.debtfree_update_household_transaction_atomic(
  p_household_id text,
  p_expected_membership_version bigint,
  p_tx jsonb,
  p_idempotency_key text DEFAULT NULL,
  p_expected_version bigint DEFAULT NULL,
  p_expected_old_account_version bigint DEFAULT NULL,
  p_expected_tx_version timestamptz DEFAULT NULL,
  p_expected_cash_version bigint DEFAULT NULL,
  p_expected_to_cash_version bigint DEFAULT NULL,
  p_expected_goal_version bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth record;
  v_tx_id text;
  v_old_tx public.transactions%ROWTYPE;
  v_saved_tx public.transactions%ROWTYPE;
  v_new_account_id uuid;
  v_new_cash_account_id uuid;
  v_new_to_cash_account_id uuid;
  v_new_savings_goal_id uuid;
  v_new_date date;
  v_new_applies date;
  v_new_amount numeric(18, 4);
  v_new_category text;
  v_new_payee text;
  v_new_memo text;
  v_new_source text;
  v_new_reconciled boolean;
  v_new_principal numeric(18, 4);
  v_new_interest numeric(18, 4);
  v_new_escrow numeric(18, 4);
  v_new_fee numeric(18, 4);
  v_first_lock uuid;
  v_second_lock uuid;
  v_old_bal numeric(18, 4);
  v_old_cat text;
  v_old_ver bigint;
  v_new_bal numeric(18, 4);
  v_new_cat text;
  v_new_ver bigint;
  v_old_delta numeric(18, 4) := 0;
  v_new_delta numeric(18, 4) := 0;
  v_cash_id uuid;
  v_cash_bal numeric(18, 4);
  v_cash_ver bigint;
  v_new_cash_bal numeric(18, 4) := NULL;
  v_new_cash_ver bigint := NULL;
  v_new_to_cash_bal numeric(18, 4) := NULL;
  v_new_to_cash_ver bigint := NULL;
  v_goal_id uuid;
  v_goal_saved numeric(18, 4);
  v_goal_ver bigint;
  v_new_goal_saved numeric(18, 4) := NULL;
  v_new_goal_ver bigint := NULL;
  v_updated_at timestamptz;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner', 'admin']
  );

  IF p_tx IS NULL OR pg_catalog.jsonb_typeof(p_tx) <> 'object' THEN
    RAISE EXCEPTION 'Transaction payload is required' USING ERRCODE = '22023';
  END IF;
  IF p_tx ? 'household_id'
     AND NULLIF(pg_catalog.btrim(p_tx ->> 'household_id'), '') IS NOT NULL
     AND (p_tx ->> 'household_id') IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'Transaction household mismatch' USING ERRCODE = '42501';
  END IF;

  v_tx_id := COALESCE(
    NULLIF(pg_catalog.btrim(p_idempotency_key), ''),
    NULLIF(pg_catalog.btrim(p_tx ->> 'id'), '')
  );
  IF v_tx_id IS NULL OR pg_catalog.length(v_tx_id) > 512 THEN
    RAISE EXCEPTION 'Transaction ID is required' USING ERRCODE = '23502';
  END IF;
  IF NULLIF(pg_catalog.btrim(p_tx ->> 'id'), '') IS DISTINCT FROM v_tx_id THEN
    RAISE EXCEPTION 'Transaction payload ID must match idempotency key' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_old_tx
  FROM public.transactions
  WHERE id = v_tx_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction % not found', v_tx_id USING ERRCODE = '23503';
  END IF;
  IF v_old_tx.household_id IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'Transaction belongs to another household' USING ERRCODE = '42501';
  END IF;
  IF v_old_tx.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot update a deleted transaction' USING ERRCODE = '23514';
  END IF;

  IF p_expected_tx_version IS NULL THEN
    RAISE EXCEPTION 'MISSING_REVISION: Expected transaction timestamp is required' USING ERRCODE = 'P0002';
  END IF;
  IF v_old_tx.updated_at IS DISTINCT FROM p_expected_tx_version THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Transaction changed concurrently (expected %, actual %)',
      p_expected_tx_version, v_old_tx.updated_at
      USING ERRCODE = 'P0001';
  END IF;

  v_new_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'account_id', '')), '')::uuid;
  v_new_cash_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'cash_account_id', '')), '')::uuid;
  v_new_to_cash_account_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'to_cash_account_id', '')), '')::uuid;
  v_new_savings_goal_id := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'savings_goal_id', '')), '')::uuid;
  v_new_date := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'date', '')), '')::date;
  v_new_applies := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'applies_to_date', '')), '')::date;
  v_new_amount := (p_tx ->> 'amount')::numeric(18, 4);
  v_new_category := pg_catalog.btrim(COALESCE(p_tx ->> 'category', ''));
  v_new_payee := pg_catalog.btrim(COALESCE(p_tx ->> 'payee', ''));
  v_new_memo := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'memo', '')), '');
  v_new_source := COALESCE(NULLIF(pg_catalog.btrim(p_tx ->> 'source'), ''), v_old_tx.source);
  v_new_reconciled := COALESCE((p_tx ->> 'reconciled')::boolean, v_old_tx.reconciled);
  v_new_principal := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'principal_amount', '')), '')::numeric(18, 4);
  v_new_interest := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'interest_amount', '')), '')::numeric(18, 4);
  v_new_escrow := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'escrow_amount', '')), '')::numeric(18, 4);
  v_new_fee := NULLIF(pg_catalog.btrim(COALESCE(p_tx ->> 'fee_amount', '')), '')::numeric(18, 4);

  IF v_new_date IS NULL OR v_new_amount IS NULL OR v_new_amount <= 0
     OR v_new_payee = '' OR pg_catalog.length(v_new_payee) > 200 THEN
    RAISE EXCEPTION 'Invalid transaction date, amount, or payee' USING ERRCODE = '23514';
  END IF;
  IF v_new_source NOT IN ('manual', 'recurring_bill', 'reconciliation', 'system')
     OR v_new_category NOT IN (
       'purchase', 'subscription', 'utilities', 'interest', 'fee', 'annual_fee',
       'interest_adjustment', 'balance_adjustment', 'payment', 'refund', 'credit_adjustment',
       'debit_bill', 'debit_spending',
       'transfer', 'cash_deposit', 'cash_withdrawal', 'goal_contribution', 'goal_withdrawal'
     ) THEN
    RAISE EXCEPTION 'Invalid transaction category or source' USING ERRCODE = '23514';
  END IF;

  IF v_new_category = 'transfer' THEN
    IF v_new_account_id IS NOT NULL OR v_new_savings_goal_id IS NOT NULL
       OR v_new_cash_account_id IS NULL OR v_new_to_cash_account_id IS NULL
       OR v_new_cash_account_id = v_new_to_cash_account_id THEN
      RAISE EXCEPTION 'Transfer requires distinct source and destination cash accounts' USING ERRCODE = '23514';
    END IF;
  ELSIF v_new_category IN ('cash_deposit', 'cash_withdrawal') THEN
    IF v_new_account_id IS NOT NULL OR v_new_to_cash_account_id IS NOT NULL OR v_new_savings_goal_id IS NOT NULL
       OR v_new_cash_account_id IS NULL THEN
      RAISE EXCEPTION 'Cash adjustment requires a single cash account' USING ERRCODE = '23514';
    END IF;
  ELSIF v_new_category IN ('goal_contribution', 'goal_withdrawal') THEN
    IF v_new_account_id IS NOT NULL OR v_new_savings_goal_id IS NULL
       OR (v_new_to_cash_account_id IS NOT NULL AND (v_new_cash_account_id IS NULL OR v_new_cash_account_id = v_new_to_cash_account_id)) THEN
      RAISE EXCEPTION 'Savings goal transaction requires a valid savings goal' USING ERRCODE = '23514';
    END IF;
  ELSIF v_new_category IN ('debit_bill', 'debit_spending') THEN
    IF v_new_account_id IS NOT NULL OR v_new_to_cash_account_id IS NOT NULL OR v_new_savings_goal_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cashflow transaction cannot reference a debt account' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_new_account_id IS NULL OR v_new_to_cash_account_id IS NOT NULL OR v_new_savings_goal_id IS NOT NULL
       OR (v_new_cash_account_id IS NOT NULL AND v_new_category <> 'payment') THEN
      RAISE EXCEPTION 'Debt transaction requires a debt account ID' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF (v_new_principal IS NOT NULL AND v_new_principal < 0)
     OR (v_new_interest IS NOT NULL AND v_new_interest < 0)
     OR (v_new_escrow IS NOT NULL AND v_new_escrow < 0)
     OR (v_new_fee IS NOT NULL AND v_new_fee < 0)
     OR (
       (v_new_principal IS NOT NULL OR v_new_interest IS NOT NULL OR v_new_escrow IS NOT NULL OR v_new_fee IS NOT NULL)
       AND v_new_category <> 'payment'
     )
     OR (
       COALESCE(v_new_principal, 0) + COALESCE(v_new_interest, 0) + COALESCE(v_new_escrow, 0) + COALESCE(v_new_fee, 0) > v_new_amount
     ) THEN
    RAISE EXCEPTION 'Invalid transaction payment allocation breakdown' USING ERRCODE = '23514';
  END IF;

  IF v_old_tx.account_id IS NOT NULL AND v_new_account_id IS NOT NULL
     AND v_old_tx.account_id IS DISTINCT FROM v_new_account_id THEN
    v_first_lock := LEAST(v_old_tx.account_id, v_new_account_id);
    v_second_lock := GREATEST(v_old_tx.account_id, v_new_account_id);
    PERFORM 1 FROM public.debts WHERE id = v_first_lock AND household_id = p_household_id FOR UPDATE;
    PERFORM 1 FROM public.debts WHERE id = v_second_lock AND household_id = p_household_id FOR UPDATE;
  END IF;

  IF v_old_tx.account_id IS NOT NULL THEN
    SELECT balance, category, version INTO v_old_bal, v_old_cat, v_old_ver
    FROM public.debts
    WHERE id = v_old_tx.account_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Original debt account not found in household' USING ERRCODE = '23503';
    END IF;
    v_old_delta := public.debtfree_calculate_tx_delta(
      v_old_tx.category, v_old_cat, v_old_tx.amount, v_old_tx.principal_amount
    );
  END IF;

  IF v_new_account_id IS NOT NULL THEN
    IF v_new_account_id = v_old_tx.account_id THEN
      v_new_bal := v_old_bal;
      v_new_cat := v_old_cat;
      v_new_ver := v_old_ver;
    ELSE
      SELECT balance, category, version INTO v_new_bal, v_new_cat, v_new_ver
      FROM public.debts
      WHERE id = v_new_account_id AND household_id = p_household_id
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Target debt account not found in household' USING ERRCODE = '23503';
      END IF;
    END IF;
    v_new_delta := public.debtfree_calculate_tx_delta(
      v_new_category, v_new_cat, v_new_amount, v_new_principal
    );
  END IF;

  IF v_old_tx.account_id IS NOT NULL AND v_new_account_id IS NOT DISTINCT FROM v_old_tx.account_id THEN
    IF p_expected_version IS NULL THEN
      RAISE EXCEPTION 'MISSING_REVISION: Expected account version is required' USING ERRCODE = 'P0002';
    END IF;
    IF v_new_ver IS DISTINCT FROM p_expected_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Account balance changed concurrently' USING ERRCODE = 'P0001';
    END IF;
    IF p_expected_old_account_version IS NOT NULL AND v_old_ver IS DISTINCT FROM p_expected_old_account_version THEN
      RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Account balance changed concurrently' USING ERRCODE = 'P0001';
    END IF;

    v_new_bal := GREATEST(0::numeric(18, 4), v_old_bal - v_old_delta + v_new_delta);
    IF v_new_bal IS DISTINCT FROM v_old_bal THEN
      UPDATE public.debts
      SET balance = v_new_bal, updated_at = pg_catalog.now()
      WHERE id = v_new_account_id AND household_id = p_household_id
      RETURNING version INTO v_new_ver;
    END IF;
    v_old_bal := v_new_bal;
    v_old_ver := v_new_ver;
  ELSE
    IF v_old_tx.account_id IS NOT NULL THEN
      IF p_expected_old_account_version IS NULL THEN
        RAISE EXCEPTION 'MISSING_REVISION: Expected previous account version is required' USING ERRCODE = 'P0002';
      END IF;
      IF v_old_ver IS DISTINCT FROM p_expected_old_account_version THEN
        RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Previous account balance changed concurrently' USING ERRCODE = 'P0001';
      END IF;
      v_old_bal := GREATEST(0::numeric(18, 4), v_old_bal - v_old_delta);
      UPDATE public.debts
      SET balance = v_old_bal, updated_at = pg_catalog.now()
      WHERE id = v_old_tx.account_id AND household_id = p_household_id
      RETURNING version INTO v_old_ver;
    END IF;

    IF v_new_account_id IS NOT NULL THEN
      IF p_expected_version IS NULL THEN
        RAISE EXCEPTION 'MISSING_REVISION: Expected target account version is required' USING ERRCODE = 'P0002';
      END IF;
      IF v_new_ver IS DISTINCT FROM p_expected_version THEN
        RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Target account balance changed concurrently' USING ERRCODE = 'P0001';
      END IF;
      v_new_bal := GREATEST(0::numeric(18, 4), v_new_bal + v_new_delta);
      UPDATE public.debts
      SET balance = v_new_bal, updated_at = pg_catalog.now()
      WHERE id = v_new_account_id AND household_id = p_household_id
      RETURNING version INTO v_new_ver;
    END IF;
  END IF;

  FOR v_cash_id IN
    SELECT DISTINCT cid
    FROM pg_catalog.unnest(ARRAY[
      v_old_tx.cash_account_id,
      v_old_tx.to_cash_account_id,
      v_new_cash_account_id,
      v_new_to_cash_account_id
    ]) AS cid
    WHERE cid IS NOT NULL
    ORDER BY cid
  LOOP
    SELECT balance, version INTO v_cash_bal, v_cash_ver
    FROM public.cash_accounts
    WHERE id = v_cash_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cash account not found in household' USING ERRCODE = '23503';
    END IF;

    IF v_cash_id = v_new_cash_account_id OR (v_new_cash_account_id IS NULL AND v_cash_id = v_old_tx.cash_account_id) THEN
      IF p_expected_cash_version IS NULL THEN
        RAISE EXCEPTION 'MISSING_REVISION: Expected cash account version is required' USING ERRCODE = 'P0002';
      END IF;
      IF v_cash_ver IS DISTINCT FROM p_expected_cash_version THEN
        RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Cash account changed concurrently' USING ERRCODE = 'P0001';
      END IF;
    END IF;
    IF v_cash_id = v_new_to_cash_account_id OR (v_new_to_cash_account_id IS NULL AND v_cash_id = v_old_tx.to_cash_account_id) THEN
      IF p_expected_to_cash_version IS NULL THEN
        RAISE EXCEPTION 'MISSING_REVISION: Expected destination cash account version is required' USING ERRCODE = 'P0002';
      END IF;
      IF v_cash_ver IS DISTINCT FROM p_expected_to_cash_version THEN
        RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Destination cash account changed concurrently' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    IF v_cash_id = v_old_tx.cash_account_id THEN
      v_cash_bal := v_cash_bal + CASE
        WHEN v_old_tx.category IN ('cash_deposit', 'goal_withdrawal') THEN -v_old_tx.amount
        ELSE v_old_tx.amount
      END;
    END IF;
    IF v_cash_id = v_old_tx.to_cash_account_id THEN
      v_cash_bal := v_cash_bal + CASE
        WHEN v_old_tx.category = 'goal_withdrawal' THEN v_old_tx.amount
        ELSE -v_old_tx.amount
      END;
    END IF;
    IF v_cash_id = v_new_cash_account_id THEN
      v_cash_bal := v_cash_bal + CASE
        WHEN v_new_category IN ('cash_deposit', 'goal_withdrawal') THEN v_new_amount
        ELSE -v_new_amount
      END;
    END IF;
    IF v_cash_id = v_new_to_cash_account_id THEN
      v_cash_bal := v_cash_bal + CASE
        WHEN v_new_category = 'goal_withdrawal' THEN -v_new_amount
        ELSE v_new_amount
      END;
    END IF;

    UPDATE public.cash_accounts
    SET balance = v_cash_bal, updated_at = pg_catalog.now()
    WHERE id = v_cash_id AND household_id = p_household_id
    RETURNING version INTO v_cash_ver;

    IF v_cash_id = v_new_cash_account_id THEN
      v_new_cash_bal := v_cash_bal;
      v_new_cash_ver := v_cash_ver;
    END IF;
    IF v_cash_id = v_new_to_cash_account_id THEN
      v_new_to_cash_bal := v_cash_bal;
      v_new_to_cash_ver := v_cash_ver;
    END IF;
  END LOOP;

  FOR v_goal_id IN
    SELECT DISTINCT gid
    FROM pg_catalog.unnest(ARRAY[v_old_tx.savings_goal_id, v_new_savings_goal_id]) AS gid
    WHERE gid IS NOT NULL
    ORDER BY gid
  LOOP
    SELECT saved_amount, version INTO v_goal_saved, v_goal_ver
    FROM public.savings_goals
    WHERE id = v_goal_id AND household_id = p_household_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target savings goal not found in household' USING ERRCODE = '23503';
    END IF;

    IF v_goal_id = v_new_savings_goal_id OR (v_new_savings_goal_id IS NULL AND v_goal_id = v_old_tx.savings_goal_id) THEN
      IF p_expected_goal_version IS NULL THEN
        RAISE EXCEPTION 'MISSING_REVISION: Expected savings goal version is required' USING ERRCODE = 'P0002';
      END IF;
      IF v_goal_ver IS DISTINCT FROM p_expected_goal_version THEN
        RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Savings goal changed concurrently' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    IF v_goal_id = v_old_tx.savings_goal_id THEN
      v_goal_saved := v_goal_saved + CASE
        WHEN v_old_tx.category = 'goal_contribution' THEN -v_old_tx.amount
        ELSE v_old_tx.amount
      END;
    END IF;
    IF v_goal_id = v_new_savings_goal_id THEN
      v_goal_saved := v_goal_saved + CASE
        WHEN v_new_category = 'goal_contribution' THEN v_new_amount
        ELSE -v_new_amount
      END;
    END IF;

    IF v_goal_saved < 0 THEN
      RAISE EXCEPTION 'INSUFFICIENT_GOAL_BALANCE: Savings goal balance (%) cannot become negative', v_goal_saved
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.savings_goals
    SET saved_amount = v_goal_saved, updated_at = pg_catalog.now()
    WHERE id = v_goal_id AND household_id = p_household_id
    RETURNING version INTO v_goal_ver;

    IF v_goal_id = v_new_savings_goal_id THEN
      v_new_goal_saved := v_goal_saved;
      v_new_goal_ver := v_goal_ver;
    END IF;
  END LOOP;

  v_updated_at := GREATEST(pg_catalog.now(), v_old_tx.updated_at + interval '1 millisecond');

  UPDATE public.transactions
  SET account_id = v_new_account_id,
      cash_account_id = v_new_cash_account_id,
      to_cash_account_id = v_new_to_cash_account_id,
      savings_goal_id = v_new_savings_goal_id,
      date = v_new_date,
      applies_to_date = v_new_applies,
      amount = v_new_amount,
      category = v_new_category,
      payee = v_new_payee,
      memo = v_new_memo,
      source = v_new_source,
      reconciled = v_new_reconciled,
      principal_amount = v_new_principal,
      interest_amount = v_new_interest,
      escrow_amount = v_new_escrow,
      fee_amount = v_new_fee,
      updated_at = v_updated_at
  WHERE id = v_tx_id AND household_id = p_household_id
  RETURNING * INTO v_saved_tx;

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'householdId', p_household_id,
    'membershipVersion', v_auth.r_membership_version::text,
    'status', 'updated',
    'transaction_id', v_tx_id,
    'account_id', v_new_account_id,
    'new_balance', v_new_bal,
    'new_version', v_new_ver,
    'old_account_id', v_old_tx.account_id,
    'old_balance', v_old_bal,
    'old_version', v_old_ver,
    'cash_account_id', v_new_cash_account_id,
    'new_cash_balance', v_new_cash_bal,
    'new_cash_version', v_new_cash_ver,
    'to_cash_account_id', v_new_to_cash_account_id,
    'new_to_cash_balance', v_new_to_cash_bal,
    'new_to_cash_version', v_new_to_cash_ver,
    'savings_goal_id', v_new_savings_goal_id,
    'new_goal_saved_amount', v_new_goal_saved,
    'new_goal_version', v_new_goal_ver,
    'updated_at', v_saved_tx.updated_at,
    'row', pg_catalog.to_jsonb(v_saved_tx)
  );
END;
$$;
