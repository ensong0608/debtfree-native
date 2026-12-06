ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS purchase_tag text NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conname = 'transactions_purchase_tag_check' AND conrelid = 'public.transactions'::regclass) THEN
    ALTER TABLE public.transactions ADD CONSTRAINT transactions_purchase_tag_check
      CHECK (purchase_tag IS NULL OR purchase_tag IN ('groceries', 'shopping'));
  END IF;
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
  v_purchase_tag text;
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
  v_purchase_tag := NULLIF(pg_catalog.btrim(p_tx ->> 'purchase_tag'), '');
  IF v_purchase_tag IS NOT NULL AND v_purchase_tag NOT IN ('groceries', 'shopping') THEN
    RAISE EXCEPTION 'Invalid purchase tag' USING ERRCODE = '22023';
  END IF;
  IF v_purchase_tag IS NOT NULL AND (
    COALESCE(v_memo, '') ~* '\[bill:[^\]]+\]'
    OR NOT ((v_category = 'debit_spending' AND v_account_id IS NULL)
      OR (v_category = 'purchase' AND v_account_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.debts WHERE id = v_account_id
          AND household_id = p_household_id AND category = 'Credit card'
      )))
  ) THEN
    RAISE EXCEPTION 'Purchase tag is only allowed on standalone debit spending or credit card purchases' USING ERRCODE = '22023';
  END IF;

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
       AND v_existing.purchase_tag IS NOT DISTINCT FROM v_purchase_tag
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
    date, applies_to_date, amount, category, payee, memo, purchase_tag, source, reconciled,
    created_at, updated_at, deleted_at,
    principal_amount, interest_amount, escrow_amount, fee_amount
  ) VALUES (
    v_tx_id, v_auth.r_actor, p_household_id, v_account_id, v_cash_account_id, v_to_cash_account_id, v_savings_goal_id,
    v_date, v_applies_to_date, v_amount, v_category, v_payee, v_memo, v_purchase_tag, v_source, v_reconciled,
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
  v_purchase_tag text;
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
  IF p_tx ? 'purchase_tag' THEN
    v_purchase_tag := NULLIF(pg_catalog.btrim(p_tx ->> 'purchase_tag'), '');
  ELSE
    v_purchase_tag := v_old_tx.purchase_tag;
  END IF;
  IF v_purchase_tag IS NOT NULL AND p_tx ? 'purchase_tag'
     AND v_purchase_tag NOT IN ('groceries', 'shopping') THEN
    RAISE EXCEPTION 'Invalid purchase tag' USING ERRCODE = '22023';
  END IF;
  IF v_purchase_tag IS NOT NULL AND (
    COALESCE(v_new_memo, '') ~* '\[bill:[^\]]+\]'
    OR NOT ((v_new_category = 'debit_spending' AND v_new_account_id IS NULL)
      OR (v_new_category = 'purchase' AND v_new_account_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.debts WHERE id = v_new_account_id
          AND household_id = p_household_id AND category = 'Credit card'
      )))
  ) THEN
    IF p_tx ? 'purchase_tag' THEN
      RAISE EXCEPTION 'Purchase tag is only allowed on standalone debit spending or credit card purchases' USING ERRCODE = '22023';
    END IF;
    v_purchase_tag := NULL;
  END IF;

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
      purchase_tag = v_purchase_tag,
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

CREATE OR REPLACE FUNCTION public.debtfree_get_household_transaction_page(
  p_household_id text,
  p_expected_membership_version bigint,
  p_before_date date DEFAULT NULL,
  p_before_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid;
  v_lifecycle_state text;
  v_membership_version bigint;
  v_fetched public.transactions[];
  v_rows jsonb;
  v_next_cursor jsonb := NULL;
BEGIN
  v_actor := (SELECT auth.uid());
  IF v_actor IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  IF p_household_id IS NULL
     OR p_household_id = ''
     OR p_household_id <> pg_catalog.btrim(p_household_id)
     OR pg_catalog.length(p_household_id) > 120 THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  IF p_expected_membership_version IS NULL OR p_expected_membership_version < 1 THEN
    RAISE EXCEPTION 'Invalid household membership version' USING ERRCODE = '22023';
  END IF;

  IF (p_before_date IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'Cursor requires both p_before_date and p_before_id' USING ERRCODE = '22023';
  END IF;

  IF p_before_id IS NOT NULL AND p_before_id = '' THEN
    RAISE EXCEPTION 'Invalid transaction cursor id' USING ERRCODE = '22023';
  END IF;

  SELECT h.lifecycle_state, h.membership_version
    INTO v_lifecycle_state, v_membership_version
  FROM public.households AS h
  WHERE h.id = p_household_id;

  IF NOT FOUND OR v_lifecycle_state IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Household access denied' USING ERRCODE = '42501';
  END IF;

  IF v_membership_version IS DISTINCT FROM p_expected_membership_version THEN
    RAISE EXCEPTION 'CONCURRENCY_CONFLICT: Household membership version changed (expected %, current %)',
      p_expected_membership_version, v_membership_version
      USING ERRCODE = 'P0001';
  END IF;

  IF p_before_date IS NULL THEN
    v_fetched := ARRAY(
      SELECT t FROM public.transactions AS t
      WHERE t.household_id = p_household_id
      ORDER BY t.date DESC, t.id DESC
      LIMIT 501
    );
  ELSE
    v_fetched := ARRAY(
      SELECT t FROM public.transactions AS t
      WHERE t.household_id = p_household_id
        AND (t.date, t.id) < (p_before_date, p_before_id)
      ORDER BY t.date DESC, t.id DESC
      LIMIT 501
    );
  END IF;

  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', r.id, 'user_id', r.user_id, 'household_id', r.household_id, 'account_id', r.account_id,
    'cash_account_id', r.cash_account_id, 'to_cash_account_id', r.to_cash_account_id,
    'savings_goal_id', r.savings_goal_id,
    'date', r.date, 'applies_to_date', r.applies_to_date, 'amount', r.amount, 'category', r.category,
    'payee', r.payee, 'memo', r.memo, 'purchase_tag', r.purchase_tag, 'source', r.source, 'reconciled', r.reconciled,
    'created_at', r.created_at, 'updated_at', r.updated_at, 'deleted_at', r.deleted_at,
    'principal_amount', r.principal_amount, 'interest_amount', r.interest_amount,
    'escrow_amount', r.escrow_amount, 'fee_amount', r.fee_amount
  ) ORDER BY r.ordinality), '[]'::jsonb)
    INTO v_rows
  FROM ROWS FROM (pg_catalog.unnest(v_fetched)) WITH ORDINALITY AS r
  WHERE r.ordinality <= 500;

  IF pg_catalog.cardinality(v_fetched) > 500 THEN
    v_next_cursor := pg_catalog.jsonb_build_object('date', (v_fetched[500]).date, 'id', (v_fetched[500]).id);
  END IF;

  RETURN pg_catalog.jsonb_build_object('rows', v_rows, 'nextCursor', v_next_cursor);
END;
$$;

