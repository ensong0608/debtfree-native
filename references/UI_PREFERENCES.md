# UI Preferences

> Historical decisions and superseded directions: [UI_PREFERENCES_ARCHIVE.md](UI_PREFERENCES_ARCHIVE.md).

## Theme, Visual Reference & Colors

- Current reference: **Fresh Refined + 10 Colors**. Support System/Light/Dark with local per-user accent; Indigo/Cobalt approved, Copper/Orchid not.
- Brand: Fresh Light `#49CC68` / `#F7F9F8`; After Dark `#090D14` / `#84FB7F`. Green=positive/reduction; red=increase/negative. Keep category/risk colors distinct; no pink brand surfaces.
- Budget colors: Debt Plan `#76DCB9`, Housing `#60A5FA`, Transportation `#F5C563`, Utilities `#2DD4BF`, Subscriptions `#A78BFA`, Insurance `#EC4899`, Recorded Purchases `#F08B78`, Other Bills `#94A3B8`. Known-category custom groups inherit color; others slate. No partial-name guessing or threshold recoloring.
- BitLess mark has no white canvas; green mark/neutral text; name on Home only.

## Typography & Buttons

- Montserrat; previews may call it a Proxima Nova stand-in, never licensed Proxima Nova. Match reference sizing/spacing, compact hierarchy, heavier headings/rails, smaller spaced currency symbols and prominent decimals.
- **Zero-Slop / Self-Evident UI:** Keep copy ruthlessly minimal—labels, numbers, and compact (`<= 2–4` word) status tags only; no explanatory paragraphs, tutorial/helper subtitles, filler descriptions under Settings rows or card headers, or coaching prose inside cards. Auto-hide empty cards instead of showing placeholder explanations, retain required estimate/status/unavailable cues strictly as compact tags, and mark validation-required fields `*`, including conditional ones. If a feature requires written explanation in the UI, simplify it or omit it.
- Pay uses brand fill with centered black text; Light Meadow Green `#22C55E`. Unpaid red; `Paid` bold.

## Navigation & Swipe Pager

- Tabs: Home, Accounts, Transactions, Budget, Progress; preserve approved icons/page presence; no selected-tab background. Use a single header `+` beside Settings for members who can edit. Accounts opens the unified account editor. Account details → Transactions opens a preselected transaction. Transactions → History offers Add Transaction, Bulk Add and Import Statement. Budget → Budget opens the category chooser. Keep the header clear on Home, Strategy, Scheduled, Expense, Forecast and Progress. No floating Add or bottom Add row. Keep inline shortcuts as text and retain numeric steppers.
- Card Layout Customization & Focus Mode: Auto-hide empty or zero-debt payoff cards; steady-press (~0.65s) any card on Home, Accounts, Budget, or Progress to lift and highlight only that card (`scale ~1.02` + accent border/shadow), drag-swap slots live, and release to auto-save immediately with zero editing bars, `Done`/`⋮`/`Hidden` chrome, or `"Hold & Drag"` copy (`Reset Card Layouts` in Settings restores default order). Persisted `Focus` has **2 options only** (`Debt` · `Debt & Assets`) in Onboarding and Settings (`FOCUS`, below `NOTIFICATIONS`); legacy `assets`-only values coerce to `all`.
- Sections: Accounts/Strategy; History/Scheduled (NEVER `Upcoming` tab in Transactions in any Focus mode); Budget/Expense/Forecast; Snapshot/Utilization/Milestones. Strategy under Accounts; Scheduled (with Subscriptions) under Transactions; Forecast (payday-window timeline labeled `Projected in minus out` with `Due before next payday` when applicable, no `Lowest Dip`/`Tight`/`Add Checking`) under Budget; consolidated recorded-actuals Snapshot under Progress.
- Modals, Date Pickers & Optional Labels: All bottom sheets and popup modals support animated swipe-down-to-dismiss with visible downward translation and backdrop fade. Every date field across the app uses an interactive `CalendarDatePickerModal` (never raw `YYYY-MM-DD` text inputs). Mark non-required fields and detail toggles `(Optional)`.
- Continuous side-by-side pager: left advances, right returns, adjacent page follows drag, underline tracks 1:1. Category drags scroll only; section selector underline only/no baseline. Preserve filter/sort/date/search/query across tabs. Pull-to-refresh below fixed header with normal pull and pull/release/refresh/updated feedback.

