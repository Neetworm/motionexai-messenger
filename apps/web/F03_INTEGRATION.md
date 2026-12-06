# F-03 — Extended product interface previews

**Disposition:** Independent frontend source candidate. Local integration and visual acceptance pending. No backend integration is claimed for preview functionality.

## Inventory (10 new files, no replacements)

| Repository-relative path | Purpose |
|---|---|
| `apps/web/components/previews/index.tsx` | Preview dispatcher, navigation types, identity/workspace/role/page keyed state boundary |
| `apps/web/components/previews/common.tsx` | Shared preview heading, notices, tabs and switches; reuses F-01 UI components |
| `apps/web/components/previews/meetings.tsx` | Meeting setup and local mic/camera/share/end control rehearsal |
| `apps/web/components/previews/notifications.tsx` | Notification category navigation, unavailable feed, browser permission check |
| `apps/web/components/previews/settings.tsx` | Verified profile/workspace, local preference rehearsal and security roadmap |
| `apps/web/components/previews/desktop.tsx` | Desktop experience overview, non-invasive bridge detection |
| `apps/web/components/previews/files.tsx` | File library categories and local file metadata selection |
| `apps/web/components/previews/search.tsx` | Search UI for the existing authorized workspace snapshot |
| `apps/web/components/previews/search-model.ts` | Pure local search filter with fail-closed tenant checks |
| `apps/web/F03_INTEGRATION.md` | This handover |

## Integrate from the repository root

Use a collision-aware copy. This does not modify existing F-01/F-02 files. Adjust the ZIP path if downloaded elsewhere.

```powershell
Set-Location 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$root = (Get-Location).Path
$zip = Join-Path $HOME 'Downloads\MotionexAI_F03_product_previews.zip'
$stage = Join-Path $env:TEMP ('motionexai-f03-' + [guid]::NewGuid())
Expand-Archive -LiteralPath $zip -DestinationPath $stage -ErrorAction Stop
$files = @(Get-ChildItem -LiteralPath $stage -Recurse -File)
foreach ($file in $files) {
    $relative = $file.FullName.Substring($stage.Length + 1)
    $target = Join-Path $root $relative
    if (Test-Path -LiteralPath $target) {
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) {
            throw "Existing file differs: $relative. Review before copying."
        }
    }
}
foreach ($file in $files) {
    $relative = $file.FullName.Substring($stage.Length + 1)
    $target = Join-Path $root $relative
    if (-not (Test-Path -LiteralPath $target)) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $target -ErrorAction Stop
    }
}
git status --short
```

## Minimal app-shell wiring (Codex/local integrator)

Target only `apps/web/components/shell/app-shell.tsx`. The supplied prior F-01 shell and F-02 integration instructions were inspected; the running post-integration shell was not supplied in this turn, so merge these small changes into the actual local shell rather than replacing it. Do not edit `auth-provider.tsx`, `dashboard.tsx`, `MessagingWorkspace`, or shared packages.

**1. Import** (add `Files`, `Search` to the existing lucide import if not already imported):

```tsx
import { PreviewWorkspace, isPreviewPage, type PreviewPage } from '@/components/previews';
// Add Files and Search to the existing lucide-react import.
type ShellPage = OrgPage | PreviewPage;
```

Declare `ShellPage` after imports. In the shell only, widen `React.useState<OrgPage>('home')` to `React.useState<ShellPage>('home')`, `React.useState<OrgPage[]>([])` to `React.useState<ShellPage[]>([])`, and `navigate(next: OrgPage)` (or the existing arrow parameter) to `navigate(next: ShellPage)`. If Codex has already expanded the shell's page union, just add the new IDs `files` and `search`; do not alter the F-01 dashboard page type. Existing narrower Dashboard callbacks remain compatible with the wider shell navigate function.

**2. Navigation:** retain the working `messages` item in main navigation. Retain the existing meetings, notifications, desktop and settings entries; add the two new entries in the shell's additional navigation array (or its local equivalent):

```tsx
{ id: 'files', label: 'Files', icon: Files },
{ id: 'search', label: 'Global search', icon: Search },
```

Keep the existing `as const` array style. Replace the old `Later` annotation for these six routes with a `Preview` annotation (e.g. `isPreviewPage(n.id)` controls its visibility). Do not label working messaging as a preview. Optionally add a global search shortcut in the header next to Refresh workspace:

