"""Per revision local topic fits and scoped evidence."""

from alembic import op

revision = "003_topics"
down_revision = "002_notes"


def upgrade() -> None:
    op.execute("""
    CREATE TABLE topic_runs(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,revision_id uuid NOT NULL,
      actor_id uuid NOT NULL,run_id uuid NOT NULL,job_id uuid NOT NULL UNIQUE,
      state text NOT NULL CHECK(state IN ('pending','running','ok','insufficient_data','unreliable','failed','cancelled')),
      window_count integer NOT NULL,corpus_hash text NOT NULL,segmenter text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,
      result jsonb,error_code text,
      PRIMARY KEY(workspace_id,meeting_id,revision_id,run_id),
      FOREIGN KEY(workspace_id,meeting_id,revision_id) REFERENCES transcript_revisions ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX active_topics ON topic_runs(workspace_id,meeting_id,revision_id) WHERE state NOT IN ('failed','cancelled');
    CREATE INDEX topic_work ON topic_runs(workspace_id,actor_id,state,created_at);
    CREATE TABLE topic_sources(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,revision_id uuid NOT NULL,run_id uuid NOT NULL,
      window_no integer NOT NULL,segment_id uuid NOT NULL,
      PRIMARY KEY(workspace_id,meeting_id,revision_id,run_id,segment_id),
      FOREIGN KEY(workspace_id,meeting_id,revision_id,run_id) REFERENCES topic_runs ON DELETE CASCADE,
      FOREIGN KEY(workspace_id,meeting_id,revision_id,segment_id) REFERENCES transcript_segments(workspace_id,meeting_id,revision_id,segment_id) ON DELETE CASCADE
    );
    """)


def downgrade() -> None:
    op.drop_table("topic_sources")
    op.drop_table("topic_runs")
