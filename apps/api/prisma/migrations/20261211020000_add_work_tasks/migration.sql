BEGIN;
CREATE TABLE work_tasks (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE,
 creator_membership_id uuid NOT NULL, assignee_membership_id uuid NOT NULL, department_id uuid, team_id uuid,
 title varchar(200) NOT NULL, description text NOT NULL,
 priority varchar(16) NOT NULL CHECK(priority IN ('low','normal','high','urgent')),
 status varchar(24) NOT NULL CHECK(status IN ('open','in_progress','submitted','completed','cancelled')),
 due_at timestamptz(3), requires_approval boolean NOT NULL DEFAULT false,
 version integer NOT NULL DEFAULT 1 CHECK(version>0), created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL,
 FOREIGN KEY(tenant_id,creator_membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,assignee_membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,department_id) REFERENCES departments(tenant_id,id) ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,department_id,team_id) REFERENCES teams(tenant_id,department_id,id) ON UPDATE CASCADE,
 CHECK(team_id IS NULL OR department_id IS NOT NULL),
 CHECK(status<>'submitted' OR requires_approval),
 CHECK(length(btrim(title))>0 AND length(description)<=12000)
);
CREATE UNIQUE INDEX uq_work_tasks_tenant_id ON work_tasks(tenant_id,id);
CREATE INDEX ix_work_tasks_assignee ON work_tasks(tenant_id,assignee_membership_id,status);
CREATE INDEX ix_work_tasks_scope ON work_tasks(tenant_id,department_id,team_id);
CREATE INDEX ix_work_tasks_feed ON work_tasks(tenant_id,created_at,id);
CREATE TABLE work_task_history (
 id uuid PRIMARY KEY, tenant_id uuid NOT NULL, task_id uuid NOT NULL, actor_membership_id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 action varchar(24) NOT NULL CHECK(action IN ('created','edited','reassigned','started','submitted','completed','approved','rejected','cancelled')),
 details jsonb NOT NULL, created_at timestamptz(3) NOT NULL DEFAULT now(),
 FOREIGN KEY(tenant_id,task_id) REFERENCES work_tasks(tenant_id,id) ON DELETE CASCADE ON UPDATE CASCADE,
 FOREIGN KEY(tenant_id,actor_membership_id) REFERENCES memberships(tenant_id,id) ON UPDATE CASCADE
);
CREATE UNIQUE INDEX uq_work_task_history_version ON work_task_history(tenant_id,task_id,version);

ALTER TABLE work_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY work_tasks_tenant_isolation ON work_tasks FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON work_tasks TO motionexai_app;

ALTER TABLE work_task_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE work_task_history FORCE ROW LEVEL SECURITY;
CREATE POLICY work_task_history_tenant_isolation ON work_task_history FOR ALL USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON work_task_history TO motionexai_app;

COMMIT;