## Home

- Preserve composition/payoff hero. Greet `Hi, [name]` without date/time at initial open/background return only; no Edit Setup/Reload. Your accounts: accessible Cards & Loans / Home / Auto swipe carousel with pagination, not a dropdown.
- Conditional Upcoming precedes Payoff Strategy; show unsettled obligations within 14 days only. Full list: Transactions > Upcoming.
- Current Balance=active debt. Historical comparison includes paid-off accounts and entered originals. Show signed current-minus-reference change (including increases) as `Balance change` + direction; handle missing references; never call lifetime performance.

## Debt / Accounts / Strategy

- Filters: All, Credit Cards, Personal Loans, Auto, Home, Paid Off; always All, hide empty. All=active; Home=active mortgages; Paid Off=archived. Search fixed left/expands on tap; fade overflow. Sort beside first nonempty group in All (hide group balances), selected heading, or Archived · Paid Off; active total in hero.
- Stored IDs define account/bill identity; names display only. Mortgage/Auto and linked bills share identity/history; no synthetic checking. Cards open Overview/Transactions/Detail; no duplicate Accounts heading.
- Archive keeps history; existing $0 may be marked Paid, but new-zero/imported-history accounts are not auto-archived. Confirmed principal payment to zero may archive; reopening above zero restores active. Archived accounts stay out of active balances, utilization, payoff, budget debt, scheduled obligations.
- Detail terms edit inline; reconciliation stays in Account terms. Delete requires item-specific confirmation of permanent history loss and linked-bill/archive safeguards. Never infer principal from notes/totals or guess mortgage escrow.
- Add Account groups Account details (`Account type *` selecting Debt or Cash & Assets) + dynamic Card 2 (`Payment & Terms` vs `Account Details`); optional originals, limit, annual fee/renewal, escrow under More details; accessible type/due-day pickers and validation. Cash & Assets rows use tappable chevron cards opening Detail (`Reconcile`, `Edit`, `Delete`).
- Strategy: one extra amount (Monthly/One time). What-if starts applied; X restores/closes. No slider helper; center preview actions. Monthly changes only on explicit save; one-time applies once before minimums/rollover resume. Show allocation/rollover.
- Compact Payoff order: rank/mark/name/APR/balance/payoff date; one scenario list. Expand for first allocation and Month/Payment/Interest/Balance. Collapsible comparison below; monthly/one-time share a card. APR green `<15%`, red `>=15%`; labels neutral.

## Transactions / History / Upcoming / Scheduled

- History Lifetime/Year/Month beside collapsed search, Filters, Sort; date chevron far right. Filters: multi-select type and Accounts & bills quick-group chips (each All), searchable account, removable chips; apply current values together. Separate 4-way Sort: newest/oldest/highest/lowest amount.
- IDs define identity; Mortgage/Auto bills share debt identity; credit-funded items appear under both. Debit-only is a type; no synthetic checking.
- Upcoming: unpaid attention list, overdue/due priority, grouped by actual month/year then due date, inline Pay. Preserve first-due dates, paid-cycle acknowledgements, pending/confirmed states, matching and loan deduplication; never fabricate cycles/payments/balance changes.
- Scheduled: full recurring calendar, month-paged over 12 months, separate from Upcoming. Installments collapsed by obligation; expand for ordered dates/amounts/statuses. Support 2–4, exact minor-unit totals, abbreviated months, `Due date`.
- Add Transaction: category/debt account/date/amount first; Payee/Note/payment cycle/breakdown under More details. Save above keyboard/dock; preserve validation/previews; offer one recent purchase shortcut. Category order puts frequent categories first (`Payment`, `Purchase`, `Utilities`, `Subscription`, `Interest`, `Fee`, `Refund`, `Transfer`) with `Cash / Debit` at the bottom. Replace CSV import with compact 1–2 line mobile **Bulk add** (Category, Account, Amount, default today, expandable Date/Payee/Note).

