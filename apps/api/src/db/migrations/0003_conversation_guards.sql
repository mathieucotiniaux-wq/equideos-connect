-- Conversations : aucun message effacé ni réécrit. Seul le masquage (modération du CRC) modifie un message.
CREATE TRIGGER conversation_no_delete BEFORE DELETE ON conversation FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER conversation_message_no_delete BEFORE DELETE ON conversation_message FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER message_report_no_delete BEFORE DELETE ON message_report FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON conversation, conversation_read, message_report TO equideos_app';
    EXECUTE 'GRANT SELECT, INSERT ON conversation_message TO equideos_app';
    EXECUTE 'GRANT UPDATE (hidden_at, hidden_by, hidden_reason) ON conversation_message TO equideos_app';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO equideos_app';
  END IF;
END $$;
