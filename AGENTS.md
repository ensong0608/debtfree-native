# Project Agent Rules & Guardrails (`debtfree-native`)

All agents (Gemini, Codex, Claude, and delegated subagents) operating in this repository MUST follow these rules alongside the global memory, CBM, Scout (`!scout`), and `relay` rules.

## Project Memory & Code Retrieval Scope

- **Project ID:** `debtfree-native` | **CBM Graph Project:** `C-Users-lawre-OneDrive-Desktop-DF_App_Development-debtfree-native`
- **Memory Dir:** `C:\Development\AI-Infrastructure\memory\debtfree-native\` (also read `KNOWN_ISSUES.md` → `Recurring Pitfalls` at session start).
- **Large-File Warning:** Never full-read `DebtScreen.tsx`, `TransactionsScreen.tsx`, `HomeScreen.tsx`, `ProgressScreen.tsx`, `BudgetScreen.tsx`, `FinancialScreen.tsx`, or `design/*.html` (especially embedded `data:`/base64 lines like line 96). Always use CBM + bounded `<=120`-line slices.
- **Capabilities Inventory:** Read [APP_CAPABILITIES.md](APP_CAPABILITIES.md) when assessing BitLess capabilities or planning user-facing features; update it in the same change when adding, changing, or removing a user-facing capability (skip routine fixes/polish/status).

## Authorization, Safety & UI References

- **Authorized:** Local UI/code work, sandbox Supabase **`bitepxsdujceoszbldhd`**, and local APK install on emulator `DebtFree_Pixel_API_36`.
- **Emulator `DEVICE_IN_USE` Standing Authorization:** Whenever `agent-device` reports `DEVICE_IN_USE` from a stale holding session, agents have standing owner permission to run `agent-device close --session <holding-session>` and retry immediately without asking, and must run `agent-device close` when finished.
- **Strict Hold (Never Without Explicit Owner Authorization):** Production deployment, production DB/schema changes, live financial record mutations, APK store upload, and email delivery. Always verify live CLI/DB state before claiming something is missing.
- **Pre-Commit / Push / Merge Unsettled-Thread Check (HARD RULE):** Before any `git commit`, `git push`, `pull_request_create`, or `pull_request_merge`, inspect other unsettled threads (`t3_thread_list(settled: false)`), active worktrees (`t3_worktree_list()` / `git worktree list`), and open PRs (`pull_request_list(state: "open")`). If another unsettled thread or worktree has uncommitted edits, unmerged commits, or overlapping files/builds (`t3_thread_read` or `git -C <worktreePath> status -sb`), stop and reconcile or confirm with the owner before committing, pushing, or merging so fixes and builds are never duplicated or overwritten.
- **UI & Calculation Specs:** Before UI or math work, read [references/UI_PREFERENCES.md](./references/UI_PREFERENCES.md) (supersedes older screenshots/reports), [references/PROTOTYPE_CALCULATIONS.md](./references/PROTOTYPE_CALCULATIONS.md), and [APP_PLAN.md](./APP_PLAN.md). Historical UI directives live in `DECISIONS.md`.
- **Zero-Slop / Self-Evident UI:** Keep every screen, card, and modal visually calm, clean, and self-explanatory through hierarchy, spacing, numbers, and state—never explanatory sentences, helper subtitles, or instructional banners inside the UI. Use short labels, exact numbers, and compact tags (`<= 2–4` words) only, and auto-hide empty cards instead of showing filler copy. **If a feature needs a written explanation inside the UI to be understood, simplify the design or do not build it.**

## Mandatory Regression Guardrails (`T-321..T-327`)

1. **Migrations before client RPC calls:** Verify required migrations exist on sandbox `bitepxsdujceoszbldhd` first (or keep a tested fallback) and keep local migration timestamps aligned with remote `schema_migrations`.
2. **Pending-journal, cache durability & `Add -> Delete -> Delete Account`:** Keep `assertHouseholdFinanceContextReady` / `recoverPendingFinanceWrites` respecting resolved commands (`Boolean(command.resolution)`), scanning all membership versions, and gating `isLocalAcceptanceFinanceOwner` to `__DEV__`. Preserve soft-delete `desiredDeletedRow`, `cache-delta` durability before `finishPendingCommand`, and `assertAccountDeletionReady`. Never hold `withFinanceLock` across remote network requests (`loadFinanceRecords` 3-phase lock-free fetch), and keep `MAX_CHUNKS = 9999` / `runBatched(8)` in `src/secure-chunks.ts`.
3. **UI render isolation & pull-to-refresh:** Keep `AppearanceContext` memoized + style-ID caching in `src/components/NativeAppearance.tsx`, stabilized `HomeScreen` → `FiveTabShell` props, split `TabShellContext` hooks, `useMemo` in `BudgetScreen`/`ProgressScreen`/`DebtScreen`, and `PullToRefreshScrollView` `'settling'` / timeout guards.
4. **Bills & payment labels:** Prompt before setting `cycleDueDayOverrides[month] = null` and restore suppressed cycles on revert; reserve `"Auto-Bill"` strictly for `Auto-recorded recurring bill...` rows (`"Bill Payment"` for confirmed payments); exclude foreign `[bill:...]` tags in payment matching.
5. **Standalone APK validation:** Validate phone APKs with `scripts/android_apk_delivery.py` (embedded bundle, `debuggable: false`, matching V2 signer, subpath Montserrat weights only).

## Required Evidence for Audits and Bug Fixes

- **Turn the report into a check.** Cover every reported symptom and identify the related scenarios in scope. Record the affected build, platform, relevant starting state, steps, expected behavior, and observed behavior. Derive the expected result from the applicable product spec or owner decision. Start with the information available and gather missing context from evidence.
- **Capture the failure before changing code.** Use the normal entry point on the affected build or a focused failing test that exercises the reported behavior. For an intermittent issue, try the relevant timing or starting states and record the attempts. Mark the original scenario `UNVERIFIED` if reproduction remains inconclusive.
- **Replay the original scenario after the fix.** Repeat it at the layer where the user saw the problem. Record the verification build and the observed result. Use a device for native interaction or rendering and the authorized sandbox for real saves, sync, or household access. Check other affected screens or entry points that share the changed behavior, including relaunch or retry when persistence is involved.
- **Keep a repeatable regression check.** Extend the smallest relevant automated test when it can reproduce the failure. When the case depends on device or sandbox behavior, save the setup, steps, and expected result in the bug record or handoff. Log newly found defects separately with their own evidence.
- **Report each result.** Label each scenario `PASS`, `FAIL`, or `UNVERIFIED` and give the test command or device steps, outcome, and any blocker. Identify source-inspection findings as such. Close a bug as verified fixed only when the original failure is confirmed and the same scenario passes at the affected layer.

## Visual Identification & Scope Rules (All Agents)

- **Message Role Badges:** Managers start every message with `> 🧭 **[MANAGER — <Model Name>]**`; Workers start every message/handback with `> 🛠️ **[WORKER — <Model Name> | Task <T-XXX>]**`.
- **Sidebar Titles:** `🧭 [MANAGER] <Title>` (planning threads), `🛠️ [WORKER • <ShortModel>] <T-XXX>: <Title>` (workers), `🔍 [SCOUT • <ShortModel>] <Topic>` (scouts).
- **Minimal Scope & No Unnecessary Tests:** Do only what is required. Do not write new tests, run full `npm test`, launch emulators, or run full builds unless explicitly requested or strictly required to verify the task.
- **Keep Logs Lean:** Pipe verbose shell/test/build output (`| Select-Object -Last 40`) or delegate noisy build/test loops to `GPT-6 Luna`.
- **Stop on Blockers:** On unexpected blockers, ambiguity, or required user sign-in/approval, stop immediately, mark `BLOCKED` in [TRACKER.md](./TRACKER.md), and report clearly.

## Manager & Worker Model Routing

- **Manager Default:** `Gemini 4 Hydrogen` (`antigravity` / `gemini-4-hydrogen`, `thought_level: "medium"` or `"high"`; reserve `"xhigh"` for hard architecture/debugging). Backup: `GPT-6 Luna (Max)`.
- **Disallowed Unless Owner Explicitly Requests:** `GPT-6.1 Sol` (`gpt-6.1-sol`).

| Tier / Role | Provider | Model | Default Options |
| :--- | :--- | :--- | :--- |
| **Scout (Read-Only)** | `codex` (primary) / `antigravity` | `gpt-6-luna` / `gemini-3.8-flash` | `reasoningEffort: "medium"` / `thought_level: "medium"` |
| **Easy Worker** | `codex` / `antigravity` | `gpt-6-luna` / `gemini-3.8-flash` | `reasoningEffort: "medium"` (or `"max"`) / `thought_level: "medium"` |
| **Medium Worker** | `codex` / `antigravity` | `gpt-6.1-terra` / `gemini-4-hydrogen` | `reasoningEffort: "high"` / `thought_level: "high"` |
| **Hard Worker** | `antigravity` / `codex` | `gemini-4-neon` / `gpt-6.2-sol` | `thought_level: "medium"` / `reasoningEffort: "medium"` |

### Routing for Audits and Bug Fixes

- **Manager owns intent and sign-off.** Use Gemini 4 Hydrogen at medium effort by default, with GPT-6 Luna at max as the existing backup. Match the scope to the owner's latest request. Answer guidance questions directly and make changes when the request calls for them. Resolve routine details from the report, product specs, and existing behavior. Ask the owner when a missing product decision or access prevents progress. The manager sets the expected result, decides what evidence is sufficient under [the audit rules](#required-evidence-for-audits-and-bug-fixes), and verifies the result before closing the case.
- **Use the lowest sufficient worker tier.** Route required scouting and focused reproduction, fixes, and verification to GPT-6 Luna at medium. Use Gemini 3.8 Flash at medium as the configured lower-cost fallback. Keep a focused task with one worker when delegation is needed. Use GPT-6.1 Terra (high) or Gemini 4 Hydrogen (high) for a demonstrated cross-component issue, and reserve Gemini 4 Neon (medium) or GPT-6.2 Sol (medium) for complex debugging/architecture that needs it. Record why a higher tier is needed before escalating.
- **Keep verification focused.** Give each worker the reported symptom, exact scope, expected result, and minimum checks needed to prove it. Reuse the worker's evidence and have the manager check it directly. Run follow-up checks where the evidence shows a gap.

- **Manager Responsibilities:** Keep [TRACKER.md](./TRACKER.md) **under 100 lines** (archive completed milestones to `C:\Development\AI-Infrastructure\memory\debtfree-native\`; design coupled client/SQL contracts together); before delegating, log Task ID (`T-XXX`), target files, acceptance criteria, and explicit "What NOT to do" boundaries; review & close out when Workers finish.
- **Worker Responsibilities:** Follow your assigned Task ID in `TRACKER.md` and Manager prompt strictly; do not spawn subagents unless instructed; update `TRACKER.md` (`DONE` + summary + modified files, or `BLOCKED` + exact reason) and stop immediately.
