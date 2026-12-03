"""Add laptops, agreement metadata, tickets and versioned Markdown guides."""

import sqlalchemy as sa
from alembic import op
from app.migration_schema import ensure_initial_tables
from sqlalchemy.dialects.mysql import LONGTEXT

revision = "0002_mvp_tables"
down_revision = "0001_customers"
branch_labels = None
depends_on = None


def tables() -> list[sa.Table]:
    metadata = sa.MetaData()
    options = {
        "mysql_engine": "InnoDB",
        "mysql_charset": "utf8mb4",
        "mysql_collate": "utf8mb4_unicode_ci",
    }
    identifier = sa.String(64, collation="utf8mb4_bin")
    # Reference only: 0001 owns the customer definition and its creation.
    sa.Table("customers", metadata, sa.Column("customer_id", identifier, primary_key=True))
    laptops = sa.Table(
        "laptops",
        metadata,
        sa.Column("device_id", identifier, primary_key=True),
        sa.Column("customer_id", identifier, nullable=False),
        sa.Column("manufacturer", sa.String(100), nullable=False),
        sa.Column("model", sa.String(255), nullable=False),
        sa.Column("serial_number", sa.String(255), nullable=False),
        sa.Column("operating_system", sa.String(255), nullable=False),
        sa.Column("site", sa.String(255), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.UniqueConstraint("customer_id", "device_id", name="customer_device"),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.customer_id"],
            name="laptop_customer",
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        sa.CheckConstraint("status IN ('active', 'in_repair', 'retired')", name="laptop_status"),
        **options,
    )
    agreements = sa.Table(
        "support_agreements",
        metadata,
        sa.Column("agreement_id", identifier, primary_key=True),
        sa.Column("customer_id", identifier, nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("support_plan", sa.String(64), nullable=False),
        sa.Column("valid_from", sa.Date, nullable=False),
        sa.Column("valid_until", sa.Date, nullable=False),
        sa.Column("pdf_path", sa.String(1024), nullable=False),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.customer_id"],
            name="agreement_customer",
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        sa.CheckConstraint("valid_until >= valid_from", name="agreement_dates"),
        **options,
    )
    sa.Index(
        "customer_validity",
        agreements.c.customer_id,
        agreements.c.valid_from,
        agreements.c.valid_until,
    )
    tickets = sa.Table(
        "support_tickets",
        metadata,
        sa.Column("ticket_id", identifier, primary_key=True),
        sa.Column("customer_id", identifier, nullable=False),
        sa.Column("device_id", identifier, nullable=True),
        sa.Column("opened_at", sa.DateTime, nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("description", sa.Text, nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("resolution", sa.Text, nullable=True),
        sa.ForeignKeyConstraint(
            ["customer_id"],
            ["customers.customer_id"],
            name="ticket_customer",
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["customer_id", "device_id"],
            ["laptops.customer_id", "laptops.device_id"],
            name="ticket_customer_device",
            ondelete="RESTRICT",
            onupdate="RESTRICT",
        ),
        sa.CheckConstraint("status IN ('open', 'resolved')", name="ticket_status"),
        sa.CheckConstraint(
            "status <> 'resolved' OR resolution IS NOT NULL AND CHAR_LENGTH(TRIM(resolution)) > 0",
            name="ticket_resolution",
        ),
        **options,
    )
    sa.Index("customer_device", tickets.c.customer_id, tickets.c.device_id)
    sa.Index("customer_opened", tickets.c.customer_id, tickets.c.opened_at)
    sa.Index("device_opened", tickets.c.device_id, tickets.c.opened_at)
    guides = sa.Table(
        "support_guides",
        metadata,
        sa.Column("guide_id", identifier, primary_key=True),
        sa.Column("version", sa.String(32, collation="utf8mb4_bin"), primary_key=True),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("content_markdown", LONGTEXT, nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("effective_from", sa.Date, nullable=True),
        sa.Column("effective_until", sa.Date, nullable=True),
        sa.Column("updated", sa.Date, nullable=True),
        sa.Column("source_path", sa.String(512, collation="utf8mb4_bin"), nullable=False),
        sa.UniqueConstraint("source_path", name="guide_source_path"),
        sa.CheckConstraint("status IN ('published', 'archived', 'draft')", name="guide_status"),
        sa.CheckConstraint("status = 'draft' OR effective_from IS NOT NULL", name="guide_start"),
        sa.CheckConstraint(
            "effective_until IS NULL OR effective_from IS NOT NULL "
            "AND effective_until >= effective_from",
            name="guide_dates",
        ),
        **options,
    )
    sa.Index("status_effective", guides.c.status, guides.c.effective_from)
    return [laptops, agreements, tickets, guides]


def upgrade() -> None:
    ensure_initial_tables(op.get_bind(), tables())


def downgrade() -> None:
    raise RuntimeError("Forward-only MVP migration: restore a backup or add a corrective revision")
