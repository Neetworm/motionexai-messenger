BEGIN;
ALTER TABLE notification_preferences ADD COLUMN announcements boolean NOT NULL DEFAULT true, ADD COLUMN tasks boolean NOT NULL DEFAULT true;
ALTER TABLE notification_jobs ADD COLUMN announcement_id uuid, ADD COLUMN task_id uuid;
-- The baseline used an unnamed target check. Discover it by its exact column family,
-- and fail rather than accidentally dropping an unrelated invariant.
DO $$ DECLARE names text[]; BEGIN
 SELECT array_agg(conname::text) INTO names FROM pg_constraint
 WHERE conrelid='notification_jobs'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%kind%'
 AND pg_get_constraintdef(oid) LIKE '%message_id%'
 AND pg_get_constraintdef(oid) LIKE '%meeting_id%';
 IF coalesce(cardinality(names),0) <> 1 THEN RAISE EXCEPTION 'Unexpected notification target constraint'; END IF;
 EXECUTE format('ALTER TABLE notification_jobs DROP CONSTRAINT %I',names[1]);
END $$;
ALTER TABLE notification_jobs
 ADD CONSTRAINT notification_jobs_announcement_fkey FOREIGN KEY(tenant_id,announcement_id) REFERENCES announcements(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT notification_jobs_task_fkey FOREIGN KEY(tenant_id,task_id) REFERENCES work_tasks(tenant_id,id) ON DELETE CASCADE,
 ADD CONSTRAINT notification_jobs_target_check CHECK (
  (kind IN ('direct_message','channel_message','meeting_message') AND message_id IS NOT NULL AND meeting_id IS NULL AND announcement_id IS NULL AND task_id IS NULL) OR
  (kind IN ('meeting_invite','missed_call') AND meeting_id IS NOT NULL AND message_id IS NULL AND announcement_id IS NULL AND task_id IS NULL) OR
  (kind = 'announcement_published' AND announcement_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND task_id IS NULL) OR
  (kind IN ('task_assigned','task_reassigned','task_submitted','task_approved','task_rejected','task_cancelled') AND task_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND announcement_id IS NULL)
 );
CREATE INDEX notification_jobs_announcement_idx ON notification_jobs(tenant_id,announcement_id);
CREATE INDEX notification_jobs_task_idx ON notification_jobs(tenant_id,task_id);
-- Existing table-level runtime grants and FORCE RLS cover the added columns.
COMMIT;
