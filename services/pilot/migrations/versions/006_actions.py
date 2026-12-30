"""Manual task state linked to a reviewed item and its evidence."""

from alembic import op

revision = "006_actions"
down_revision = "005_manual_asr"


def upgrade() -> None:
    op.execute("""CREATE TABLE action_reviews(
    id uuid PRIMARY KEY, workspace_id uuid NOT NULL, actor_id uuid NOT NULL,
    meeting_id uuid NOT NULL,revision_id uuid NOT NULL,summary_id uuid NOT NULL,
    item_no integer NOT NULL,segment_id uuid NOT NULL,
    owner text, due_date date, version integer NOT NULL DEFAULT 1,
    status text NOT NULL CHECK(status IN ('todo','in_progress','done','dismissed')),
    UNIQUE(workspace_id,actor_id,summary_id,item_no),
    FOREIGN KEY(workspace_id,meeting_id,revision_id,summary_id,item_no,segment_id)
    REFERENCES summary_evidence ON DELETE CASCADE)""")


def downgrade() -> None:
    op.drop_table("action_reviews")
