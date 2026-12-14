BEGIN;
ALTER TABLE conversations DROP CONSTRAINT conversations_kind_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_kind_check CHECK (
 (kind='direct' AND channel_id IS NULL AND participant_a_id IS NOT NULL AND participant_b_id IS NOT NULL AND participant_a_id < participant_b_id) OR
 (kind='channel' AND channel_id IS NOT NULL AND participant_a_id IS NULL AND participant_b_id IS NULL) OR
 (kind='meeting' AND channel_id IS NULL AND participant_a_id IS NULL AND participant_b_id IS NULL));
CREATE TABLE meetings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 host_membership_id uuid NOT NULL, conversation_id uuid NOT NULL, title varchar(200) NOT NULL,
 kind varchar(16) NOT NULL CHECK (kind IN ('meeting','audio','video')),
 status varchar(16) NOT NULL CHECK (status IN ('scheduled','active','ended','cancelled')),
 room varchar(80) NOT NULL UNIQUE, scheduled_at timestamptz(6) NOT NULL, ended_at timestamptz(6), created_at timestamptz(6) NOT NULL DEFAULT now(),
 CONSTRAINT uq_meetings_tenant_id UNIQUE (tenant_id,id), CONSTRAINT uq_meetings_conversation UNIQUE (tenant_id,conversation_id),
 FOREIGN KEY (tenant_id,host_membership_id) REFERENCES memberships(tenant_id,id),
 FOREIGN KEY (tenant_id,conversation_id) REFERENCES conversations(tenant_id,id),
 CHECK ((status IN ('ended','cancelled')) = (ended_at IS NOT NULL))
);
CREATE INDEX meetings_tenant_id_status_scheduled_at_idx ON meetings(tenant_id,status,scheduled_at);
CREATE TABLE meeting_participants (
 tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE, meeting_id uuid NOT NULL, membership_id uuid NOT NULL,
 response varchar(16) NOT NULL CHECK (response IN ('invited','accepted','declined','missed','busy','removed')),
 lease_id uuid, session_id uuid REFERENCES sessions(id), lease_until timestamptz(6),
 PRIMARY KEY (tenant_id,meeting_id,membership_id),
 FOREIGN KEY (tenant_id,meeting_id) REFERENCES meetings(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY (tenant_id,membership_id) REFERENCES memberships(tenant_id,id),
 CHECK ((lease_id IS NULL AND session_id IS NULL AND lease_until IS NULL) OR (lease_id IS NOT NULL AND session_id IS NOT NULL AND lease_until IS NOT NULL AND response='accepted'))
);
CREATE INDEX meeting_participants_tenant_id_membership_id_response_idx ON meeting_participants(tenant_id,membership_id,response);
CREATE TABLE retired_meeting_rooms (
 room varchar(80) PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 removed_identity varchar(80), retry_at timestamptz(6) NOT NULL DEFAULT now(), retire_until timestamptz(6) NOT NULL
);
CREATE INDEX retired_meeting_rooms_tenant_id_retry_at_idx ON retired_meeting_rooms(tenant_id,retry_at);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['meetings','meeting_participants','retired_meeting_rooms'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO motionexai_app', t);
 END LOOP;
END $$;
COMMIT;
