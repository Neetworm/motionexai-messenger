-- O-04 durable messaging. Tenant-scoped RLS and composite tenant FKs apply throughout.
CREATE TABLE "conversations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "tenant_id" UUID NOT NULL,
  "kind" VARCHAR(16) NOT NULL, "channel_id" UUID,
  "participant_a_id" UUID, "participant_b_id" UUID,
  "next_sequence" BIGINT NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "conversations_kind_check" CHECK (("kind" = 'direct' AND "channel_id" IS NULL AND "participant_a_id" IS NOT NULL AND "participant_b_id" IS NOT NULL AND "participant_a_id" < "participant_b_id") OR ("kind" = 'channel' AND "channel_id" IS NOT NULL AND "participant_a_id" IS NULL AND "participant_b_id" IS NULL)),
  CONSTRAINT "conversations_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "conversations_channel_fkey" FOREIGN KEY ("tenant_id", "channel_id") REFERENCES "channels"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "conversations_participant_a_fkey" FOREIGN KEY ("tenant_id", "participant_a_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "conversations_participant_b_fkey" FOREIGN KEY ("tenant_id", "participant_b_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "conversations_tenant_id_uq" ON "conversations"("tenant_id", "id");
CREATE UNIQUE INDEX "uq_conversations_channel" ON "conversations"("tenant_id", "channel_id");
CREATE UNIQUE INDEX "uq_conversations_direct_pair" ON "conversations"("tenant_id", "participant_a_id", "participant_b_id");
CREATE TABLE "messages" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "tenant_id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL, "sender_membership_id" UUID NOT NULL,
  "client_message_id" VARCHAR(128) NOT NULL, "sequence" BIGINT NOT NULL,
  "content" VARCHAR(10000) NOT NULL, "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "messages_tenant_fkey" FOREIGN KEY ("tenant_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
  CONSTRAINT "messages_conversation_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversations"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "messages_sender_fkey" FOREIGN KEY ("tenant_id", "sender_membership_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "messages_size_check" CHECK (length("content") BETWEEN 1 AND 10000)
);
CREATE UNIQUE INDEX "messages_tenant_id_uq" ON "messages"("tenant_id", "id");
CREATE UNIQUE INDEX "messages_idempotency_uq" ON "messages"("tenant_id", "sender_membership_id", "client_message_id");
CREATE UNIQUE INDEX "messages_sequence_uq" ON "messages"("tenant_id", "conversation_id", "sequence");
CREATE INDEX "messages_history_idx" ON "messages"("tenant_id", "conversation_id", "sequence" DESC);
CREATE TABLE "message_receipts" (
  "tenant_id" UUID NOT NULL, "conversation_id" UUID NOT NULL, "membership_id" UUID NOT NULL,
  "last_delivered_sequence" BIGINT NOT NULL DEFAULT 0, "last_read_sequence" BIGINT NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "message_receipts_pkey" PRIMARY KEY ("tenant_id", "conversation_id", "membership_id"),
  CONSTRAINT "message_receipts_conversation_fkey" FOREIGN KEY ("tenant_id", "conversation_id") REFERENCES "conversations"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "message_receipts_membership_fkey" FOREIGN KEY ("tenant_id", "membership_id") REFERENCES "memberships"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "message_receipts_cursor_check" CHECK ("last_read_sequence" <= "last_delivered_sequence")
);
CREATE TABLE "message_outbox" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(), "tenant_id" UUID NOT NULL, "message_id" UUID NOT NULL,
  "event_type" VARCHAR(64) NOT NULL, "payload" JSONB NOT NULL, "attempts" INTEGER NOT NULL DEFAULT 0,
  "available_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP, "claimed_at" TIMESTAMPTZ(6),
  "processed_at" TIMESTAMPTZ(6), "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "message_outbox_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "message_outbox_message_fkey" FOREIGN KEY ("tenant_id", "message_id") REFERENCES "messages"("tenant_id", "id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "message_outbox_message_event_uq" ON "message_outbox"("tenant_id", "message_id", "event_type");
CREATE INDEX "message_outbox_pending_idx" ON "message_outbox"("tenant_id", "processed_at", "available_at");
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['conversations','messages','message_receipts','message_outbox'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t || '_tenant_rls', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO motionexai_app', t);
  END LOOP;
END $$;
