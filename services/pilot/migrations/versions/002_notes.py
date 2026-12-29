"""Versioned notes, explicit per-request scope and revision-bound citations."""

from alembic import op

revision = "002_notes"
down_revision = "001_asr"


def upgrade() -> None:
    op.execute("""
    ALTER TABLE transcript_segments ADD CONSTRAINT source_scope UNIQUE(workspace_id,meeting_id,revision_id,segment_id);
    CREATE TABLE summaries(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,revision_id uuid NOT NULL,
      id uuid NOT NULL,actor_id uuid NOT NULL, version int NOT NULL DEFAULT 0,
      review_status text NOT NULL DEFAULT 'draft' CHECK(review_status IN ('draft','approved')),
      job_id uuid NOT NULL UNIQUE, status text NOT NULL CHECK(status IN ('running','failed','succeeded','cancelled')),
      provider text NOT NULL,provider_model text NOT NULL,prompt_version text NOT NULL,
      provider_opt_in boolean NOT NULL,notice_version text NOT NULL,requested_at timestamptz NOT NULL DEFAULT now(),
      selected uuid[] NOT NULL,usage_tokens int NOT NULL DEFAULT 0, rejected int NOT NULL DEFAULT 0,
      items jsonb NOT NULL DEFAULT '[]',error_code text,
      PRIMARY KEY(workspace_id,meeting_id,revision_id),
      UNIQUE(workspace_id,meeting_id,revision_id,id),
      FOREIGN KEY(workspace_id,meeting_id,revision_id) REFERENCES transcript_revisions ON DELETE CASCADE
    );
    CREATE TABLE summary_evidence(
      workspace_id uuid NOT NULL,meeting_id uuid NOT NULL,revision_id uuid NOT NULL,
      summary_id uuid NOT NULL,item_no integer NOT NULL,segment_id uuid NOT NULL,
      PRIMARY KEY(workspace_id,meeting_id,revision_id,summary_id,item_no,segment_id),
      FOREIGN KEY(workspace_id,meeting_id,revision_id,summary_id) REFERENCES summaries(workspace_id,meeting_id,revision_id,id) ON DELETE CASCADE,
      FOREIGN KEY(workspace_id,meeting_id,revision_id,segment_id) REFERENCES transcript_segments(workspace_id,meeting_id,revision_id,segment_id) ON DELETE CASCADE
    );
    """)


def downgrade() -> None:
    op.drop_table("summary_evidence")
    op.drop_table("summaries")
    op.drop_constraint("source_scope", "transcript_segments", type_="unique")
