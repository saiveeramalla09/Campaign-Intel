"""
database.py - everything that talks to the database.

CampaignIntel uses MySQL as its primary database via SQLAlchemy Core + PyMySQL.
The connection is configured through the environment variable DATABASE_URL:

    mysql+pymysql://user:password@127.0.0.1:3306/campaignintel
"""
import os
from pathlib import Path

import pandas as pd
from dotenv import load_dotenv
from sqlalchemy import (
    Column,
    DateTime,
    Double,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    create_engine,
    func,
    select,
    text,
)
from sqlalchemy.exc import SQLAlchemyError

PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv()


# =====================================================================
# 1. CONNECTION
# =====================================================================

def _normalize_database_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is not set. Configure a MySQL connection URL in .env "
            "(for example: mysql+pymysql://user:password@127.0.0.1:3306/campaignintel)."
        )
    if url.startswith("mysql://"):
        return "mysql+pymysql://" + url[len("mysql://"):]
    if url.startswith("mysql+pymysql://") or url.startswith("sqlite://"):
        return url
    raise RuntimeError(
        "Unsupported DATABASE_URL scheme. CampaignIntel requires MySQL "
        "(use mysql+pymysql://user:password@host:3306/campaignintel)."
    )


DATABASE_URL = _normalize_database_url(os.getenv("DATABASE_URL", ""))
engine = create_engine(DATABASE_URL, pool_pre_ping=True)   # pre_ping: reconnect if the DB connection timed out
name = engine.dialect.name                                  # "mysql" (or "sqlite" in isolated unit tests)


# =====================================================================
# 2. TABLES
# =====================================================================
# campaigns : one row per uploaded file
# customers : one row per customer in that file (input columns + the model's answer)

metadata = MetaData()

campaigns = Table(
    "campaigns", metadata,
    Column("id", Integer, primary_key=True),
    Column("name", String(200), nullable=False),
    Column("filename", String(200)),
    Column("uploaded_at", DateTime, server_default=func.now()),
    Column("model_version", String(100)),
    Column("total_customers", Integer),
)

customers = Table(
    "customers", metadata,
    Column("campaign_id", Integer, ForeignKey("campaigns.id"), primary_key=True),
    Column("record_id", String(20), primary_key=True),       # row-000001 = first row of the file
    Column("customer_id", String(100)),                      # optional ID from the file
    Column("rank", Integer, nullable=False),                 # 1 = most likely to subscribe
    Column("probability", Double, nullable=False),           # 0 to 1 (64-bit DOUBLE in MySQL)
    Column("band", String(2), nullable=False),               # P1 .. P4

    # the 14 model inputs, exactly as uploaded (needed later for reason cards and what-if)
    Column("age", Double), Column("balance", Double), Column("day", Double),
    Column("pdays", Double), Column("previous", Double),
    Column("job", String(50)), Column("marital", String(50)), Column("education", String(50)),
    Column("default", String(50)), Column("housing", String(50)), Column("loan", String(50)),
    Column("contact", String(50)), Column("month", String(50)), Column("poutcome", String(50)),

    # only filled if the uploaded file has a 'y' or 'actual_outcome' column.
    # NEVER used for prediction; only for the replay demo (step 5).
    Column("true_outcome", String(20)),
)
Index("ix_customers_rank", customers.c.campaign_id, customers.c.rank)

try:
    metadata.create_all(engine)    # creates the tables the first time; does nothing if they exist
except SQLAlchemyError as exc:
    raise RuntimeError(
        f"Failed to connect to or initialize the {name} database. "
        "Verify that the MySQL server is running, the target database exists, "
        f"and DATABASE_URL credentials are correct. ({exc.__class__.__name__}: {exc})"
    ) from exc


# =====================================================================
# 3. SAVE
# =====================================================================

def save_campaign(campaign_name, filename, model_version, table):
    """Save one upload. `table` has one row per customer and exactly the columns of `customers`
    (except campaign_id). Everything is saved in ONE transaction: if anything fails, nothing is saved."""
    with engine.begin() as connection:
        result = connection.execute(campaigns.insert().values(
            name=campaign_name, filename=filename,
            model_version=model_version, total_customers=len(table)))
        campaign_id = result.inserted_primary_key[0]

        table = table.assign(campaign_id=campaign_id)
        table.to_sql("customers", connection, if_exists="append", index=False)
    return campaign_id


# =====================================================================
# 4. READ
# =====================================================================

def list_campaigns():
    sql = text("""
        SELECT id, name, filename, uploaded_at, model_version, total_customers
        FROM campaigns
        ORDER BY id DESC
    """)
    with engine.connect() as connection:
        return [dict(row) for row in connection.execute(sql).mappings()]


def get_campaign(campaign_id):
    """One campaign (a dict), or None if there is no such campaign."""
    sql = text("""
        SELECT id, name, filename, uploaded_at, model_version, total_customers
        FROM campaigns
        WHERE id = :campaign_id
    """)
    with engine.connect() as connection:
        row = connection.execute(sql, {"campaign_id": campaign_id}).mappings().first()
    return dict(row) if row else None


def get_customers(campaign_id, limit, offset):
    """A page of customers, best first."""
    stmt = (
        select(
            customers.c.rank,
            customers.c.record_id,
            customers.c.customer_id,
            customers.c.probability.label("subscription_probability"),
            customers.c.band.label("priority_band"),
        )
        .where(customers.c.campaign_id == campaign_id)
        .order_by(customers.c.rank)
        .limit(limit)
        .offset(offset)
    )
    with engine.connect() as connection:
        rows = connection.execute(stmt)
        return [dict(row) for row in rows.mappings()]


# =====================================================================
# 5. DELETE
# =====================================================================

def delete_campaign(campaign_id):
    """Delete a campaign and its customers. Returns True if it existed."""
    with engine.begin() as connection:
        connection.execute(text("DELETE FROM customers WHERE campaign_id = :id"), {"id": campaign_id})
        result = connection.execute(text("DELETE FROM campaigns WHERE id = :id"), {"id": campaign_id})
    return result.rowcount > 0
