"""Preserve manual issue groups as sets of existing evidence-bound issue IDs."""

from alembic import op

revision = "008_issue_merge"
down_revision = "007_asr_language"


def upgrade() -> None:
    op.execute("""ALTER TABLE issue_reviews ADD COLUMN combined_ids uuid[]
        CHECK(combined_ids IS NULL OR cardinality(combined_ids)>=2)""")


def downgrade() -> None:
    op.drop_column("issue_reviews", "combined_ids")
