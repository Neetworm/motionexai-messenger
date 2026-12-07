BEGIN;
CREATE TABLE notification_preferences (
 tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, membership_id uuid NOT NULL,
 direct_messages boolean NOT NULL DEFAULT true, channel_messages boolean NOT NULL DEFAULT true, meeting_messages boolean NOT NULL DEFAULT true, meeting_invites boolean NOT NULL DEFAULT true, sound boolean NOT NULL DEFAULT false, browser boolean NOT NULL DEFAULT false,
 PRIMARY KEY(tenant_id,membership_id), FOREIGN KEY(tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE notification_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 membership_id uuid NOT NULL, kind varchar(32) NOT NULL, event_key varchar(100) NOT NULL, message_id uuid, meeting_id uuid,
 created_at timestamptz(6) NOT NULL DEFAULT now(), retry_at timestamptz(6) NOT NULL DEFAULT now(), attempts int NOT NULL DEFAULT 0,
 state varchar(16) NOT NULL DEFAULT 'pending', read_at timestamptz(6),
 FOREIGN KEY(tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,message_id) REFERENCES messages(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,meeting_id) REFERENCES meetings(tenant_id,id) ON DELETE CASCADE,
 UNIQUE(tenant_id,membership_id,event_key),
 CHECK ((kind IN ('direct_message','channel_message','meeting_message') AND message_id IS NOT NULL AND meeting_id IS NULL) OR (kind IN ('meeting_invite','missed_call') AND meeting_id IS NOT NULL AND message_id IS NULL)),
 CHECK (state IN ('pending','ready','suppressed')), CHECK (attempts >= 0), CHECK (read_at IS NULL OR state='ready')
);
CREATE INDEX notification_jobs_pending_idx ON notification_jobs(tenant_id,state,retry_at,id);
CREATE INDEX notification_jobs_inbox_idx ON notification_jobs(tenant_id,membership_id,state,created_at DESC,id DESC);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['notification_preferences','notification_jobs'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
  EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO motionexai_app',t);
 END LOOP;
END $$;
COMMIT;
