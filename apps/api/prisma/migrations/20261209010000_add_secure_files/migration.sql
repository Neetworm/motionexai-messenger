BEGIN;
CREATE TABLE file_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  uploader_membership_id uuid NOT NULL,
  name varchar(200) NOT NULL,
  media_type varchar(100) NOT NULL,
  size integer NOT NULL CHECK (size BETWEEN 1 AND 10485760),
  sha256 char(64) NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status varchar(16) NOT NULL DEFAULT 'quarantined' CHECK (status IN ('quarantined','ready','rejected','failed','deleting','deleted')),
  storage_removed boolean NOT NULL DEFAULT false,
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT file_assets_uploader_fkey FOREIGN KEY (tenant_id, uploader_membership_id) REFERENCES memberships(tenant_id,id) ON DELETE RESTRICT,
  CONSTRAINT file_assets_storage_check CHECK (NOT storage_removed OR status IN ('failed','rejected','deleted'))
);
CREATE UNIQUE INDEX uq_files_tenant_id ON file_assets(tenant_id,id);
CREATE INDEX files_uploader_idx ON file_assets(tenant_id,uploader_membership_id,created_at,id);
CREATE INDEX files_cleanup_idx ON file_assets(tenant_id,status,storage_removed,updated_at);
ALTER TABLE file_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_assets FORCE ROW LEVEL SECURITY;
CREATE POLICY file_assets_tenant_rls ON file_assets FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id',true),'')::uuid);
GRANT SELECT, INSERT, UPDATE ON file_assets TO motionexai_app;
ALTER TABLE messages ADD COLUMN attachment_id uuid;
ALTER TABLE messages ADD CONSTRAINT messages_attachment_fkey FOREIGN KEY (tenant_id,attachment_id) REFERENCES file_assets(tenant_id,id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX uq_messages_attachment ON messages(tenant_id,attachment_id);
COMMIT;
