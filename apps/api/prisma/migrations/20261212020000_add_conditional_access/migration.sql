BEGIN;
-- Existing sessions are global identity records; composite identity reference
-- prevents associating a session with another user's tenant membership.
CREATE UNIQUE INDEX uq_sessions_id_user ON sessions(id,user_id);
CREATE TABLE access_policies (
 tenant_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, cidrs text[] NOT NULL DEFAULT ARRAY[]::text[],
 version integer NOT NULL DEFAULT 1 CHECK(version>0), updated_at timestamptz(6) NOT NULL DEFAULT now(), updated_by_membership_id uuid NOT NULL,
 FOREIGN KEY(tenant_id,updated_by_membership_id) REFERENCES memberships(tenant_id,id),
 CHECK(cardinality(cidrs)<=64), CHECK(NOT enabled OR cardinality(cidrs)>0)
);
CREATE TABLE access_session_observations (
 tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, session_id uuid NOT NULL, user_id uuid NOT NULL,
 first_seen_at timestamptz(6), last_seen_at timestamptz(6), last_client_ip varchar(45), user_agent varchar(240),
 last_denied_at timestamptz(6), last_denied_version integer, last_denied_ip varchar(45),
 PRIMARY KEY(tenant_id,session_id), FOREIGN KEY(tenant_id,user_id) REFERENCES memberships(tenant_id,user_id) ON DELETE CASCADE,
 FOREIGN KEY(session_id,user_id) REFERENCES sessions(id,user_id) ON DELETE CASCADE,
 CHECK ((first_seen_at IS NULL) = (last_seen_at IS NULL)), CHECK(last_seen_at IS NULL OR last_seen_at>=first_seen_at),
 CHECK((last_denied_at IS NULL) = (last_denied_version IS NULL))
);
CREATE INDEX access_observations_tenant_user_idx ON access_session_observations(tenant_id,user_id);
CREATE INDEX access_sessions_bound_idx ON sessions(current_tenant_id,revoked_at,expires_at);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['access_policies','access_session_observations'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO motionexai_app',t);
  EXECUTE format('REVOKE DELETE,TRUNCATE ON %I FROM motionexai_app',t);
 END LOOP;
END $$;
COMMIT;
