"""Human decisions scoped to the exact set of supporting segments."""

from alembic import op

revision = "004_issues"
down_revision = "003_topics"


def upgrade() -> None:
    op.execute("""CREATE TABLE issue_reviews(
    workspace_id uuid NOT NULL,actor_id uuid NOT NULL,issue_id uuid NOT NULL,
    meeting_ids uuid[] NOT NULL CHECK(cardinality(meeting_ids)>=2),
    status text NOT NULL CHECK(status IN ('unknown','open','resolved','dismissed')),
    PRIMARY KEY(workspace_id,actor_id,issue_id))""")


def downgrade() -> None:
    op.execute("DROP TABLE issue_reviews")
