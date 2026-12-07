BEGIN;
CREATE TABLE announcements (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
 author_membership_id uuid NOT NULL, title varchar(200) NOT NULL, body text NOT NULL,
 priority varchar(16) NOT NULL CHECK(priority IN ('normal','important','urgent','critical','emergency')),
 status varchar(16) NOT NULL CHECK(status IN ('draft','scheduled','published','archived','expired','cancelled')),
 audience varchar(16) NOT NULL CHECK(audience IN ('organization','department','team','employee')),
 mandatory boolean NOT NULL DEFAULT false, scheduled_at timestamptz(3), expires_at timestamptz(3), acknowledgement_due_at timestamptz(3), published_at timestamptz(3),
 version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL,
 CONSTRAINT announcements_tenant_author_fkey FOREIGN KEY(tenant_id,author_membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE,
 CHECK(length(btrim(title))>0 AND length(btrim(body))>0 AND length(body)<=12000),
 CHECK(status<>'scheduled' OR scheduled_at IS NOT NULL),
 CHECK((status IN ('published','archived','expired')) = (published_at IS NOT NULL)),
 CHECK(acknowledgement_due_at IS NULL OR (mandatory AND (expires_at IS NULL OR acknowledgement_due_at<=expires_at)))
);
CREATE UNIQUE INDEX uq_announcements_tenant_id ON announcements(tenant_id,id);
CREATE INDEX ix_announcements_due ON announcements(tenant_id,status,scheduled_at);
CREATE INDEX ix_announcements_feed ON announcements(tenant_id,created_at,id);
CREATE TABLE announcement_targets (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, announcement_id uuid NOT NULL, department_id uuid, team_id uuid, membership_id uuid,
 FOREIGN KEY(tenant_id,announcement_id) REFERENCES announcements(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,department_id) REFERENCES departments(tenant_id,id) ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,team_id) REFERENCES teams(tenant_id,id) ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE,
 CHECK(num_nonnulls(department_id,team_id,membership_id)=1)
);
CREATE UNIQUE INDEX uq_announcement_target_department ON announcement_targets(tenant_id,announcement_id,department_id);
CREATE UNIQUE INDEX uq_announcement_target_team ON announcement_targets(tenant_id,announcement_id,team_id);
CREATE UNIQUE INDEX uq_announcement_target_member ON announcement_targets(tenant_id,announcement_id,membership_id);
CREATE TABLE announcement_recipients (
 tenant_id uuid NOT NULL, announcement_id uuid NOT NULL, membership_id uuid NOT NULL, acknowledged_at timestamptz(3),
 PRIMARY KEY(tenant_id,announcement_id,membership_id),
 FOREIGN KEY(tenant_id,announcement_id) REFERENCES announcements(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE
);
CREATE INDEX ix_announcement_recipient_feed ON announcement_recipients(tenant_id,membership_id,announcement_id);

ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements FORCE ROW LEVEL SECURITY;
CREATE POLICY announcements_tenant_isolation ON announcements FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON announcements TO motionexai_app;

ALTER TABLE announcement_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_targets FORCE ROW LEVEL SECURITY;
CREATE POLICY announcement_targets_tenant_isolation ON announcement_targets FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, DELETE ON announcement_targets TO motionexai_app;

ALTER TABLE announcement_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcement_recipients FORCE ROW LEVEL SECURITY;
CREATE POLICY announcement_recipients_tenant_isolation ON announcement_recipients FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON announcement_recipients TO motionexai_app;

COMMIT;
