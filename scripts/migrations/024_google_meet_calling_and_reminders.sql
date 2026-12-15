-- Additive, idempotent migration for aConnect Google Meet calling & multi-stage reminders
CREATE TABLE IF NOT EXISTS connect_calls (
  id VARCHAR(100) PRIMARY KEY,
  workspace_id VARCHAR(80) NOT NULL DEFAULT 'ws_aven_default',
  conversation_id VARCHAR(100),
  meeting_id VARCHAR(100),
  caller_user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caller_name VARCHAR(180) NOT NULL DEFAULT '',
  caller_email VARCHAR(255) NOT NULL DEFAULT '',
  caller_department VARCHAR(120) DEFAULT '',
  call_mode VARCHAR(20) NOT NULL DEFAULT 'video',
  call_scope VARCHAR(20) NOT NULL DEFAULT 'direct',
  title VARCHAR(240) NOT NULL DEFAULT 'Google Meet Call',
  meet_link TEXT NOT NULL DEFAULT '',
  google_organizer_email VARCHAR(255) DEFAULT '',
  status VARCHAR(30) NOT NULL DEFAULT 'ringing',
  timeout_seconds INT NOT NULL DEFAULT 45,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  idempotency_key VARCHAR(120) UNIQUE,
  ended_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_connect_calls_status_expires
  ON connect_calls(workspace_id, status, expires_at);

CREATE TABLE IF NOT EXISTS connect_call_participants (
  call_id VARCHAR(100) NOT NULL REFERENCES connect_calls(id) ON DELETE CASCADE,
  user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name VARCHAR(180) NOT NULL DEFAULT '',
  user_email VARCHAR(255) NOT NULL DEFAULT '',
  state VARCHAR(30) NOT NULL DEFAULT 'ringing',
  responded_at TIMESTAMP WITH TIME ZONE,
  joined_link_at TIMESTAMP WITH TIME ZONE,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (call_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_connect_call_part_user_state
  ON connect_call_participants(user_id, state);
