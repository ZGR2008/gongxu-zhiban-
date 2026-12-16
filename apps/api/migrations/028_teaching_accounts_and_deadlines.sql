-- Sessions issued before this migration remain valid until their next revocation or expiry.
ALTER TABLE users ADD COLUMN session_epoch integer NOT NULL DEFAULT 0;
CREATE INDEX user_sessions_expiry ON user_sessions (expires_at, token_hash);
CREATE TABLE account_password_resets (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  issued_by uuid NOT NULL REFERENCES users(id)
);
CREATE INDEX account_password_resets_expiry ON account_password_resets (expires_at);
-- A suggested deadline belongs to the immutable assignment version a student actually accepted.
ALTER TABLE teaching_assignment_versions ADD COLUMN suggested_due_at timestamptz;
CREATE INDEX teaching_submissions_recent ON teaching_submissions (created_at DESC, id DESC);
CREATE INDEX teaching_classes_teacher ON teaching_classes (teacher_id, id);
CREATE INDEX teaching_assignments_class ON teaching_assignments (class_id, id);
