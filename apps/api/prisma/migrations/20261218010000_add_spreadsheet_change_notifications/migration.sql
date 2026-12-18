BEGIN;

ALTER TABLE notification_preferences
  ADD COLUMN spreadsheet_changes boolean NOT NULL DEFAULT true;

ALTER TABLE notification_jobs
  DROP CONSTRAINT notification_jobs_target_check;

ALTER TABLE notification_jobs
  ADD CONSTRAINT notification_jobs_target_check CHECK (
    (kind IN ('direct_message','channel_message','meeting_message') AND message_id IS NOT NULL AND meeting_id IS NULL AND announcement_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
    (kind IN ('meeting_invite','missed_call') AND meeting_id IS NOT NULL AND message_id IS NULL AND announcement_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
    (kind = 'announcement_published' AND announcement_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND task_id IS NULL AND spreadsheet_id IS NULL) OR
    (kind IN ('task_assigned','task_reassigned','task_submitted','task_approved','task_rejected','task_cancelled') AND task_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND announcement_id IS NULL AND spreadsheet_id IS NULL) OR
    (kind IN ('spreadsheet_shared','spreadsheet_changed') AND spreadsheet_id IS NOT NULL AND message_id IS NULL AND meeting_id IS NULL AND announcement_id IS NULL AND task_id IS NULL)
  );

COMMIT;
