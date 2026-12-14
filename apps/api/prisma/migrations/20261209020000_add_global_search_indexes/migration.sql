-- O-05B: indexed PostgreSQL full text search; no new tenant-owned tables.
-- Prisma does not represent expression indexes. Preserve these in migrations.
BEGIN;
CREATE INDEX messages_content_fts_idx ON messages USING GIN (to_tsvector('simple'::regconfig, content));
CREATE INDEX file_assets_metadata_fts_idx ON file_assets USING GIN (to_tsvector('simple'::regconfig, regexp_replace(name,'[._-]+',' ','g') || ' ' || name || ' ' || media_type)) WHERE status='ready' AND NOT storage_removed;
CREATE INDEX users_directory_fts_idx ON users USING GIN (to_tsvector('simple'::regconfig, display_name || ' ' || coalesce(email,'')));
CREATE INDEX departments_metadata_fts_idx ON departments USING GIN (to_tsvector('simple'::regconfig, name || ' ' || coalesce(description,'')));
CREATE INDEX teams_metadata_fts_idx ON teams USING GIN (to_tsvector('simple'::regconfig, name || ' ' || coalesce(description,'')));
CREATE INDEX channels_metadata_fts_idx ON channels USING GIN (to_tsvector('simple'::regconfig, name || ' ' || coalesce(description,'')));
COMMIT;
