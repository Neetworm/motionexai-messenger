BEGIN;

CREATE TABLE spreadsheet_documents (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_membership_id uuid NOT NULL,
 title varchar(200) NOT NULL,
 revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 FOREIGN KEY (tenant_id, owner_membership_id) REFERENCES memberships(tenant_id,id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CHECK (length(btrim(title)) BETWEEN 1 AND 200)
);
CREATE UNIQUE INDEX uq_spreadsheets_tenant_id ON spreadsheet_documents(tenant_id,id);
CREATE INDEX spreadsheets_owner_idx ON spreadsheet_documents(tenant_id,owner_membership_id,updated_at DESC,id DESC);
CREATE INDEX spreadsheets_updated_idx ON spreadsheet_documents(tenant_id,updated_at DESC,id DESC);

CREATE TABLE spreadsheet_collaborators (
 tenant_id uuid NOT NULL,
 spreadsheet_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 role varchar(16) NOT NULL CHECK (role IN ('EDITOR','VIEWER')),
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,spreadsheet_id,membership_id),
 FOREIGN KEY (tenant_id,spreadsheet_id) REFERENCES spreadsheet_documents(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY (tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX spreadsheet_collaborator_member_idx ON spreadsheet_collaborators(tenant_id,membership_id,spreadsheet_id);

CREATE TABLE spreadsheet_cells (
 tenant_id uuid NOT NULL,
 spreadsheet_id uuid NOT NULL,
 "row" integer NOT NULL CHECK ("row" >= 0 AND "row" < 200),
 "column" integer NOT NULL CHECK ("column" >= 0 AND "column" < 26),
 input text NOT NULL CHECK (length(input) <= 10000),
 version integer NOT NULL CHECK (version > 0),
 updated_at timestamptz(6) NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,spreadsheet_id,"row","column"),
 FOREIGN KEY (tenant_id,spreadsheet_id) REFERENCES spreadsheet_documents(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE spreadsheet_edit_operations (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 operation_id uuid NOT NULL,
 spreadsheet_id uuid NOT NULL,
 membership_id uuid NOT NULL,
 payload_hash char(64) NOT NULL,
 result jsonb NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 UNIQUE (tenant_id,operation_id),
 FOREIGN KEY (tenant_id,spreadsheet_id) REFERENCES spreadsheet_documents(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY (tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX spreadsheet_edit_operation_doc_idx ON spreadsheet_edit_operations(tenant_id,spreadsheet_id,created_at);

CREATE TABLE spreadsheet_outbox_events (
 id uuid PRIMARY KEY,
 tenant_id uuid NOT NULL,
 spreadsheet_id uuid NOT NULL,
 actor_membership_id uuid,
 event_type varchar(32) NOT NULL CHECK (event_type IN ('cell_updated','permission_changed','access_revoked')),
 revision integer CHECK (revision IS NULL OR revision >= 0),
 payload jsonb NOT NULL,
 created_at timestamptz(6) NOT NULL DEFAULT now(),
 processed_at timestamptz(6),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 FOREIGN KEY (tenant_id,spreadsheet_id) REFERENCES spreadsheet_documents(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY (tenant_id,actor_membership_id) REFERENCES memberships(tenant_id,id) ON DELETE RESTRICT
);
CREATE INDEX spreadsheet_outbox_pending_idx ON spreadsheet_outbox_events(tenant_id,processed_at,created_at,id);
CREATE INDEX spreadsheet_outbox_revision_idx ON spreadsheet_outbox_events(tenant_id,spreadsheet_id,revision);

ALTER TABLE notification_preferences ADD COLUMN spreadsheet_shares boolean NOT NULL DEFAULT true;
ALTER TABLE notification_jobs ADD COLUMN spreadsheet_id uuid;
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_target_check;
ALTER TABLE notification_jobs
 ADD CONSTRAINT notification_jobs_spreadsheet_fkey FOREIGN KEY (tenant_id,spreadsheet_id) REFERENCES spreadsheet_documents(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT notification_jobs_target_check CHECK (
  (kind IN ('direct_message','channel_message','meeting_message') AND message_id IS NOT NULL AND meeting_id IS NULL AND announcement_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
  (kind IN ('meeting_invite','missed_call') AND meeting_id IS NOT NULL AND message_id IS NULL AND announcement_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
  (kind = 'announcement_published' AND announcement_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
  (kind IN ('task_assigned','task_reassigned','task_submitted','task_approved','task_rejected','task_cancelled') AND task_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND announcement_id IS NULL AND spreadsheet_id IS NULL) OR
  (kind = 'spreadsheet_shared' AND spreadsheet_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND announcement_id IS NULL AND task_id IS NULL)
 );
CREATE INDEX notification_jobs_spreadsheet_idx ON notification_jobs(tenant_id,spreadsheet_id);

DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['spreadsheet_documents','spreadsheet_collaborators','spreadsheet_cells','spreadsheet_edit_operations','spreadsheet_outbox_events'] LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',t);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I FOR ALL USING (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'',true),'''')::uuid)',t);
 END LOOP;
END $$;

GRANT SELECT,INSERT,UPDATE,DELETE ON spreadsheet_documents TO motionexai_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON spreadsheet_collaborators TO motionexai_app;
GRANT SELECT,INSERT,UPDATE ON spreadsheet_cells TO motionexai_app;
GRANT SELECT,INSERT ON spreadsheet_edit_operations TO motionexai_app;
GRANT SELECT,INSERT,UPDATE ON spreadsheet_outbox_events TO motionexai_app;
GRANT SELECT,UPDATE ON notification_preferences TO motionexai_app;
GRANT SELECT,INSERT,UPDATE ON notification_jobs TO motionexai_app;

COMMIT;