## Budget / Expense

- Budget/Expense/Forecast share horizontal paging (Budget & Expense share month state). Budget=income/commitments using **Left to allocate** for planned income minus planned outflow; Expense=actual selected-month activity leading with **Spent so far** (current month) or **Spent** (completed months) and **Planned** only (no ambiguous `Available` figure in Expense headline). Keep one category list, breakdown/accordions/month controls; use stored values, no fabricated plans or linked-loan double counts.
- Monthly Income summary opens sources; Edit/Done expands. Expanded sources show Income name + **Next payday** on the left (omitting redundant frequency/amount subtitle) and selected-month net amount + scaled **Gross** directly underneath on the right. Exact calendar-month payday counts drive Budget/Expense (2 vs 3 bi-weekly paydays, 4 vs 5 weekly, semi-monthly day pairs, no daily averaging); long-term payoff projections use standard base periods (`2×` bi-weekly, `4×` weekly, `2×` semi-monthly, `1×` monthly).
- Allocation bar/rows use category colors above for recurring/debt-plan commitments; purchases separate. Cashflow/remaining may use mint/amber/coral without changing category identity.
- Budget planned debt commitments = entered minimums only (never include optional Strategy planned extra in `Budget → Budget` `Planned`, `Left to allocate`, Home `BUFFER %`, or `Est. safe extra today`, so `Budget → Budget` and `PaydaySimulateSheet` reconcile to the penny); preserve `Actual Extra` vs. `Planned Extra` reference strictly inside `Budget → Expense → Card Payments`. Auto Loan stays in its category; omit sync/escrow copy. Credit-funded bills/purchases show card name; purchase tap opens details.
- **Option K:** cash-only semicircle/arc gauge (**Spent so far** / **Spent**) + **Planned** summary + expandable cash categories (no per-category `Plan/Avail` lines); compact inline **Accounts Paid Early** dropdown (collapsed by default); separate signed rows for debt payments and new card charges with their net change. Unpaid charges stay separate from cash; drilldowns show account/date/amount.
- Cash Outflow includes debt payments/debit activity; charges increase debt, only applied loan principal reduces balance. Early-paid items show due-date cue but count in month paid. Confirmed/acknowledged cycles show bold Paid.
- Recurring-bill picker: new requires explicit category; edit preserves it. Add Monthly Expense groups name/amount/category/due day/Paid with; conditional custom category/card/loan/end date. Compact grouped sheet, accessible pickers, pinned Save, validation/scheduling.

## Progress

- Progress → **Snapshot** consolidates recorded monthly debt progress when active debt exists (defaults to last completed tracked month; current month selectable and labeled **Month to date**; recorded actuals only — never planned income as actual; `PAID DOWN` direct scope selection defaulting to `Credit Cards` with buttons for `Credit Cards` | `Cards & Loans` | `All Debt` with graceful 0-card fallback and scoped balances, milestone gap, and goal ring; fixed-range scrollable tappable **Extra paid** chart from first tracked month to current month; collapsed-by-default inline **Account breakdown** with **Balance change** column and symbol+color direction cues). Zero-debt mode keeps Cashflow overview.
- Focus on Balance activity: omit Recorded activity, What changed, separate House & Auto block. Show Payments/Budgeted/Charges below hero, then signed net balance change. Paid-off accounts remain in recorded totals/Milestones; Balance activity lists active only.
- Utilization: one Available credit summary, eligible card count, target on bar, numeric/status cues; preserve math/risk colors. Milestones expanded with honest locked/history states; never invent achievements. Align period/category selectors to card edges.