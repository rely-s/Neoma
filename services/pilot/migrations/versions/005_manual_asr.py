"""Keep legacy attestations intact and record explicit pilot-3 starts."""

from alembic import op

revision = "005_manual_asr"
down_revision = "004_issues"


def upgrade() -> None:
    op.execute("""ALTER TABLE asr_jobs
        DROP CONSTRAINT asr_jobs_consent_version_check,
        ADD CONSTRAINT asr_jobs_consent_version_check
        CHECK(consent_version IN ('pilot-2','pilot-3'))""")


def downgrade() -> None:
    # Fail rather than relabel an existing consent.
    op.execute("""ALTER TABLE asr_jobs
        DROP CONSTRAINT asr_jobs_consent_version_check,
        ADD CONSTRAINT asr_jobs_consent_version_check
        CHECK(consent_version='pilot-2')""")
