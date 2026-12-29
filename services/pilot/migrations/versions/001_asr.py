"""Scoped, idempotent pilot transcription queue."""

from alembic import op

revision = "001_asr"
down_revision = None


def upgrade() -> None:
    op.execute("""
    CREATE TABLE asr_jobs(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,actor_id uuid NOT NULL,
      upload_id uuid NOT NULL,job_id uuid NOT NULL UNIQUE,
      consent_version text NOT NULL CHECK(consent_version='pilot-2'),
      attested_at timestamptz NOT NULL,duration_ms integer NOT NULL CHECK(duration_ms BETWEEN 1 AND 7200000),
      status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','succeeded','failed','cancelled')),
      attempts int NOT NULL DEFAULT 0,lease_until timestamptz,generation int NOT NULL DEFAULT 0,
      error_code text,created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(workspace_id,meeting_id)
    );
    CREATE INDEX asr_queue ON asr_jobs(workspace_id,actor_id,status,lease_until);
    CREATE TABLE transcript_revisions(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,id uuid NOT NULL,revision_no int NOT NULL DEFAULT 1,
      model text NOT NULL,model_revision text NOT NULL,language text,created_at timestamptz DEFAULT now(),
      PRIMARY KEY(workspace_id,meeting_id,id),
      UNIQUE(workspace_id,meeting_id,revision_no),
      FOREIGN KEY(workspace_id,meeting_id) REFERENCES asr_jobs ON DELETE CASCADE
    );
    CREATE TABLE transcript_segments(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,revision_id uuid NOT NULL,
      segment_id uuid NOT NULL UNIQUE,seq int NOT NULL,start_ms int NOT NULL CHECK(start_ms>=0),
      end_ms int NOT NULL CHECK(end_ms>start_ms),text text NOT NULL,
      PRIMARY KEY(workspace_id,meeting_id,revision_id,seq),
      FOREIGN KEY(workspace_id,meeting_id,revision_id) REFERENCES transcript_revisions ON DELETE CASCADE
    );
    """)


def downgrade() -> None:
    op.drop_table("transcript_segments")
    op.drop_table("transcript_revisions")
    op.drop_table("asr_jobs")
