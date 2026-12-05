-- M4: User-scoped SELECT policy on memberships for workspace discovery.
--
-- The M2 tenant-isolation policy on `memberships` is tenant-scoped and
-- fail-closed: a context-less read returns no rows, so a user cannot enumerate
-- the workspaces they belong to across tenants. M4 introduces the workspace
-- switcher, which requires listing the caller's own active memberships across
-- ALL tenants (the workspace switcher UI needs the full set of workspaces a
-- user can enter).
--
-- This migration adds an ADDITIONAL, user-scoped SELECT policy. It is strictly
-- additive: the tenant-isolation policy (FOR ALL, with USING + WITH CHECK)
-- remains in force for every operation. The new policy only permits SELECT,
-- and only for rows where user_id equals the transaction-scoped app.user_id
-- (the authenticated caller's own user id). It cannot:
--   - read another user's membership rows (filtered by user_id),
--   - read membership rows in a tenant the caller is not a member of (the row
--     must belong to the caller),
--   - insert, update or delete (SELECT-only policy).
--
-- The caller's user id is established transaction-scoped via
-- set_config('app.user_id', <uuid>, true) from the authenticated session —
-- never from client input. When no user context is set, current_setting
-- returns NULL, the comparison yields no rows, and the policy fails closed.

-- User-scoped SELECT policy: a row is readable when its user_id matches the
-- transaction-scoped caller identity. NULLIF(..., '') normalizes an unset
-- setting (NULL) and an empty-string residue to NULL so the uuid cast never
-- errors and the comparison yields no rows (fail-closed).
DROP POLICY IF EXISTS "memberships_user_scoped_select" ON "memberships";
CREATE POLICY "memberships_user_scoped_select" ON "memberships"
  FOR SELECT
  USING (
    "user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid
  );
