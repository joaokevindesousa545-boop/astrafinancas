<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

- Keep public/astra.html intact; src/lib/astra-runtime.ts adapts window.claude to per-user IndexedDB via astra-device-store.ts, which stays the source of truth; every local ledger change is queued and pushed to the owner's Cloud docs as a safety copy, and a device with no entries pulls that copy unless the user wiped it — a reinstall or cleared browser must never lose entries, and there is no live sync between devices.
- Mount AstraDeviceApp only after FinanceAccessGate verifies lifetime access or an explicitly started trial, including expired trials; share verified usage through FinanceUsageContext and mount purchase/backup controls in the iframe profile — expiration restricts new entries, not existing-data access.
- Device backups are versioned and account-scoped; validate every document before an atomic merge, preserve IDs and fields, and exclude background media — this prevents cross-account restores and accidental loss of unrelated entries.
- Keep payment catalog keys and offer configuration in src/lib/access-plan.ts; stable lookup keys must work in both test and live environments.
- Keep access enforcement and checkout outside public/astra.html; verify entitlement before each new local ledger document, allow owned Cloud reads and account registration after expiry, retain trial restrictions on Cloud ledger inserts, grant paid access only after Stripe verification with test/live purchases separated, and keep manual grants owner-only — existing entries remain usable without allowing new unpaid entries.
- Access checks must be read-only; reject new trials in both the compatibility server action and database RPC, preserve existing trial timestamps and expiry access, and keep the public sales entry outside public/astra.html — retiring the offer must not erase or strand existing data.

## Design standard (all screens, all projects)

Visual direction is **Liquid Glass / glassmorphism** (Apple iOS style). Any new or
edited screen must follow it:

- Frosted translucent glass panels: `backdrop-filter: blur(18px) saturate(1.6)` over a
  soft gradient; never flat solid fills for buttons, cards, dialogs or toasts.
- Very rounded corners (18–30px), soft low-contrast shadows, thin light inner rim on edges.
- Buttons show **icon only, no text label**, whenever the meaning is obvious. Add a text
  label only where an icon would be ambiguous.
- Clean typography, generous spacing, premium iOS feel; no generic default fonts, no
  purple/indigo gradients on white, no hard-coded color utilities that bypass the theme.
- Bottom navigation pill for main sections; keep the month capsule small and centered.

## Editing rules for outside agents (Codex and similar)

- The app's whole UI is the single file `public/astra.html`. Make changes there; do not
  rewrite it from scratch, split it into components, or restyle it in React.
- Do not edit `src/integrations/supabase/*`, `src/routeTree.gen.ts`, `.env`, or anything
  under `supabase/migrations/` — Lovable generates those.
- Do not add database tables or change the schema; ask Lovable to do it.
- Keep the app in Portuguese (pt-BR) and keep the existing color tokens and CSS variables.
- Push small, focused commits to the synced branch so the change lands back in Lovable.

- Keep the onboarding start timestamp in device settings and backups, and never renew it on profile visits — the presentation shortcut expires consistently across reopening and restoration.

- Keep the three summary cards side by side; shrink an amount only as much as needed to keep the full value inside its card, never abbreviating it.

- Cloud docs rows are valid only as contas/{uid}, data/users/{uid}/ledger or data/users/{uid}/ledger/items/{id} (public.docs_namespace), and path/parent/owner are immutable after insert; new signups never receive admin — a forged path or a first signup must not reach another account's data.

- has_role answers only for the caller's own id or an explicit service_role token, and checkout/verify limits use the server-only consume_request_limit counter (account id, action, count, expiry) alongside the in-memory throttle, failing open — a tokenless call must never count as the service, and a counter outage must never block a legitimate payment.