```tsx
<Button type="button" size="sm" variant="outline" disabled={busy || !data}
  onClick={() => navigate('search')} aria-label="Global search">
  <Search className="h-4 w-4"/><span className="hidden sm:inline">Search</span>
</Button>
```

**3. Render** inside the current verified `data` branch, alongside existing F-01 routes. Use the existing current-workspace object, navigate, channel opener, and auth workspace-picker callback:

```tsx
{isPreviewPage(page) && (
  <PreviewWorkspace
    page={page}
    data={data}
    workspace={workspace}
    navigate={navigate}
    onChannel={openChannel}
    onSwitchWorkspace={auth.openWorkspacePicker}
  />
)}
```

Remove only the old settings placeholder and the old deferred-feature placeholder rendering for these six preview IDs. Do not remove/replace any functional messaging route, socket lifecycle, persistent mount/visibility wrapper, loading/error handling, tenant key, admin checks or channel authorization logic. If the current shell uses different variable names, map the props to its equivalent verified data and callbacks. Do not make a second route render for the same page. `openChannel` is the existing authorized F-01 channel management navigation; this preview does not bypass it. Search people and organization hits open the corresponding existing list (not a fabricated detail route).

## Scope and intentional limitations

- Reuses the original Arctic Blue gradients, cards, call bar, settings switches, desktop capability layout and search design; F-01 `Panel`, `Button`, `Input`, and shared `Avatar` are reused. Files is a new preview matching those designs.
- Meeting buttons toggle UI rehearsal state only: no device permissions, camera/microphone/screen capture, call, participant, scheduled meeting or notification creation.
- Notification inbox filters are navigable but show no notification records/counts. Browser permission check is real, passive, and does not test actual delivery.
- Settings profile/workspace are actual verified records. Switch workspace invokes the existing picker; preferences are local rehearsal state, never persisted or applied. No configuration writes.
- Desktop detection checks for the original `electronAPI` bridge exposure only. It does not establish that native capabilities are available. No installer, native API invocation or distribution.
- File selection shows only actual local filename, size and MIME metadata (up to 20). File contents are never read/uploaded. No file objects or metadata persist after unmount.
- Global search uses the already loaded F-01 snapshot, filters active employees, departments, teams and visible active public channels only; private channels, messages, files and audit records are excluded. It is not server search. A refresh is required for updated records; clicks use existing authorized shell navigation. Search is not a substitute for server-side resource authorization.
- Preview state is not cached in storage and resets on page, identity, workspace or role change (and on unmount). The dispatcher rejects a mismatched tenant/inactive self; the search model rejects any mixed-tenant rows. It relies on the shell's existing verified data branch and does not change authentication.
- No package or database changes, no speculative endpoints, no sample organizational records, no fake live activity. No F-01 or F-02 source is included in this overlay.

## Verification actually performed

- Inspected the uploaded frontend baseline plus previously delivered F-01 and F-02 archives; compared integration interfaces and component paths. Current post-integration local shell unavailable.
- TypeScript 5.8.3 `transpileModule`, ES2022/CommonJS, React JSX: **9/9 source files**, zero diagnostics. This is a syntax/transpilation check, not semantic typechecking.
- Eight executable Node assertions against the transpiled actual search-model implementation (synthetic fixtures used only in the verification harness, not delivered or rendered): **8/8 passed**. Covered blank input, case-insensitive multi-term search, active department/team scope, public-only channel search (even joined private omitted), wrong tenant, mixed tenant, inactive self and category filtering.
- Archive CRC and path inventory checked; ten new files, no collisions with prior frontend archives. No F-01/F-02 source modifications.
- Full dependency graph (React, Next, Lucide) unavailable here. Full web typecheck, Next.js build and browser visual/runtime verification were **not executed**. No live calls or actual backend feature tests were run for these deliberately offline previews.

## Local check after wiring

```powershell
pnpm --filter '@motionexai/web' typecheck
pnpm --filter '@motionexai/web' build
```

Run sequentially; stop at any failure. If the dev server is active, coordinate production build with Codex to avoid `.next` output contention. For the demonstration, start or restart the existing dev server as appropriate:

```powershell
pnpm --filter '@motionexai/web' dev
```

Verify all six routes from the sidebar (and optional search shortcut), mobile navigation, meeting rehearsal controls, notification categories, workspace switch, local file selection, real snapshot search, logout and return to working messaging. Check that no private channel search result is exposed and no preview state survives a workspace switch. Existing functionality remains subject to local regression verification. No new dependencies or migrations needed.