CREATE OR REPLACE FUNCTION public.debtfree_apply_snapshot_restore(
  p_household_id text,
  p_expected_membership_version bigint,
  p_operation_id text,
  p_expected_baseline_token text,
  p_payload_fingerprint text,
  p_mode text,
  p_accepted_conflict_ids text[],
  p_kept_current_conflict_ids text[],
  p_snapshot jsonb,
  p_confirm_full_replacement boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth record;
  v_rec record;
  v_current_request_identity jsonb;
  v_original_snapshot jsonb;
  v_resolved_snapshot jsonb;
  v_current_rows jsonb;
  v_import_rows jsonb;
  v_resolved_rows jsonb;
  v_resolved_onboarding jsonb;
  v_is_accepted boolean;
  v_is_kept boolean;
  v_settings_conflict boolean;
  v_scale integer;
  v_factor numeric;
  v_current_snapshot record;
  v_current_hs_revision bigint;
  v_next_hs_revision bigint;
  v_next_household_settings jsonb := '{}'::jsonb;
  v_next_household_name text;
  v_remapped_split_plans jsonb;
  v_allowed_hs_keys CONSTANT text[] := ARRAY[
    'householdId','householdName','countryCode','currencyCode','householdTimeZone',
    'primaryIncomeName','primaryIncomeAmount','primaryGrossIncomeAmount','primaryPayFrequency',
    'primaryMonthlyIncome','additionalIncomes','strategy','extraMonthlyPayment','obligationSchedules',
    'debtPaymentSplitPlansByDebtId','billPaymentSplitPlansByBillId','mortgageEscrowByDebtId',
    'mortgageExtraPaymentByDebtId','loanBillPairingByDebtId','recurringBillCategoryLabelByBillId',
    'archivedPaidOffDebtIds',
    'promoTermsByDebtId',
    'customPayoffOrder',
    'minimumModeByDebtId',
    'variableCategoryCaps',
    'irregularBillScheduleByBillId',
    'variableCategoryRollovers'
  ]::text[];

  v_elem jsonb;
  v_id text;
  v_uuid uuid;
  v_item_currency text;
  v_minor_units bigint;
  v_k text;

  v_debt_name text;
  v_debt_category text;
  v_debt_balance numeric(18, 4);
  v_debt_original numeric(18, 4);
  v_debt_apr numeric(6, 3);
  v_debt_min numeric(18, 4);
  v_debt_due integer;
  v_debt_limit numeric(18, 4);
  v_debt_annual_fee numeric(18, 4);
  v_debt_annual_fee_next_due date;
  v_debt_created timestamptz;
  v_debt_exists boolean;

  v_cash_name text;
  v_cash_type text;
  v_cash_bal numeric(18, 4);
  v_cash_inst text;
  v_cash_note text;
  v_cash_apy numeric(6, 3);
  v_cash_reconciled timestamptz;
  v_cash_created timestamptz;
  v_cash_exists boolean;

  v_goal_name text;
  v_goal_cat text;
  v_goal_target numeric(18, 4);
  v_goal_saved numeric(18, 4);
  v_goal_monthly numeric(18, 4);
  v_goal_date date;
  v_goal_linked uuid;
  v_goal_active boolean;
  v_goal_created timestamptz;
  v_goal_exists boolean;

  v_bill_name text;
  v_bill_cat text;
  v_bill_amount numeric(18, 4);
  v_bill_due integer;
  v_bill_method text;
  v_bill_credit_acct uuid;
  v_bill_autopost boolean;
  v_bill_active boolean;
  v_bill_created timestamptz;

  v_tx_acct uuid;
  v_tx_cash_acct uuid;
  v_tx_to_cash_acct uuid;
  v_tx_goal_id uuid;
  v_tx_date date;
  v_tx_applies date;
  v_tx_amount numeric(18, 4);
  v_tx_cat text;
  v_tx_payee text;
  v_tx_memo text;
  v_purchase_tag text;
  v_tx_source text;
  v_tx_reconciled boolean;
  v_tx_created timestamptz;
  v_tx_deleted timestamptz;
  v_tx_principal numeric(18, 4);
  v_tx_interest numeric(18, 4);
  v_tx_escrow numeric(18, 4);
  v_tx_fee numeric(18, 4);

  v_anchor_acct uuid;
  v_anchor_date date;
  v_anchor_balance numeric(18, 4);
  v_anchor_note text;
  v_anchor_adj text;
  v_anchor_created timestamptz;

  v_snapshot_debt_ids text[] := ARRAY[]::text[];
  v_snapshot_cash_ids text[] := ARRAY[]::text[];
  v_snapshot_goal_ids text[] := ARRAY[]::text[];
  v_snapshot_tx_ids text[] := ARRAY[]::text[];
  v_seen_ids text[] := ARRAY[]::text[];
  v_conflict_key text;
  v_domain text;
  v_old jsonb;

  v_debt_id_map jsonb;
  v_cash_id_map jsonb := '{}'::jsonb;
  v_goal_id_map jsonb := '{}'::jsonb;
  v_bill_id_map jsonb;
  v_tx_id_map jsonb;
  v_original_tx_id_map jsonb;
  v_remapped_array jsonb;
  v_remapped_bills jsonb;
  v_final_tx_id_map jsonb := '{}'::jsonb;
  v_rekeyed_tx_id_map jsonb := '{}'::jsonb;
  v_ref record;
  v_original_tx_id text;
  v_current_tx_id text;
  v_final_tx_id text;
  v_final_snapshot record;
BEGIN
  SELECT * INTO v_auth
  FROM public.debtfree_internal_finance_authorize(
    p_household_id, p_expected_membership_version, ARRAY['owner']
  );

  IF p_operation_id IS NULL OR pg_catalog.btrim(p_operation_id) = ''
     OR pg_catalog.length(p_operation_id) > 512 OR p_operation_id <> pg_catalog.btrim(p_operation_id) THEN
    RAISE EXCEPTION 'RESTORE_INVALID_OPERATION_ID: Operation ID is malformed or exceeds length limit'
      USING ERRCODE = '22023';
  END IF;
  IF p_payload_fingerprint IS NULL OR p_payload_fingerprint !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'RESTORE_INVALID_FINGERPRINT: Payload fingerprint must be a 64-character lowercase hex string'
      USING ERRCODE = '22023';
  END IF;
  IF p_expected_baseline_token IS NULL OR pg_catalog.btrim(p_expected_baseline_token) = ''
     OR pg_catalog.length(p_expected_baseline_token) > 512 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_BASELINE_TOKEN: Baseline token is required'
      USING ERRCODE = '22023';
  END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('merge', 'replace') THEN
    RAISE EXCEPTION 'RESTORE_INVALID_MODE: Mode must be merge or replace' USING ERRCODE = '22023';
  END IF;

  IF p_mode = 'replace' THEN
    IF p_confirm_full_replacement IS NOT TRUE THEN
      RAISE EXCEPTION 'RESTORE_CONFIRMATION_REQUIRED: Full replacement and omission deletion requires explicit confirmation'
        USING ERRCODE = '22023';
    END IF;
    IF COALESCE(pg_catalog.cardinality(p_accepted_conflict_ids), 0) > 0
       OR COALESCE(pg_catalog.cardinality(p_kept_current_conflict_ids), 0) > 0 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFLICTS: Replacement mode uses full confirmation, not per-conflict choices'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    IF p_confirm_full_replacement IS TRUE THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFIRMATION: Merge mode does not permit full replacement confirmation'
        USING ERRCODE = '22023';
    END IF;
    IF p_accepted_conflict_ids IS NULL OR p_kept_current_conflict_ids IS NULL THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFLICTS: Conflict choice arrays are required' USING ERRCODE = '22023';
    END IF;
    IF pg_catalog.cardinality(p_accepted_conflict_ids) <> (SELECT count(DISTINCT x) FROM pg_catalog.unnest(p_accepted_conflict_ids) AS u(x))
       OR pg_catalog.cardinality(p_kept_current_conflict_ids) <> (SELECT count(DISTINCT x) FROM pg_catalog.unnest(p_kept_current_conflict_ids) AS u(x)) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFLICTS: Conflict keys must be unique' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_catalog.unnest(p_accepted_conflict_ids || p_kept_current_conflict_ids) AS c(key)
      WHERE key !~ '^(onboardingData|debts|cashAccounts|savingsGoals|recurringBills|transactions|reconciliationAnchors):.+$'
         OR key <> pg_catalog.btrim(key) OR pg_catalog.length(key) > 1024
    ) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFLICTS: Conflict keys must be domain-qualified IDs' USING ERRCODE = '22023';
    END IF;
    IF p_accepted_conflict_ids && p_kept_current_conflict_ids THEN
      RAISE EXCEPTION 'RESTORE_CONFLICT_OVERLAP: A conflict key cannot be both accepted and kept'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_snapshot IS NULL OR pg_catalog.jsonb_typeof(p_snapshot) <> 'object' THEN
    RAISE EXCEPTION 'RESTORE_INVALID_PAYLOAD: Snapshot object is required' USING ERRCODE = '22023';
  END IF;
  v_original_snapshot := p_snapshot;
  IF NOT (v_original_snapshot ? 'cashAccounts') THEN
    v_original_snapshot := pg_catalog.jsonb_set(v_original_snapshot, ARRAY['cashAccounts'], '[]'::jsonb, true);
  END IF;
  IF NOT (v_original_snapshot ? 'savingsGoals') THEN
    v_original_snapshot := pg_catalog.jsonb_set(v_original_snapshot, ARRAY['savingsGoals'], '[]'::jsonb, true);
  END IF;
  p_snapshot := v_original_snapshot;

  v_current_request_identity := pg_catalog.jsonb_build_object(
    'householdId', p_household_id,
    'userId', v_auth.r_actor::text,
    'expectedBaselineToken', p_expected_baseline_token,
    'mode', p_mode,
    'acceptedConflictIds', pg_catalog.to_jsonb(COALESCE((SELECT pg_catalog.array_agg(x ORDER BY x) FROM pg_catalog.unnest(p_accepted_conflict_ids) AS x), ARRAY[]::text[])),
    'keptCurrentConflictIds', pg_catalog.to_jsonb(COALESCE((SELECT pg_catalog.array_agg(x ORDER BY x) FROM pg_catalog.unnest(p_kept_current_conflict_ids) AS x), ARRAY[]::text[])),
    'confirmFullReplacement', COALESCE(p_confirm_full_replacement, false),
    'snapshot', v_original_snapshot
  );

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('debtfree.restore:' || p_household_id || ':' || p_operation_id, 0)
  );

  SELECT operation_id, client_payload_fingerprint, request_identity, restored_snapshot
    INTO v_rec
  FROM public.debtfree_restore_receipts
  WHERE household_id = p_household_id AND operation_id = p_operation_id;

  IF FOUND THEN
    IF v_rec.request_identity = v_current_request_identity
       AND v_rec.client_payload_fingerprint = p_payload_fingerprint THEN
      RETURN pg_catalog.jsonb_build_object(
        'operationId', p_operation_id,
        'payloadFingerprint', v_rec.client_payload_fingerprint,
        'restoredSnapshot', v_rec.restored_snapshot
      );
    END IF;
    RAISE EXCEPTION 'RESTORE_OPERATION_ID_REUSED: Operation ID is already bound to a different payload'
      USING ERRCODE = '23505';
  END IF;

  BEGIN
    LOCK TABLE public.household_settings IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.debts IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.cash_accounts IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.savings_goals IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.debtfree_deleted_debt_ids IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.reconciliation_anchors IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.recurring_bills IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.transactions IN EXCLUSIVE MODE NOWAIT;
    LOCK TABLE public.debtfree_restore_receipts IN EXCLUSIVE MODE NOWAIT;
  EXCEPTION
    WHEN lock_not_available THEN
      RAISE EXCEPTION 'RESTORE_BUSY: Conflicting write transaction in progress; retry shortly'
        USING ERRCODE = '55P03';
  END;

  SELECT revision INTO v_current_hs_revision
  FROM public.household_settings
  WHERE household_id = p_household_id
  FOR UPDATE NOWAIT;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RESTORE_PRECONDITION_FAILED: Household settings not found' USING ERRCODE = '22023';
  END IF;

  v_scale := public.debtfree_internal_currency_scale(v_auth.r_currency);
  v_factor := (10 ^ v_scale)::numeric;

  SELECT * INTO v_current_snapshot
  FROM public.debtfree_internal_build_snapshot(
    v_auth.r_actor, p_household_id, v_auth.r_household_name, v_auth.r_currency
  );

  IF v_current_snapshot.r_baseline_token IS DISTINCT FROM p_expected_baseline_token THEN
    RAISE EXCEPTION 'RESTORE_BASELINE_STALE: Current database state does not match expected baseline'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_snapshot ->> 'schema' IS DISTINCT FROM 'debtfree-native-backup'
     OR (p_snapshot ->> 'version')::integer IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_PAYLOAD: Unsupported backup schema or version' USING ERRCODE = '22023';
  END IF;
  IF p_snapshot ->> 'userId' IS DISTINCT FROM v_auth.r_actor::text THEN
    RAISE EXCEPTION 'RESTORE_FOREIGN_OWNER: Backup belongs to a different user' USING ERRCODE = '42501';
  END IF;
  IF p_snapshot ->> 'householdId' IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'RESTORE_HOUSEHOLD_MISMATCH: Backup belongs to a different household' USING ERRCODE = '42501';
  END IF;
  IF p_snapshot ->> 'currency' IS DISTINCT FROM v_auth.r_currency THEN
    RAISE EXCEPTION 'RESTORE_CURRENCY_MISMATCH: Backup currency does not match household currency' USING ERRCODE = '22023';
  END IF;
  IF p_snapshot ->> 'exportedAt' IS NULL OR p_snapshot ->> 'exportedAt' !~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d' THEN
    RAISE EXCEPTION 'RESTORE_INVALID_TIMESTAMP: exportedAt timestamp is malformed' USING ERRCODE = '22023';
  END IF;

  v_elem := p_snapshot -> 'onboardingData';
  IF v_elem IS NULL OR pg_catalog.jsonb_typeof(v_elem) <> 'object'
     OR (v_elem ->> 'version')::integer IS DISTINCT FROM 1
     OR v_elem ->> 'userId' IS DISTINCT FROM v_auth.r_actor::text
     OR v_elem ->> 'householdId' IS DISTINCT FROM p_household_id THEN
    RAISE EXCEPTION 'RESTORE_INVALID_ONBOARDING: Onboarding profile is missing or invalid' USING ERRCODE = '22023';
  END IF;
  IF v_elem ->> 'currentStage' NOT IN ('welcome','signup_1','signup_2','signup_3','signup_4','onboard_1','onboard_2','onboard_3','onboard_4','onboard_5','home')
     OR v_elem ->> 'countryCode' NOT IN ('US','CA','GB','AU')
     OR v_elem ->> 'primaryPayFrequency' NOT IN ('biweekly','monthly','weekly','twice_monthly')
     OR v_elem ->> 'selectedPlan' NOT IN ('premium','premium_bank_sync')
     OR v_elem ->> 'homeStatus' NOT IN ('Own','Rent','Other')
     OR v_elem ->> 'vehicleStatus' NOT IN ('Finance','Lease','Own','None')
     OR v_elem ->> 'strategy' NOT IN ('snowball','avalanche','custom') THEN
    RAISE EXCEPTION 'RESTORE_INVALID_ONBOARDING_FIELD: Onboarding contains invalid enumeration values' USING ERRCODE = '22023';
  END IF;
  IF v_elem ? 'archivedPaidOffDebtIds' THEN
    IF pg_catalog.jsonb_typeof(v_elem -> 'archivedPaidOffDebtIds') <> 'array'
       OR pg_catalog.jsonb_array_length(v_elem -> 'archivedPaidOffDebtIds') > 100000
       OR EXISTS (
         SELECT 1 FROM pg_catalog.jsonb_array_elements(v_elem -> 'archivedPaidOffDebtIds') AS item(value)
         WHERE pg_catalog.jsonb_typeof(item.value) <> 'string'
            OR pg_catalog.btrim(item.value #>> '{}') = ''
            OR item.value #>> '{}' <> pg_catalog.btrim(item.value #>> '{}')
            OR pg_catalog.length(item.value #>> '{}') > 512
       ) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_ONBOARDING_FIELD: archivedPaidOffDebtIds must be an array of valid debt IDs' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF p_snapshot -> 'onboardingData' -> 'debts' IS NULL
     OR pg_catalog.jsonb_typeof(p_snapshot -> 'onboardingData' -> 'debts') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'onboardingData' -> 'debts') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_DEBTS: Missing or oversize debts domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR v_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'RESTORE_INVALID_DEBT_ID: Debt ID % is not a valid UUID', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_DEBT_ID: Duplicate debt ID % in payload', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);

    IF v_elem ->> 'category' NOT IN ('Mortgage','Auto loan','Credit card','Personal loan','Student loan','Medical debt','Home equity loan','Small business loan','Credit builder loan','Other loan') THEN
      RAISE EXCEPTION 'RESTORE_INVALID_DEBT_CATEGORY: Debt category % is unsupported', v_elem ->> 'category' USING ERRCODE = '22023';
    END IF;
    IF (v_elem ->> 'apr')::numeric < 0 OR (v_elem ->> 'apr')::numeric > 100 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_APR: APR % out of valid range 0..100', v_elem ->> 'apr' USING ERRCODE = '22023';
    END IF;
    IF (v_elem ->> 'minimumPayment')::numeric < 0 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_MINIMUM: Negative minimum payment on debt %', v_id USING ERRCODE = '22023';
    END IF;
    IF v_elem ? 'dueDay' AND v_elem ->> 'dueDay' IS NOT NULL THEN
      IF (v_elem ->> 'dueDay')::integer < 1 OR (v_elem ->> 'dueDay')::integer > 31 THEN
        RAISE EXCEPTION 'RESTORE_INVALID_DUE_DAY: Invalid due day on debt %', v_id USING ERRCODE = '22023';
      END IF;
    END IF;
    IF (v_elem ->> 'annualFeeAmount' IS NULL) <> (v_elem ->> 'annualFeeNextDueDate' IS NULL)
       OR (v_elem ->> 'annualFeeAmount' IS NOT NULL AND (
         v_elem ->> 'category' <> 'Credit card'
         OR (v_elem ->> 'annualFeeAmount')::numeric <= 0
         OR (v_elem ->> 'annualFeeNextDueDate')::date IS NULL
       )) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_ANNUAL_FEE: Annual fee amount and renewal date must be a positive card-linked pair on debt %', v_id USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_snapshot_debt_ids := v_seen_ids;

  IF pg_catalog.jsonb_typeof(p_snapshot -> 'cashAccounts') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'cashAccounts') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_CASH_ACCOUNTS: Invalid cashAccounts domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'cashAccounts')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR v_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CASH_ACCOUNT_ID: Cash account ID % is not a valid UUID', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_CASH_ACCOUNT_ID: Duplicate cash account ID %', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);
    IF COALESCE(v_elem ->> 'accountType', v_elem ->> 'account_type') NOT IN ('checking', 'savings', 'cash', 'investment_asset') THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CASH_ACCOUNT_TYPE: Unsupported cash account type' USING ERRCODE = '22023';
    END IF;
  END LOOP;
  v_snapshot_cash_ids := v_seen_ids;

  IF pg_catalog.jsonb_typeof(p_snapshot -> 'savingsGoals') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'savingsGoals') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_SAVINGS_GOALS: Invalid savingsGoals domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'savingsGoals')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR v_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'RESTORE_INVALID_SAVINGS_GOAL_ID: Savings goal ID % is not a valid UUID', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_SAVINGS_GOAL_ID: Duplicate savings goal ID %', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);
    IF COALESCE(v_elem ->> 'category', 'custom') NOT IN ('emergency_fund', 'travel', 'maintenance', 'custom') THEN
      RAISE EXCEPTION 'RESTORE_INVALID_SAVINGS_GOAL_CATEGORY: Unsupported savings goal category' USING ERRCODE = '22023';
    END IF;
    IF COALESCE((v_elem ->> 'targetAmount')::numeric, (v_elem ->> 'target_amount')::numeric) <= 0 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_SAVINGS_GOAL_TARGET: Target amount must be positive' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(v_elem ->> 'linkedCashAccountId', v_elem ->> 'linked_cash_account_id') IS NOT NULL
       AND NOT (COALESCE(v_elem ->> 'linkedCashAccountId', v_elem ->> 'linked_cash_account_id') = ANY(v_snapshot_cash_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_GOAL_CASH_ACCOUNT: Savings goal references unknown cash account' USING ERRCODE = '23503';
    END IF;
  END LOOP;
  v_snapshot_goal_ids := v_seen_ids;

  IF p_snapshot -> 'recurringBills' IS NULL
     OR pg_catalog.jsonb_typeof(p_snapshot -> 'recurringBills') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'recurringBills') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_BILLS: Missing or oversize recurringBills domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'recurringBills')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR pg_catalog.btrim(v_id) = '' OR pg_catalog.length(v_id) > 512 OR v_id <> pg_catalog.btrim(v_id) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_BILL_ID: Bill ID % is malformed', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_BILL_ID: Duplicate bill ID % in payload', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);

    IF v_elem ->> 'category' NOT IN ('utilities','subscription','housing','insurance','other_bill') THEN
      RAISE EXCEPTION 'RESTORE_INVALID_BILL_CATEGORY: Recurring bill category % is unsupported', v_elem ->> 'category' USING ERRCODE = '22023';
    END IF;
    IF v_elem ->> 'paymentMethod' NOT IN ('debit','credit') THEN
      RAISE EXCEPTION 'RESTORE_INVALID_BILL_METHOD: Payment method must be debit or credit' USING ERRCODE = '22023';
    END IF;
    v_minor_units := (v_elem -> 'amount' ->> 'minorUnits')::bigint;
    IF v_minor_units IS NULL OR v_minor_units <= 0 OR pg_catalog.abs(v_minor_units) > 9007199254740991 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_BILL_AMOUNT: Recurring bill % amount must be positive safe integer', v_id USING ERRCODE = '22023';
    END IF;
    IF v_elem -> 'amount' ->> 'currency' IS DISTINCT FROM v_auth.r_currency THEN
      RAISE EXCEPTION 'RESTORE_CURRENCY_MISMATCH: Bill % currency differs from %', v_id, v_auth.r_currency USING ERRCODE = '22023';
    END IF;
    IF (v_elem ->> 'dueDay')::integer < 1 OR (v_elem ->> 'dueDay')::integer > 31 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_BILL_DUEDAY: Bill % dueDay must be between 1 and 31', v_id USING ERRCODE = '22023';
    END IF;
    IF v_elem ->> 'paymentMethod' = 'credit' THEN
      v_id := v_elem ->> 'creditAccountId';
      IF v_id IS NULL OR NOT (v_id = ANY(v_snapshot_debt_ids)) THEN
        RAISE EXCEPTION 'RESTORE_ORPHAN_BILL_ACCOUNT: Credit bill references unknown debt account %', v_id USING ERRCODE = '23503';
      END IF;
    ELSE
      IF v_elem ->> 'creditAccountId' IS NOT NULL THEN
        RAISE EXCEPTION 'RESTORE_INVALID_DEBIT_BILL: Debit bill must not reference credit account' USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;

  IF p_snapshot -> 'transactions' IS NULL
     OR pg_catalog.jsonb_typeof(p_snapshot -> 'transactions') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'transactions') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_TRANSACTIONS: Missing or oversize transactions domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR pg_catalog.btrim(v_id) = '' OR pg_catalog.length(v_id) > 512 OR v_id <> pg_catalog.btrim(v_id) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_TX_ID: Transaction ID % is malformed', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_TX_ID: Duplicate transaction ID % in payload', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);

    IF v_elem ->> 'accountId' IS NOT NULL AND NOT ((v_elem ->> 'accountId') = ANY(v_snapshot_debt_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_TX_ACCOUNT: Transaction % references unknown debt account %', v_id, v_elem ->> 'accountId' USING ERRCODE = '23503';
    END IF;
    IF v_elem ->> 'cashAccountId' IS NOT NULL AND NOT ((v_elem ->> 'cashAccountId') = ANY(v_snapshot_cash_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_TX_CASH_ACCOUNT: Transaction % references unknown cash account %', v_id, v_elem ->> 'cashAccountId' USING ERRCODE = '23503';
    END IF;
    IF v_elem ->> 'toCashAccountId' IS NOT NULL AND NOT ((v_elem ->> 'toCashAccountId') = ANY(v_snapshot_cash_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_TX_TO_CASH_ACCOUNT: Transaction % references unknown destination cash account %', v_id, v_elem ->> 'toCashAccountId' USING ERRCODE = '23503';
    END IF;
    IF v_elem ->> 'savingsGoalId' IS NOT NULL AND NOT ((v_elem ->> 'savingsGoalId') = ANY(v_snapshot_goal_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_TX_GOAL: Transaction % references unknown savings goal %', v_id, v_elem ->> 'savingsGoalId' USING ERRCODE = '23503';
    END IF;
    IF v_elem ->> 'category' NOT IN (
      'purchase','subscription','utilities','interest','fee','annual_fee',
      'interest_adjustment','balance_adjustment','payment','refund','credit_adjustment',
      'debit_bill','debit_spending',
      'transfer','cash_deposit','cash_withdrawal','goal_contribution','goal_withdrawal'
    ) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_TX_CATEGORY: Transaction category % is invalid', v_elem ->> 'category' USING ERRCODE = '22023';
    END IF;
    v_minor_units := (v_elem -> 'amount' ->> 'minorUnits')::bigint;
    IF v_minor_units IS NULL OR v_minor_units < 0 OR pg_catalog.abs(v_minor_units) > 9007199254740991 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_TX_AMOUNT: Transaction % amount must be non-negative safe integer', v_id USING ERRCODE = '22023';
    END IF;
    IF v_elem -> 'amount' ->> 'currency' IS DISTINCT FROM v_auth.r_currency THEN
      RAISE EXCEPTION 'RESTORE_CURRENCY_MISMATCH: Transaction % currency differs from %', v_id, v_auth.r_currency USING ERRCODE = '22023';
    END IF;
    FOR v_item_currency IN SELECT * FROM pg_catalog.unnest(ARRAY['principalAmount','interestAmount','escrowAmount','feeAmount'])
    LOOP
      IF v_elem ? v_item_currency AND v_elem -> v_item_currency IS NOT NULL
         AND pg_catalog.jsonb_typeof(v_elem -> v_item_currency) = 'object' THEN
        v_minor_units := (v_elem -> v_item_currency ->> 'minorUnits')::bigint;
        IF v_minor_units IS NULL OR v_minor_units < 0 OR pg_catalog.abs(v_minor_units) > 9007199254740991 THEN
          RAISE EXCEPTION 'RESTORE_INVALID_ALLOCATION: Allocation % on transaction % must be non-negative safe integer', v_item_currency, v_id USING ERRCODE = '22023';
        END IF;
        IF v_elem -> v_item_currency ->> 'currency' IS DISTINCT FROM v_auth.r_currency THEN
          RAISE EXCEPTION 'RESTORE_CURRENCY_MISMATCH: Allocation currency on transaction % differs from %', v_id, v_auth.r_currency USING ERRCODE = '22023';
        END IF;
      END IF;
    END LOOP;
  END LOOP;
  v_snapshot_tx_ids := v_seen_ids;

  IF p_snapshot -> 'reconciliationAnchors' IS NULL
     OR pg_catalog.jsonb_typeof(p_snapshot -> 'reconciliationAnchors') <> 'array'
     OR pg_catalog.jsonb_array_length(p_snapshot -> 'reconciliationAnchors') > 100000 THEN
    RAISE EXCEPTION 'RESTORE_INVALID_ANCHORS: Missing or oversize reconciliationAnchors domain' USING ERRCODE = '22023';
  END IF;

  v_seen_ids := ARRAY[]::text[];
  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'reconciliationAnchors')
  LOOP
    v_id := v_elem ->> 'id';
    IF v_id IS NULL OR pg_catalog.btrim(v_id) = '' OR pg_catalog.length(v_id) > 512 OR v_id <> pg_catalog.btrim(v_id) THEN
      RAISE EXCEPTION 'RESTORE_INVALID_ANCHOR_ID: Anchor ID % is malformed', v_id USING ERRCODE = '22023';
    END IF;
    IF v_id = ANY(v_seen_ids) THEN
      RAISE EXCEPTION 'RESTORE_DUPLICATE_ANCHOR_ID: Duplicate anchor ID % in payload', v_id USING ERRCODE = '22023';
    END IF;
    v_seen_ids := array_append(v_seen_ids, v_id);

    IF NOT ((v_elem ->> 'accountId') = ANY(v_snapshot_debt_ids)) THEN
      RAISE EXCEPTION 'RESTORE_ORPHAN_ANCHOR_ACCOUNT: Anchor % references unknown debt account %', v_id, v_elem ->> 'accountId' USING ERRCODE = '23503';
    END IF;
    v_minor_units := (v_elem -> 'verifiedBalance' ->> 'minorUnits')::bigint;
    IF v_minor_units IS NULL OR pg_catalog.abs(v_minor_units) > 9007199254740991 THEN
      RAISE EXCEPTION 'RESTORE_INVALID_ANCHOR_BALANCE: Anchor % verifiedBalance must be safe integer', v_id USING ERRCODE = '22023';
    END IF;
    IF v_elem -> 'verifiedBalance' ->> 'currency' IS DISTINCT FROM v_auth.r_currency THEN
      RAISE EXCEPTION 'RESTORE_CURRENCY_MISMATCH: Anchor % currency differs from %', v_id, v_auth.r_currency USING ERRCODE = '22023';
    END IF;
    IF v_elem ? 'createdAdjustmentId' AND v_elem ->> 'createdAdjustmentId' IS NOT NULL THEN
      v_id := v_elem ->> 'createdAdjustmentId';
      IF NOT (v_id = ANY(v_snapshot_tx_ids)) THEN
        RAISE EXCEPTION 'RESTORE_ORPHAN_ANCHOR_ADJUSTMENT: Anchor references nonexistent adjustment transaction %', v_id USING ERRCODE = '23503';
      END IF;
    END IF;
    IF v_elem ? 'coveredTransactionIds' AND v_elem -> 'coveredTransactionIds' IS NOT NULL THEN
      IF pg_catalog.jsonb_array_length(v_elem -> 'coveredTransactionIds') > 0 THEN
        RAISE EXCEPTION 'RESTORE_UNSUPPORTED_COVERAGE: Non-empty coveredTransactionIds is unsupported in restore v1'
          USING ERRCODE = '0A000';
      END IF;
    END IF;
  END LOOP;

  IF p_mode = 'merge' THEN
    v_resolved_snapshot := v_current_snapshot.r_snapshot;
    v_conflict_key := 'onboardingData:' || v_auth.r_actor::text;
    v_old := (v_original_snapshot -> 'onboardingData') - 'debts'::text;
    v_elem := (v_current_snapshot.r_snapshot -> 'onboardingData') - 'debts'::text;
    v_settings_conflict := v_old IS DISTINCT FROM v_elem;
    v_is_accepted := v_conflict_key = ANY(p_accepted_conflict_ids);
    v_is_kept := v_conflict_key = ANY(p_kept_current_conflict_ids);
    IF v_settings_conflict THEN
      IF v_is_accepted = v_is_kept THEN
        RAISE EXCEPTION 'RESTORE_CONFLICT_CHOICE_REQUIRED: %', v_conflict_key USING ERRCODE = '22023';
      END IF;
      v_resolved_onboarding := CASE WHEN v_is_accepted
        THEN v_original_snapshot -> 'onboardingData'
        ELSE v_current_snapshot.r_snapshot -> 'onboardingData' END;
    ELSE
      IF v_is_accepted OR v_is_kept THEN
        RAISE EXCEPTION 'RESTORE_INVALID_CONFLICT: Settings key is not a changed conflict' USING ERRCODE = '22023';
      END IF;
      v_resolved_onboarding := v_current_snapshot.r_snapshot -> 'onboardingData';
    END IF;
    v_resolved_onboarding := pg_catalog.jsonb_set(
      v_resolved_onboarding,
      ARRAY['debts'],
      v_current_snapshot.r_snapshot -> 'onboardingData' -> 'debts',
      false
    );
    v_resolved_snapshot := pg_catalog.jsonb_set(v_resolved_snapshot, ARRAY['onboardingData'], v_resolved_onboarding, false);

    FOREACH v_domain IN ARRAY ARRAY['debts','cashAccounts','savingsGoals','recurringBills','transactions','reconciliationAnchors'] LOOP
      IF v_domain = 'debts' THEN
        v_current_rows := v_current_snapshot.r_snapshot -> 'onboardingData' -> 'debts';
        v_import_rows := v_original_snapshot -> 'onboardingData' -> 'debts';
      ELSE
        v_current_rows := COALESCE(v_current_snapshot.r_snapshot -> v_domain, '[]'::jsonb);
        v_import_rows := COALESCE(v_original_snapshot -> v_domain, '[]'::jsonb);
      END IF;
      v_conflict_key := NULL;
      WITH baseline_rows AS MATERIALIZED (
        SELECT source_item.value, source_item.ordinality FROM pg_catalog.jsonb_array_elements(v_current_rows)
          WITH ORDINALITY AS source_item(value, ordinality)
      ), imported_rows AS MATERIALIZED (
        SELECT source_item.value, source_item.ordinality FROM pg_catalog.jsonb_array_elements(v_import_rows)
          WITH ORDINALITY AS source_item(value, ordinality)
      ), choice_errors AS (
        SELECT v_domain || ':' || (baseline.value ->> 'id') AS conflict_key,
               imported.value IS NOT NULL AND imported.value IS DISTINCT FROM baseline.value AS is_conflict
        FROM baseline_rows AS baseline
        LEFT JOIN imported_rows AS imported ON imported.value ->> 'id' = baseline.value ->> 'id'
      )
      SELECT conflict_key INTO v_conflict_key
      FROM choice_errors
      WHERE (is_conflict AND
             ((conflict_key = ANY(p_accepted_conflict_ids)) = (conflict_key = ANY(p_kept_current_conflict_ids))))
         OR (NOT is_conflict AND
             (conflict_key = ANY(p_accepted_conflict_ids) OR conflict_key = ANY(p_kept_current_conflict_ids)))
      LIMIT 1;
      IF v_conflict_key IS NOT NULL THEN
        IF v_conflict_key = ANY(p_accepted_conflict_ids) OR v_conflict_key = ANY(p_kept_current_conflict_ids) THEN
          RAISE EXCEPTION 'RESTORE_INVALID_CONFLICT: Key is not a changed conflict: %', v_conflict_key USING ERRCODE = '22023';
        END IF;
        RAISE EXCEPTION 'RESTORE_CONFLICT_CHOICE_REQUIRED: %', v_conflict_key USING ERRCODE = '22023';
      END IF;

      v_conflict_key := NULL;
      WITH baseline_rows AS MATERIALIZED (
        SELECT source_item.value FROM pg_catalog.jsonb_array_elements(v_current_rows) AS source_item(value)
      ), imported_rows AS MATERIALIZED (
        SELECT source_item.value, source_item.ordinality FROM pg_catalog.jsonb_array_elements(v_import_rows)
          WITH ORDINALITY AS source_item(value, ordinality)
      )
      SELECT v_domain || ':' || (imported.value ->> 'id') INTO v_conflict_key
      FROM imported_rows AS imported
      WHERE NOT EXISTS (SELECT 1 FROM baseline_rows AS baseline WHERE baseline.value ->> 'id' = imported.value ->> 'id')
        AND ((v_domain || ':' || (imported.value ->> 'id')) = ANY(p_accepted_conflict_ids)
             OR (v_domain || ':' || (imported.value ->> 'id')) = ANY(p_kept_current_conflict_ids))
      ORDER BY imported.ordinality
      LIMIT 1;
      IF v_conflict_key IS NOT NULL THEN
        RAISE EXCEPTION 'RESTORE_INVALID_CONFLICT: Key is not a changed conflict: %', v_conflict_key USING ERRCODE = '22023';
      END IF;

      WITH baseline_rows AS MATERIALIZED (
        SELECT source_item.value, source_item.ordinality FROM pg_catalog.jsonb_array_elements(v_current_rows)
          WITH ORDINALITY AS source_item(value, ordinality)
      ), imported_rows AS MATERIALIZED (
        SELECT source_item.value, source_item.ordinality FROM pg_catalog.jsonb_array_elements(v_import_rows)
          WITH ORDINALITY AS source_item(value, ordinality)
      ), resolved_rows AS (
        SELECT CASE WHEN imported.value IS NOT NULL
                         AND imported.value IS DISTINCT FROM baseline.value
                         AND (v_domain || ':' || (baseline.value ->> 'id')) = ANY(p_accepted_conflict_ids)
                    THEN imported.value ELSE baseline.value END AS value,
               0 AS source_order,
               baseline.ordinality AS row_order
        FROM baseline_rows AS baseline
        LEFT JOIN imported_rows AS imported ON imported.value ->> 'id' = baseline.value ->> 'id'
        UNION ALL
        SELECT imported.value, 1 AS source_order, imported.ordinality AS row_order
        FROM imported_rows AS imported
        WHERE NOT EXISTS (SELECT 1 FROM baseline_rows AS baseline WHERE baseline.value ->> 'id' = imported.value ->> 'id')
      )
      SELECT COALESCE(pg_catalog.jsonb_agg(value ORDER BY source_order, row_order), '[]'::jsonb)
      INTO v_resolved_rows
      FROM resolved_rows;

      IF v_domain = 'debts' THEN
        v_resolved_snapshot := pg_catalog.jsonb_set(v_resolved_snapshot, ARRAY['onboardingData','debts'], v_resolved_rows, false);
      ELSE
        v_resolved_snapshot := pg_catalog.jsonb_set(v_resolved_snapshot, ARRAY[v_domain], v_resolved_rows, true);
      END IF;
    END LOOP;

    WITH baseline_rows AS MATERIALIZED (
      SELECT 'debts'::text AS domain, source_item.value FROM pg_catalog.jsonb_array_elements(v_current_snapshot.r_snapshot -> 'onboardingData' -> 'debts') AS source_item(value)
      UNION ALL SELECT 'cashAccounts', source_item.value FROM pg_catalog.jsonb_array_elements(COALESCE(v_current_snapshot.r_snapshot -> 'cashAccounts', '[]'::jsonb)) AS source_item(value)
      UNION ALL SELECT 'savingsGoals', source_item.value FROM pg_catalog.jsonb_array_elements(COALESCE(v_current_snapshot.r_snapshot -> 'savingsGoals', '[]'::jsonb)) AS source_item(value)
      UNION ALL SELECT 'recurringBills', source_item.value FROM pg_catalog.jsonb_array_elements(v_current_snapshot.r_snapshot -> 'recurringBills') AS source_item(value)
      UNION ALL SELECT 'transactions', source_item.value FROM pg_catalog.jsonb_array_elements(v_current_snapshot.r_snapshot -> 'transactions') AS source_item(value)
      UNION ALL SELECT 'reconciliationAnchors', source_item.value FROM pg_catalog.jsonb_array_elements(v_current_snapshot.r_snapshot -> 'reconciliationAnchors') AS source_item(value)
    ), imported_rows AS MATERIALIZED (
      SELECT 'debts'::text AS domain, source_item.value FROM pg_catalog.jsonb_array_elements(v_original_snapshot -> 'onboardingData' -> 'debts') AS source_item(value)
      UNION ALL SELECT 'cashAccounts', source_item.value FROM pg_catalog.jsonb_array_elements(COALESCE(v_original_snapshot -> 'cashAccounts', '[]'::jsonb)) AS source_item(value)
      UNION ALL SELECT 'savingsGoals', source_item.value FROM pg_catalog.jsonb_array_elements(COALESCE(v_original_snapshot -> 'savingsGoals', '[]'::jsonb)) AS source_item(value)
      UNION ALL SELECT 'recurringBills', source_item.value FROM pg_catalog.jsonb_array_elements(v_original_snapshot -> 'recurringBills') AS source_item(value)
      UNION ALL SELECT 'transactions', source_item.value FROM pg_catalog.jsonb_array_elements(v_original_snapshot -> 'transactions') AS source_item(value)
      UNION ALL SELECT 'reconciliationAnchors', source_item.value FROM pg_catalog.jsonb_array_elements(v_original_snapshot -> 'reconciliationAnchors') AS source_item(value)
    ), valid_conflicts AS (
      SELECT baseline.domain || ':' || (baseline.value ->> 'id') AS conflict_key
      FROM baseline_rows AS baseline
      JOIN imported_rows AS imported
        ON imported.domain = baseline.domain AND imported.value ->> 'id' = baseline.value ->> 'id'
      WHERE imported.value IS DISTINCT FROM baseline.value
      UNION ALL
      SELECT 'onboardingData:' || v_auth.r_actor::text WHERE v_settings_conflict
    ), choices AS (
      SELECT choice.key FROM pg_catalog.unnest(p_accepted_conflict_ids || p_kept_current_conflict_ids) AS choice(key)
    )
    SELECT choice.key INTO v_conflict_key
    FROM choices AS choice
    WHERE NOT EXISTS (SELECT 1 FROM valid_conflicts AS valid WHERE valid.conflict_key = choice.key)
    LIMIT 1;
    IF v_conflict_key IS NOT NULL THEN
      RAISE EXCEPTION 'RESTORE_INVALID_CONFLICT: Key is not a changed import/baseline conflict: %', v_conflict_key USING ERRCODE = '22023';
    END IF;
    p_snapshot := v_resolved_snapshot;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts') AS item(value)
    JOIN public.debtfree_deleted_debt_ids AS tombstone
      ON tombstone.id = (item.value ->> 'id')::uuid
    WHERE tombstone.household_id = p_household_id
  ) THEN
    RAISE EXCEPTION 'RESTORE_TOMBSTONED_DEBT_ID: A deleted debt identity cannot be restored'
      USING ERRCODE = '23505';
  END IF;

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality, item.value ->> 'id' AS old_id,
           CASE WHEN EXISTS (
             SELECT 1 FROM public.debts AS owned
             WHERE owned.id = (item.value ->> 'id')::uuid AND owned.household_id = p_household_id
           ) THEN item.value ->> 'id' ELSE pg_catalog.gen_random_uuid()::text END AS new_id
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts')
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false)
           ORDER BY ordinality), '[]'::jsonb),
         COALESCE(pg_catalog.jsonb_object_agg(old_id, new_id), '{}'::jsonb),
         COALESCE(pg_catalog.array_agg(new_id ORDER BY ordinality), ARRAY[]::text[])
  INTO v_remapped_array, v_debt_id_map, v_snapshot_debt_ids
  FROM incoming;
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['onboardingData','debts'], v_remapped_array, false);

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality, item.value ->> 'id' AS old_id,
           CASE WHEN EXISTS (
             SELECT 1 FROM public.cash_accounts AS owned
             WHERE owned.id = (item.value ->> 'id')::uuid AND owned.household_id = p_household_id
           ) THEN item.value ->> 'id' ELSE pg_catalog.gen_random_uuid()::text END AS new_id
    FROM pg_catalog.jsonb_array_elements(COALESCE(p_snapshot -> 'cashAccounts', '[]'::jsonb))
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false)
           ORDER BY ordinality), '[]'::jsonb),
         COALESCE(pg_catalog.jsonb_object_agg(old_id, new_id), '{}'::jsonb)
  INTO v_remapped_array, v_cash_id_map
  FROM incoming;
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['cashAccounts'], v_remapped_array, true);

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality, item.value ->> 'id' AS old_id,
           CASE WHEN EXISTS (
             SELECT 1 FROM public.savings_goals AS owned
             WHERE owned.id = (item.value ->> 'id')::uuid AND owned.household_id = p_household_id
           ) THEN item.value ->> 'id' ELSE pg_catalog.gen_random_uuid()::text END AS new_id
    FROM pg_catalog.jsonb_array_elements(COALESCE(p_snapshot -> 'savingsGoals', '[]'::jsonb))
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           CASE WHEN COALESCE(value ->> 'linkedCashAccountId', value ->> 'linked_cash_account_id') IS NULL THEN
             pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false)
           ELSE
             pg_catalog.jsonb_set(
               pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false),
               ARRAY['linkedCashAccountId'],
               pg_catalog.to_jsonb(v_cash_id_map ->> COALESCE(value ->> 'linkedCashAccountId', value ->> 'linked_cash_account_id')),
               true
             )
           END
           ORDER BY ordinality), '[]'::jsonb),
         COALESCE(pg_catalog.jsonb_object_agg(old_id, new_id), '{}'::jsonb)
  INTO v_remapped_array, v_goal_id_map
  FROM incoming;
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['savingsGoals'], v_remapped_array, true);

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality, item.value ->> 'id' AS old_id,
           CASE
             WHEN EXISTS (
               SELECT 1 FROM public.debtfree_deleted_bill_ids AS retired
               WHERE retired.household_id = p_household_id AND retired.bill_id = item.value ->> 'id'
             ) THEN pg_catalog.gen_random_uuid()::text
             WHEN EXISTS (
               SELECT 1 FROM public.recurring_bills AS owned
               WHERE owned.id = (item.value ->> 'id') AND owned.household_id = p_household_id
             ) THEN item.value ->> 'id'
             ELSE pg_catalog.gen_random_uuid()::text
           END AS new_id
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'recurringBills')
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           CASE WHEN value ->> 'creditAccountId' IS NULL THEN
             pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false)
           ELSE
             pg_catalog.jsonb_set(
               pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false),
               ARRAY['creditAccountId'],
               pg_catalog.to_jsonb(v_debt_id_map ->> (value ->> 'creditAccountId')),
               false
             )
           END
           ORDER BY ordinality), '[]'::jsonb),
         COALESCE(pg_catalog.jsonb_object_agg(old_id, new_id), '{}'::jsonb)
  INTO v_remapped_bills, v_bill_id_map
  FROM incoming;

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality, item.value ->> 'id' AS old_id,
           CASE
             WHEN item.value ->> 'category' = 'annual_fee'
               AND item.value ->> 'accountId' IS NOT NULL
               AND item.value ->> 'appliesToDate' IS NOT NULL
               AND item.value ->> 'id' = 'annual-fee:' || (item.value ->> 'accountId') || ':' || (item.value ->> 'appliesToDate')
             THEN 'annual-fee:' || (v_debt_id_map ->> (item.value ->> 'accountId')) || ':' || (item.value ->> 'appliesToDate')
             WHEN EXISTS (
               SELECT 1 FROM public.transactions AS owned
               WHERE owned.id = (item.value ->> 'id') AND owned.household_id = p_household_id
             ) THEN item.value ->> 'id'
             ELSE pg_catalog.gen_random_uuid()::text
           END AS new_id
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions')
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           (
             pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false)
             || CASE WHEN value ->> 'accountId' IS NOT NULL THEN pg_catalog.jsonb_build_object('accountId', v_debt_id_map ->> (value ->> 'accountId')) ELSE '{}'::jsonb END
             || CASE WHEN value ->> 'cashAccountId' IS NOT NULL THEN pg_catalog.jsonb_build_object('cashAccountId', v_cash_id_map ->> (value ->> 'cashAccountId')) ELSE '{}'::jsonb END
             || CASE WHEN value ->> 'toCashAccountId' IS NOT NULL THEN pg_catalog.jsonb_build_object('toCashAccountId', v_cash_id_map ->> (value ->> 'toCashAccountId')) ELSE '{}'::jsonb END
             || CASE WHEN value ->> 'savingsGoalId' IS NOT NULL THEN pg_catalog.jsonb_build_object('savingsGoalId', v_goal_id_map ->> (value ->> 'savingsGoalId')) ELSE '{}'::jsonb END
           )
           ORDER BY ordinality), '[]'::jsonb),
         COALESCE(pg_catalog.jsonb_object_agg(old_id, new_id), '{}'::jsonb),
         COALESCE(pg_catalog.array_agg(new_id ORDER BY ordinality), ARRAY[]::text[])
  INTO v_remapped_array, v_tx_id_map, v_snapshot_tx_ids
  FROM incoming;
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['transactions'], v_remapped_array, false);

  WITH incoming AS MATERIALIZED (
    SELECT item.value, item.ordinality,
           CASE WHEN EXISTS (
             SELECT 1 FROM public.reconciliation_anchors AS owned
             WHERE owned.id = (item.value ->> 'id') AND owned.household_id = p_household_id
           ) THEN item.value ->> 'id' ELSE pg_catalog.gen_random_uuid()::text END AS new_id
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'reconciliationAnchors')
      WITH ORDINALITY AS item(value, ordinality)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
           CASE WHEN value ->> 'createdAdjustmentId' IS NULL THEN
             pg_catalog.jsonb_set(
               pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false),
               ARRAY['accountId'],
               pg_catalog.to_jsonb(v_debt_id_map ->> (value ->> 'accountId')),
               false
             )
           ELSE
             pg_catalog.jsonb_set(
               pg_catalog.jsonb_set(
                 pg_catalog.jsonb_set(value, ARRAY['id'], pg_catalog.to_jsonb(new_id), false),
                 ARRAY['accountId'],
                 pg_catalog.to_jsonb(v_debt_id_map ->> (value ->> 'accountId')),
                 false
               ),
               ARRAY['createdAdjustmentId'],
               pg_catalog.to_jsonb(v_tx_id_map ->> (value ->> 'createdAdjustmentId')),
               false
             )
           END
           ORDER BY ordinality), '[]'::jsonb)
  INTO v_remapped_array
  FROM incoming;
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['reconciliationAnchors'], v_remapped_array, false);

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions') AS tx(value)
    CROSS JOIN LATERAL pg_catalog.unnest(
      public.debtfree_bill_ids_for_transaction(tx.value ->> 'id', tx.value ->> 'memo')
    ) AS marker(bill_id)
    JOIN public.debtfree_deleted_bill_ids AS retired
      ON retired.household_id = p_household_id AND retired.bill_id = marker.bill_id
    WHERE NOT (v_bill_id_map ? marker.bill_id)
  ) THEN
    RAISE EXCEPTION 'RESTORE_RETIRED_BILL_REFERENCE: A retired bill reference has no imported bill identity'
      USING ERRCODE = '23505';
  END IF;

  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['recurringBills'], v_remapped_bills, false);
  v_original_tx_id_map := v_tx_id_map;

  FOR v_ref IN
    SELECT item.value ->> 'id' AS original_id
    FROM pg_catalog.jsonb_array_elements(v_current_request_identity -> 'snapshot' -> 'transactions') AS item(value)
  LOOP
    v_original_tx_id := v_ref.original_id;
    v_current_tx_id := v_tx_id_map ->> v_original_tx_id;
    v_final_tx_id := public.debtfree_rewrite_bill_transaction_id(v_original_tx_id, v_bill_id_map);
    IF v_final_tx_id = v_original_tx_id THEN
      v_final_tx_id := v_current_tx_id;
    END IF;
    v_final_tx_id_map := v_final_tx_id_map || pg_catalog.jsonb_build_object(v_original_tx_id, v_final_tx_id);
    v_tx_id_map := v_tx_id_map || pg_catalog.jsonb_build_object(v_original_tx_id, v_final_tx_id);
    IF v_current_tx_id IS DISTINCT FROM v_final_tx_id THEN
      v_rekeyed_tx_id_map := v_rekeyed_tx_id_map || pg_catalog.jsonb_build_object(v_current_tx_id, v_final_tx_id);
    END IF;
  END LOOP;

  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_set(
      pg_catalog.jsonb_set(item.value, ARRAY['id'],
        pg_catalog.to_jsonb(COALESCE(v_rekeyed_tx_id_map ->> (item.value ->> 'id'), item.value ->> 'id')), false),
      ARRAY['memo'],
      CASE WHEN item.value -> 'memo' IS NULL OR item.value -> 'memo' = 'null'::jsonb THEN item.value -> 'memo'
           ELSE pg_catalog.to_jsonb(public.debtfree_rewrite_bill_memo(item.value ->> 'memo', v_bill_id_map)) END,
      true
    ) ORDER BY item.ordinality
  ), '[]'::jsonb)
  INTO v_remapped_array
  FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions') WITH ORDINALITY AS item(value, ordinality);
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['transactions'], v_remapped_array, false);

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.jsonb_each_text(v_rekeyed_tx_id_map) AS remap(old_id, new_id)
    JOIN public.transactions AS occupied
      ON occupied.id = remap.new_id AND occupied.id <> remap.old_id
  ) THEN
    RAISE EXCEPTION 'RESTORE_BILL_REKEY_COLLISION: A transaction identity target is already occupied'
      USING ERRCODE = '23505';
  END IF;

  PERFORM pg_catalog.set_config('debtfree.restore_importing', 'on', true);
  UPDATE public.transactions AS current_tx
  SET id = remap.new_id,
      memo = public.debtfree_rewrite_bill_memo(current_tx.memo, v_bill_id_map)
  FROM pg_catalog.jsonb_each_text(v_original_tx_id_map) AS selected(original_id, current_id)
  JOIN pg_catalog.jsonb_each_text(v_rekeyed_tx_id_map) AS remap(old_id, new_id)
    ON remap.old_id = selected.current_id
  WHERE current_tx.household_id = p_household_id
    AND current_tx.id = selected.current_id
    AND (current_tx.id IS DISTINCT FROM remap.new_id
         OR current_tx.memo IS DISTINCT FROM public.debtfree_rewrite_bill_memo(current_tx.memo, v_bill_id_map));
  PERFORM pg_catalog.set_config('debtfree.restore_importing', 'off', true);

  UPDATE public.reconciliation_anchors AS anchor
  SET created_adjustment_id = remap.new_id
  FROM pg_catalog.jsonb_each_text(v_rekeyed_tx_id_map) AS remap(old_id, new_id)
  WHERE anchor.household_id = p_household_id AND anchor.created_adjustment_id = remap.old_id;

  SELECT COALESCE(pg_catalog.jsonb_agg(
    CASE WHEN item.value ->> 'createdAdjustmentId' IS NULL THEN item.value
         ELSE pg_catalog.jsonb_set(item.value, ARRAY['createdAdjustmentId'],
           pg_catalog.to_jsonb(COALESCE(v_rekeyed_tx_id_map ->> (item.value ->> 'createdAdjustmentId'),
                                      item.value ->> 'createdAdjustmentId')), false)
    END ORDER BY item.ordinality
  ), '[]'::jsonb)
  INTO v_remapped_array
  FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'reconciliationAnchors') WITH ORDINALITY AS item(value, ordinality);
  p_snapshot := pg_catalog.jsonb_set(p_snapshot, ARRAY['reconciliationAnchors'], v_remapped_array, false);

  IF p_mode = 'merge' THEN
    DELETE FROM public.recurring_bills AS current_bill
    USING pg_catalog.jsonb_each_text(v_bill_id_map) AS remap(old_id, new_id)
    WHERE current_bill.household_id = p_household_id
      AND current_bill.id = remap.old_id
      AND remap.old_id IS DISTINCT FROM remap.new_id
      AND EXISTS (
        SELECT 1 FROM public.debtfree_deleted_bill_ids AS retired
        WHERE retired.household_id = p_household_id AND retired.bill_id = remap.old_id
      );
  END IF;

  IF p_mode = 'replace' THEN
    DELETE FROM public.transactions AS t
    WHERE t.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions') elem
        WHERE elem ->> 'id' = t.id
      );
    DELETE FROM public.reconciliation_anchors AS a
    WHERE a.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'reconciliationAnchors') elem
        WHERE elem ->> 'id' = a.id
      );
    DELETE FROM public.recurring_bills AS b
    WHERE b.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'recurringBills') elem
        WHERE elem ->> 'id' = b.id
      );
    DELETE FROM public.savings_goals AS g
    WHERE g.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'savingsGoals') elem
        WHERE (elem ->> 'id')::uuid = g.id
      );
    DELETE FROM public.cash_accounts AS c
    WHERE c.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'cashAccounts') elem
        WHERE (elem ->> 'id')::uuid = c.id
      );
    DELETE FROM public.debts AS d
    WHERE d.household_id = p_household_id
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts') elem
        WHERE (elem ->> 'id')::uuid = d.id
      );
  END IF;

  v_elem := p_snapshot -> 'onboardingData';
  FOREACH v_k IN ARRAY v_allowed_hs_keys LOOP
    IF v_elem ? v_k AND v_elem -> v_k IS NOT NULL THEN
      v_next_household_settings := v_next_household_settings || pg_catalog.jsonb_build_object(v_k, v_elem -> v_k);
    END IF;
  END LOOP;
  IF (v_next_household_settings ? 'primaryIncomeName')
     AND NULLIF(pg_catalog.btrim(COALESCE(v_next_household_settings ->> 'primaryIncomeName', '')), '') IS NULL THEN
    v_next_household_settings := v_next_household_settings - 'primaryIncomeName';
  END IF;

  v_next_household_name := COALESCE(
    NULLIF(pg_catalog.btrim(COALESCE(v_next_household_settings ->> 'householdName', '')), ''),
    v_auth.r_household_name
  );
  v_next_household_settings := v_next_household_settings || pg_catalog.jsonb_build_object(
    'householdId', p_household_id,
    'householdName', v_next_household_name,
    'currencyCode', v_auth.r_currency
  );

  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'debtPaymentSplitPlansByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_debt_id_map ->> plan.key, plan.key), plan.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'debtPaymentSplitPlansByDebtId') AS plan(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, '{debtPaymentSplitPlansByDebtId}', v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'billPaymentSplitPlansByBillId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_bill_id_map ->> plan.key, plan.key), plan.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'billPaymentSplitPlansByBillId') AS plan(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, '{billPaymentSplitPlansByBillId}', v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'loanBillPairingByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(
      COALESCE(v_debt_id_map ->> pair.key, pair.key),
      CASE WHEN pg_catalog.jsonb_typeof(pair.value) = 'object' AND pair.value ? 'billId'
           THEN pg_catalog.jsonb_set(pair.value, ARRAY['billId'],
             pg_catalog.to_jsonb(COALESCE(v_bill_id_map ->> (pair.value ->> 'billId'), pair.value ->> 'billId')), false)
           ELSE pair.value END
    ), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'loanBillPairingByDebtId') AS pair(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['loanBillPairingByDebtId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'recurringBillCategoryLabelByBillId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_bill_id_map ->> label.key, label.key), label.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'recurringBillCategoryLabelByBillId') AS label(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['recurringBillCategoryLabelByBillId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'obligationSchedules') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(
      CASE
        WHEN pg_catalog.left(schedule.key, 5) = 'debt:' THEN 'debt:' || COALESCE(v_debt_id_map ->> pg_catalog.substr(schedule.key, 6), pg_catalog.substr(schedule.key, 6))
        WHEN pg_catalog.left(schedule.key, 5) = 'bill:' THEN 'bill:' || COALESCE(v_bill_id_map ->> pg_catalog.substr(schedule.key, 6), pg_catalog.substr(schedule.key, 6))
        ELSE schedule.key
      END, schedule.value
    ), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'obligationSchedules') AS schedule(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['obligationSchedules'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'mortgageEscrowByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_debt_id_map ->> setting.key, setting.key), setting.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'mortgageEscrowByDebtId') AS setting(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['mortgageEscrowByDebtId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'mortgageExtraPaymentByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_debt_id_map ->> setting.key, setting.key), setting.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'mortgageExtraPaymentByDebtId') AS setting(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['mortgageExtraPaymentByDebtId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'promoTermsByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_debt_id_map ->> setting.key, setting.key), setting.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'promoTermsByDebtId') AS setting(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['promoTermsByDebtId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'minimumModeByDebtId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_debt_id_map ->> setting.key, setting.key), setting.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'minimumModeByDebtId') AS setting(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['minimumModeByDebtId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'irregularBillScheduleByBillId') = 'object' THEN
    SELECT COALESCE(pg_catalog.jsonb_object_agg(COALESCE(v_bill_id_map ->> setting.key, setting.key), setting.value), '{}'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_each(v_next_household_settings -> 'irregularBillScheduleByBillId') AS setting(key, value);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['irregularBillScheduleByBillId'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'customPayoffOrder') = 'array' THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(COALESCE(v_debt_id_map ->> item.source_id, item.source_id)) ORDER BY item.ordinality), '[]'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_array_elements_text(v_next_household_settings -> 'customPayoffOrder')
      WITH ORDINALITY AS item(source_id, ordinality);
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, ARRAY['customPayoffOrder'], v_remapped_split_plans, true);
  END IF;
  IF pg_catalog.jsonb_typeof(v_next_household_settings -> 'archivedPaidOffDebtIds') = 'array' THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(mapped.debt_id) ORDER BY archived.ordinality), '[]'::jsonb)
    INTO v_remapped_split_plans
    FROM pg_catalog.jsonb_array_elements_text(v_next_household_settings -> 'archivedPaidOffDebtIds')
      WITH ORDINALITY AS archived(source_id, ordinality)
    CROSS JOIN LATERAL (SELECT COALESCE(v_debt_id_map ->> archived.source_id, archived.source_id) AS debt_id) AS mapped
    WHERE EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts') AS debt(value)
      WHERE debt.value ->> 'id' = mapped.debt_id
        AND (debt.value ->> 'balance')::numeric(18, 4) = 0
    );
    v_next_household_settings := pg_catalog.jsonb_set(v_next_household_settings, '{archivedPaidOffDebtIds}', v_remapped_split_plans, true);
  END IF;

  IF v_current_hs_revision >= 9223372036854775806 THEN
    RAISE EXCEPTION 'Household settings revision exhausted' USING ERRCODE = '22003';
  END IF;
  v_next_hs_revision := v_current_hs_revision + 1;

  IF v_next_household_name IS DISTINCT FROM v_auth.r_household_name THEN
    UPDATE public.households SET name = v_next_household_name WHERE id = p_household_id;
  END IF;

  UPDATE public.household_settings
  SET settings = v_next_household_settings,
      revision = v_next_hs_revision,
      updated_at = pg_catalog.now()
  WHERE household_id = p_household_id;

  PERFORM pg_catalog.set_config('debtfree.restore_importing', 'on', true);

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'onboardingData' -> 'debts')
  LOOP
    v_uuid := (v_elem ->> 'id')::uuid;
    v_debt_name := pg_catalog.btrim(v_elem ->> 'name');
    v_debt_category := v_elem ->> 'category';
    v_debt_balance := (v_elem ->> 'balance')::numeric(18, 4);
    v_debt_original := NULLIF(v_elem ->> 'originalBalance', '')::numeric(18, 4);
    v_debt_apr := (v_elem ->> 'apr')::numeric(6, 3);
    v_debt_min := (v_elem ->> 'minimumPayment')::numeric(18, 4);
    v_debt_due := NULLIF(v_elem ->> 'dueDay', '')::integer;
    v_debt_limit := NULLIF(v_elem ->> 'creditLimit', '')::numeric(18, 4);
    v_debt_annual_fee := NULLIF(v_elem ->> 'annualFeeAmount', '')::numeric(18, 4);
    v_debt_annual_fee_next_due := NULLIF(v_elem ->> 'annualFeeNextDueDate', '')::date;
    v_debt_created := (v_elem ->> 'createdAt')::timestamptz;

    SELECT EXISTS (
      SELECT 1 FROM public.debts WHERE id = v_uuid AND household_id = p_household_id
    ) INTO v_debt_exists;

    IF v_debt_exists THEN
      UPDATE public.debts SET
        name = v_debt_name, category = v_debt_category, balance = v_debt_balance,
        original_balance = v_debt_original, apr = v_debt_apr, minimum_payment = v_debt_min,
        due_day = v_debt_due, credit_limit = v_debt_limit,
        annual_fee_amount = v_debt_annual_fee, annual_fee_next_due_date = v_debt_annual_fee_next_due,
        updated_at = pg_catalog.now()
      WHERE id = v_uuid AND household_id = p_household_id;
    ELSE
      INSERT INTO public.debts (
        id, user_id, household_id, name, category, balance,
        original_balance, apr, minimum_payment, due_day, credit_limit,
        annual_fee_amount, annual_fee_next_due_date, created_at, updated_at, version
      ) VALUES (
        v_uuid, v_auth.r_actor, p_household_id, v_debt_name, v_debt_category, v_debt_balance,
        v_debt_original, v_debt_apr, v_debt_min, v_debt_due, v_debt_limit,
        v_debt_annual_fee, v_debt_annual_fee_next_due, v_debt_created, pg_catalog.now(), 1
      );
    END IF;
  END LOOP;

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(COALESCE(p_snapshot -> 'cashAccounts', '[]'::jsonb))
  LOOP
    v_uuid := (v_elem ->> 'id')::uuid;
    v_cash_name := pg_catalog.btrim(v_elem ->> 'name');
    v_cash_type := COALESCE(v_elem ->> 'accountType', v_elem ->> 'account_type');
    v_cash_bal := (v_elem ->> 'balance')::numeric(18, 4);
    v_cash_inst := NULLIF(pg_catalog.btrim(COALESCE(v_elem ->> 'institution', '')), '');
    v_cash_note := NULLIF(pg_catalog.btrim(COALESCE(v_elem ->> 'note', '')), '');
    v_cash_apy := NULLIF(v_elem ->> 'apy', '')::numeric(6, 3);
    v_cash_reconciled := NULLIF(COALESCE(v_elem ->> 'lastReconciledAt', v_elem ->> 'last_reconciled_at', ''), '')::timestamptz;
    v_cash_created := COALESCE(NULLIF(v_elem ->> 'createdAt', '')::timestamptz, pg_catalog.now());

    SELECT EXISTS (
      SELECT 1 FROM public.cash_accounts WHERE id = v_uuid AND household_id = p_household_id
    ) INTO v_cash_exists;

    IF v_cash_exists THEN
      UPDATE public.cash_accounts SET
        name = v_cash_name, account_type = v_cash_type, balance = v_cash_bal,
        institution = v_cash_inst, note = v_cash_note, apy = v_cash_apy,
        last_reconciled_at = v_cash_reconciled, updated_at = pg_catalog.now()
      WHERE id = v_uuid AND household_id = p_household_id;
    ELSE
      INSERT INTO public.cash_accounts (
        id, user_id, household_id, name, account_type, balance,
        institution, note, apy, last_reconciled_at, version, created_at, updated_at
      ) VALUES (
        v_uuid, v_auth.r_actor, p_household_id, v_cash_name, v_cash_type, v_cash_bal,
        v_cash_inst, v_cash_note, v_cash_apy, v_cash_reconciled, 1, v_cash_created, pg_catalog.now()
      );
    END IF;
  END LOOP;

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(COALESCE(p_snapshot -> 'savingsGoals', '[]'::jsonb))
  LOOP
    v_uuid := (v_elem ->> 'id')::uuid;
    v_goal_name := pg_catalog.btrim(v_elem ->> 'name');
    v_goal_cat := COALESCE(v_elem ->> 'category', 'custom');
    v_goal_target := COALESCE((v_elem ->> 'targetAmount')::numeric(18, 4), (v_elem ->> 'target_amount')::numeric(18, 4));
    v_goal_saved := COALESCE((v_elem ->> 'savedAmount')::numeric(18, 4), (v_elem ->> 'saved_amount')::numeric(18, 4), 0);
    v_goal_monthly := COALESCE((v_elem ->> 'monthlyContributionTarget')::numeric(18, 4), (v_elem ->> 'monthly_contribution_target')::numeric(18, 4), 0);
    v_goal_date := NULLIF(COALESCE(v_elem ->> 'targetDate', v_elem ->> 'target_date', ''), '')::date;
    v_goal_linked := NULLIF(COALESCE(v_elem ->> 'linkedCashAccountId', v_elem ->> 'linked_cash_account_id', ''), '')::uuid;
    v_goal_active := COALESCE((v_elem ->> 'active')::boolean, true);
    v_goal_created := COALESCE(NULLIF(v_elem ->> 'createdAt', '')::timestamptz, pg_catalog.now());

    SELECT EXISTS (
      SELECT 1 FROM public.savings_goals WHERE id = v_uuid AND household_id = p_household_id
    ) INTO v_goal_exists;

    IF v_goal_exists THEN
      UPDATE public.savings_goals SET
        name = v_goal_name, category = v_goal_cat, target_amount = v_goal_target,
        saved_amount = v_goal_saved, monthly_contribution_target = v_goal_monthly,
        target_date = v_goal_date, linked_cash_account_id = v_goal_linked,
        active = v_goal_active, updated_at = pg_catalog.now()
      WHERE id = v_uuid AND household_id = p_household_id;
    ELSE
      INSERT INTO public.savings_goals (
        id, user_id, household_id, name, category, target_amount, saved_amount,
        monthly_contribution_target, target_date, linked_cash_account_id, active,
        version, created_at, updated_at
      ) VALUES (
        v_uuid, v_auth.r_actor, p_household_id, v_goal_name, v_goal_cat, v_goal_target, v_goal_saved,
        v_goal_monthly, v_goal_date, v_goal_linked, v_goal_active,
        1, v_goal_created, pg_catalog.now()
      );
    END IF;
  END LOOP;

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'recurringBills')
  LOOP
    v_id := v_elem ->> 'id';
    v_bill_name := pg_catalog.btrim(v_elem ->> 'name');
    v_bill_cat := v_elem ->> 'category';
    v_minor_units := (v_elem -> 'amount' ->> 'minorUnits')::bigint;
    v_bill_amount := (v_minor_units::numeric / v_factor)::numeric(18, 4);
    v_bill_due := (v_elem ->> 'dueDay')::integer;
    v_bill_method := v_elem ->> 'paymentMethod';
    v_bill_credit_acct := NULLIF(v_elem ->> 'creditAccountId', '')::uuid;
    v_bill_autopost := COALESCE((v_elem ->> 'autoPost')::boolean, true);
    v_bill_active := COALESCE((v_elem ->> 'active')::boolean, true);
    v_bill_created := (v_elem ->> 'createdAt')::timestamptz;

    INSERT INTO public.recurring_bills (
      id, user_id, household_id, name, category, amount, due_day,
      payment_method, credit_account_id, auto_post, active, created_at, updated_at
    ) VALUES (
      v_id, v_auth.r_actor, p_household_id, v_bill_name, v_bill_cat, v_bill_amount, v_bill_due,
      v_bill_method, v_bill_credit_acct, v_bill_autopost, v_bill_active, v_bill_created, pg_catalog.now()
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, category = EXCLUDED.category, amount = EXCLUDED.amount,
      due_day = EXCLUDED.due_day, payment_method = EXCLUDED.payment_method,
      credit_account_id = EXCLUDED.credit_account_id, auto_post = EXCLUDED.auto_post,
      active = EXCLUDED.active, updated_at = pg_catalog.now()
    WHERE recurring_bills.household_id = p_household_id;
  END LOOP;

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'transactions')
  LOOP
    v_id := v_elem ->> 'id';
    v_tx_acct := NULLIF(v_elem ->> 'accountId', '')::uuid;
    v_tx_cash_acct := NULLIF(v_elem ->> 'cashAccountId', '')::uuid;
    v_tx_to_cash_acct := NULLIF(v_elem ->> 'toCashAccountId', '')::uuid;
    v_tx_goal_id := NULLIF(v_elem ->> 'savingsGoalId', '')::uuid;
    v_tx_date := (v_elem ->> 'date')::date;
    v_tx_applies := NULLIF(v_elem ->> 'appliesToDate', '')::date;
    v_minor_units := (v_elem -> 'amount' ->> 'minorUnits')::bigint;
    v_tx_amount := (v_minor_units::numeric / v_factor)::numeric(18, 4);
    v_tx_cat := v_elem ->> 'category';
    v_tx_payee := pg_catalog.btrim(v_elem ->> 'payee');
    v_tx_memo := NULLIF(pg_catalog.btrim(v_elem ->> 'memo'), '');
    v_purchase_tag := NULLIF(pg_catalog.btrim(CASE WHEN v_elem ? 'purchaseTag'
      THEN v_elem ->> 'purchaseTag' ELSE v_elem ->> 'purchase_tag' END), '');
  IF v_purchase_tag IS NOT NULL AND v_purchase_tag NOT IN ('groceries', 'shopping') THEN
    RAISE EXCEPTION 'Invalid purchase tag' USING ERRCODE = '22023';
  END IF;
  IF v_purchase_tag IS NOT NULL AND (
    COALESCE(v_tx_memo, '') ~* '\[bill:[^\]]+\]'
    OR NOT ((v_tx_cat = 'debit_spending' AND v_tx_acct IS NULL)
      OR (v_tx_cat = 'purchase' AND v_tx_acct IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.debts WHERE id = v_tx_acct
          AND household_id = p_household_id AND category = 'Credit card'
      )))
  ) THEN
    RAISE EXCEPTION 'Purchase tag is only allowed on standalone debit spending or credit card purchases' USING ERRCODE = '22023';
  END IF;

    v_tx_source := COALESCE(v_elem ->> 'source', 'manual');
    v_tx_reconciled := COALESCE((v_elem ->> 'reconciled')::boolean, false);
    v_tx_created := (v_elem ->> 'createdAt')::timestamptz;
    v_tx_deleted := NULLIF(v_elem ->> 'deletedAt', '')::timestamptz;

    v_tx_principal := CASE WHEN v_elem ? 'principalAmount' AND v_elem -> 'principalAmount' IS NOT NULL
      AND pg_catalog.jsonb_typeof(v_elem -> 'principalAmount') = 'object'
      THEN ((v_elem -> 'principalAmount' ->> 'minorUnits')::bigint::numeric / v_factor)::numeric(18, 4) ELSE NULL END;
    v_tx_interest := CASE WHEN v_elem ? 'interestAmount' AND v_elem -> 'interestAmount' IS NOT NULL
      AND pg_catalog.jsonb_typeof(v_elem -> 'interestAmount') = 'object'
      THEN ((v_elem -> 'interestAmount' ->> 'minorUnits')::bigint::numeric / v_factor)::numeric(18, 4) ELSE NULL END;
    v_tx_escrow := CASE WHEN v_elem ? 'escrowAmount' AND v_elem -> 'escrowAmount' IS NOT NULL
      AND pg_catalog.jsonb_typeof(v_elem -> 'escrowAmount') = 'object'
      THEN ((v_elem -> 'escrowAmount' ->> 'minorUnits')::bigint::numeric / v_factor)::numeric(18, 4) ELSE NULL END;
    v_tx_fee := CASE WHEN v_elem ? 'feeAmount' AND v_elem -> 'feeAmount' IS NOT NULL
      AND pg_catalog.jsonb_typeof(v_elem -> 'feeAmount') = 'object'
      THEN ((v_elem -> 'feeAmount' ->> 'minorUnits')::bigint::numeric / v_factor)::numeric(18, 4) ELSE NULL END;

    INSERT INTO public.transactions (
      id, user_id, household_id, account_id, cash_account_id, to_cash_account_id, savings_goal_id,
      date, applies_to_date, amount, category, payee, memo, purchase_tag, source, reconciled,
      created_at, updated_at, deleted_at,
      principal_amount, interest_amount, escrow_amount, fee_amount
    ) VALUES (
      v_id, v_auth.r_actor, p_household_id, v_tx_acct, v_tx_cash_acct, v_tx_to_cash_acct, v_tx_goal_id,
      v_tx_date, v_tx_applies, v_tx_amount, v_tx_cat, v_tx_payee, v_tx_memo, v_purchase_tag, v_tx_source, v_tx_reconciled,
      v_tx_created, pg_catalog.now(), v_tx_deleted,
      v_tx_principal, v_tx_interest, v_tx_escrow, v_tx_fee
    )
    ON CONFLICT (id) DO UPDATE SET
      account_id = EXCLUDED.account_id,
      cash_account_id = EXCLUDED.cash_account_id,
      to_cash_account_id = EXCLUDED.to_cash_account_id,
      savings_goal_id = EXCLUDED.savings_goal_id,
      date = EXCLUDED.date, applies_to_date = EXCLUDED.applies_to_date,
      amount = EXCLUDED.amount, category = EXCLUDED.category,
      payee = EXCLUDED.payee, memo = EXCLUDED.memo,
      purchase_tag = CASE
        WHEN p_mode = 'merge' AND NOT (v_elem ? 'purchaseTag' OR v_elem ? 'purchase_tag') THEN
          CASE WHEN COALESCE(EXCLUDED.memo, '') !~* '\[bill:[^\]]+\]'
            AND ((EXCLUDED.category = 'debit_spending' AND EXCLUDED.account_id IS NULL)
              OR (EXCLUDED.category = 'purchase' AND EXCLUDED.account_id IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.debts WHERE id = EXCLUDED.account_id
                  AND household_id = p_household_id AND category = 'Credit card'
              ))) THEN transactions.purchase_tag ELSE NULL END
        ELSE EXCLUDED.purchase_tag
      END,
      source = EXCLUDED.source, reconciled = EXCLUDED.reconciled,
      updated_at = pg_catalog.now(), deleted_at = EXCLUDED.deleted_at,
      principal_amount = EXCLUDED.principal_amount, interest_amount = EXCLUDED.interest_amount,
      escrow_amount = EXCLUDED.escrow_amount, fee_amount = EXCLUDED.fee_amount
    WHERE transactions.household_id = p_household_id;
  END LOOP;

  PERFORM pg_catalog.set_config('debtfree.restore_importing', 'off', true);

  FOR v_elem IN SELECT * FROM pg_catalog.jsonb_array_elements(p_snapshot -> 'reconciliationAnchors')
  LOOP
    v_id := v_elem ->> 'id';
    v_anchor_acct := (v_elem ->> 'accountId')::uuid;
    v_anchor_date := (v_elem ->> 'asOfDate')::date;
    v_minor_units := (v_elem -> 'verifiedBalance' ->> 'minorUnits')::bigint;
    v_anchor_balance := (v_minor_units::numeric / v_factor)::numeric(18, 4);
    v_anchor_note := NULLIF(pg_catalog.btrim(v_elem ->> 'note'), '');
    v_anchor_adj := NULLIF(v_elem ->> 'createdAdjustmentId', '');
    v_anchor_created := (v_elem ->> 'createdAt')::timestamptz;

    INSERT INTO public.reconciliation_anchors (
      id, user_id, household_id, account_id, as_of_date, verified_balance,
      note, created_at, created_adjustment_id
    ) VALUES (
      v_id, v_auth.r_actor, p_household_id, v_anchor_acct, v_anchor_date, v_anchor_balance,
      v_anchor_note, v_anchor_created, v_anchor_adj
    )
    ON CONFLICT (id) DO UPDATE SET
      account_id = EXCLUDED.account_id, as_of_date = EXCLUDED.as_of_date,
      verified_balance = EXCLUDED.verified_balance, note = EXCLUDED.note,
      created_adjustment_id = EXCLUDED.created_adjustment_id
    WHERE reconciliation_anchors.household_id = p_household_id;
  END LOOP;

  SELECT * INTO v_final_snapshot
  FROM public.debtfree_internal_build_snapshot(
    v_auth.r_actor, p_household_id, v_next_household_name, v_auth.r_currency
  );

  INSERT INTO public.debtfree_restore_receipts (
    household_id, owner_user_id, operation_id, request_identity,
    client_payload_fingerprint, restored_snapshot, completed_at
  ) VALUES (
    p_household_id, v_auth.r_actor, p_operation_id, v_current_request_identity,
    p_payload_fingerprint, v_final_snapshot.r_snapshot, pg_catalog.now()
  );

  RETURN pg_catalog.jsonb_build_object(
    'operationId', p_operation_id,
    'payloadFingerprint', p_payload_fingerprint,
    'restoredSnapshot', v_final_snapshot.r_snapshot
  );
END;
$$;
