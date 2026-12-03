"""Baseline customer storage, including validated adoption of the existing table."""

import sqlalchemy as sa
from alembic import op
from app.migration_schema import ensure_initial_tables

revision = "0001_customers"
down_revision = None
branch_labels = None
depends_on = None


def tables() -> list[sa.Table]:
    metadata = sa.MetaData()
    return [
        sa.Table(
            "customers",
            metadata,
            sa.Column("customer_id", sa.String(64, collation="utf8mb4_bin"), primary_key=True),
            sa.Column("organisation_name", sa.String(255), nullable=False),
            sa.Column("support_email", sa.String(254), nullable=False),
            sa.Column("site", sa.String(255), nullable=False),
            mysql_engine="InnoDB",
            mysql_charset="utf8mb4",
            mysql_collate="utf8mb4_unicode_ci",
        )
    ]


def upgrade() -> None:
    ensure_initial_tables(op.get_bind(), tables())


def downgrade() -> None:
    raise RuntimeError("Forward-only baseline: restore a backup or add a corrective revision")
