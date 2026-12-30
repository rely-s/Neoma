"""Persist the requested language across queue retries and restarts."""

from alembic import op

revision = "007_asr_language"
down_revision = "006_actions"


def upgrade() -> None:
    op.execute("""ALTER TABLE asr_jobs ADD COLUMN requested_language text NOT NULL
        DEFAULT 'auto' CHECK(requested_language IN ('auto','id','en'))""")


def downgrade() -> None:
    op.drop_column("asr_jobs", "requested_language")
