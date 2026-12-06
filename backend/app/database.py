"""
database.py - MySQL schema, connection setup, and transactional database helpers.

Uses SQLAlchemy Core + PyMySQL configured via DATABASE_URL.
"""
import os
from pathlib import Path

import certifi

import pandas as pd
from dotenv import load_dotenv
from sqlalchemy import (
    Column,
    DateTime,
    Double,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    UniqueConstraint,
    create_engine,
    delete,
    func,
    select,
    text,
)
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

PROJECT_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(PROJECT_ROOT / ".env")
load_dotenv()


# =====================================================================
# 1. CONNECTION
# =====================================================================

def _normalize_database_url(raw_url: str) -> str:
    """Validate DATABASE_URL and normalize mysql:// to mysql+pymysql://."""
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

# TiDB Cloud requires TLS with a verified CA bundle; local MySQL can set DB_SSL=false.
connect_args = {}
if os.getenv("DB_SSL", "").lower() == "true" or "tidbcloud.com" in DATABASE_URL:
    connect_args = {"ssl": {"ca": certifi.where()}}

engine = create_engine(DATABASE_URL, pool_pre_ping=True, pool_recycle=300, connect_args=connect_args)
name = engine.dialect.name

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

    # Only populated if the uploaded CSV has a 'y' or 'actual_outcome' column; never used for prediction.
    Column("true_outcome", String(20)),
)
Index("ix_customers_rank", customers.c.campaign_id, customers.c.rank)

campaign_plans = Table(
    "campaign_plans", metadata,
    Column("campaign_id", Integer, ForeignKey("campaigns.id"), primary_key=True),
    Column("target_subscriptions", Integer),
    Column("calling_capacity", Integer),
    Column("planned_count", Integer, nullable=False),
    Column("shortlist_source", String(20), nullable=False),
    Column("updated_at", DateTime, server_default=func.now(), onupdate=func.now()),
)

campaign_shortlist = Table(
    "campaign_shortlist", metadata,
    Column("campaign_id", Integer, primary_key=True),
    Column("record_id", String(20), primary_key=True),
    Column("shortlist_order", Integer, nullable=False),
    ForeignKeyConstraint(
        ["campaign_id", "record_id"],
        ["customers.campaign_id", "customers.record_id"],
        name="fk_shortlist_customer",
    ),
)
Index("ix_campaign_shortlist_order", campaign_shortlist.c.campaign_id, campaign_shortlist.c.shortlist_order)

campaign_employees = Table(
    "campaign_employees", metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("campaign_id", Integer, ForeignKey("campaigns.id"), nullable=False),
    Column("name", String(120), nullable=False),
    Column("display_order", Integer, nullable=False, default=0),
    Column("created_at", DateTime, server_default=func.now()),
    UniqueConstraint("campaign_id", "name", name="uq_campaign_employees_name"),
    UniqueConstraint("campaign_id", "id", name="uq_campaign_employees_campaign_id"),
)
Index(
    "ix_campaign_employees_order",
    campaign_employees.c.campaign_id,
    campaign_employees.c.display_order,
    campaign_employees.c.id,
)

customer_assignments = Table(
    "customer_assignments", metadata,
    Column("campaign_id", Integer, primary_key=True),
    Column("record_id", String(20), primary_key=True),
    Column("employee_id", Integer, nullable=False),
    Column("assigned_order", Integer, nullable=False),
    Column("assigned_at", DateTime, server_default=func.now()),
    ForeignKeyConstraint(
        ["campaign_id", "record_id"],
        ["customers.campaign_id", "customers.record_id"],
        name="fk_assignment_customer",
    ),
    ForeignKeyConstraint(
        ["campaign_id", "employee_id"],
        ["campaign_employees.campaign_id", "campaign_employees.id"],
        name="fk_assignment_employee",
    ),
)
Index(
    "ix_customer_assignments_emp_order",
    customer_assignments.c.campaign_id,
    customer_assignments.c.employee_id,
    customer_assignments.c.assigned_order,
)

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
        table.to_sql("customers", connection, if_exists="append", index=False, chunksize=2000)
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
# 5. WORKSPACE PERSISTENCE (PLANS, SHORTLISTS, EMPLOYEES, ASSIGNMENTS)
# =====================================================================

class DuplicateEmployeeError(ValueError):
    """Raised when adding an employee name that already exists in a campaign."""


def _format_customer_row(row):
    """Normalize probability fields and add percentage value for API responses."""
    item = dict(row)
    prob = float(item.get("subscription_probability") or 0.0)
    item["subscription_probability"] = prob
    item["subscription_probability_pct"] = round(prob * 100, 2)
    return item


def _build_employee_assignments(employees, assignment_rows):
    """Group persisted assignment rows into per-employee summaries."""
    if not assignment_rows:
        return []

    by_employee = {emp["id"]: [] for emp in employees}
    for row in assignment_rows:
        emp_id = row["employee_id"]
        if emp_id in by_employee:
            by_employee[emp_id].append(_format_customer_row(row))

    assignments = []
    for emp in employees:
        assigned_customers = by_employee.get(emp["id"], [])
        counts = {"P1": 0, "P2": 0, "P3": 0, "P4": 0}
        expected_subs = 0.0
        for customer in assigned_customers:
            band = customer.get("priority_band")
            if band in counts:
                counts[band] += 1
            expected_subs += float(customer.get("subscription_probability") or 0.0)
        assignments.append({
            "employee_id": emp["id"],
            "name": emp["name"],
            "display_order": emp["display_order"],
            "customers": assigned_customers,
            "counts": counts,
            "expected_subscriptions": round(expected_subs, 6),
        })
    return assignments


def _read_workspace_with_connection(connection, campaign_id):
    """Fetch plan, shortlist, employees, and assignments using an open DB connection."""
    plan_row = connection.execute(
        select(
            campaign_plans.c.campaign_id,
            campaign_plans.c.target_subscriptions,
            campaign_plans.c.calling_capacity,
            campaign_plans.c.planned_count,
            campaign_plans.c.shortlist_source,
            campaign_plans.c.updated_at,
        ).where(campaign_plans.c.campaign_id == campaign_id)
    ).mappings().first()

    shortlist_rows = connection.execute(
        select(
            customers.c.rank,
            customers.c.record_id,
            customers.c.customer_id,
            customers.c.probability.label("subscription_probability"),
            customers.c.band.label("priority_band"),
            campaign_shortlist.c.shortlist_order,
        )
        .select_from(
            campaign_shortlist.join(
                customers,
                (campaign_shortlist.c.campaign_id == customers.c.campaign_id)
                & (campaign_shortlist.c.record_id == customers.c.record_id),
            )
        )
        .where(campaign_shortlist.c.campaign_id == campaign_id)
        .order_by(campaign_shortlist.c.shortlist_order)
    ).mappings().all()

    employee_rows = connection.execute(
        select(
            campaign_employees.c.id,
            campaign_employees.c.campaign_id,
            campaign_employees.c.name,
            campaign_employees.c.display_order,
            campaign_employees.c.created_at,
        )
        .where(campaign_employees.c.campaign_id == campaign_id)
        .order_by(campaign_employees.c.display_order, campaign_employees.c.id)
    ).mappings().all()

    assignment_rows = connection.execute(
        select(
            customer_assignments.c.employee_id,
            customer_assignments.c.assigned_order,
            customers.c.rank,
            customers.c.record_id,
            customers.c.customer_id,
            customers.c.probability.label("subscription_probability"),
            customers.c.band.label("priority_band"),
        )
        .select_from(
            customer_assignments.join(
                customers,
                (customer_assignments.c.campaign_id == customers.c.campaign_id)
                & (customer_assignments.c.record_id == customers.c.record_id),
            )
        )
        .where(customer_assignments.c.campaign_id == campaign_id)
        .order_by(customer_assignments.c.employee_id, customer_assignments.c.assigned_order)
    ).mappings().all()

    employees = [dict(row) for row in employee_rows]
    shortlist_customers = [_format_customer_row(row) for row in shortlist_rows]
    assignments = _build_employee_assignments(employees, assignment_rows)

    return {
        "plan": dict(plan_row) if plan_row else None,
        "shortlist_customers": shortlist_customers,
        "employees": employees,
        "assignments": assignments,
    }


def get_campaign_workspace(campaign_id):
    """Return saved plan, full shortlist, employees, and customer assignments for a campaign."""
    with engine.connect() as connection:
        return _read_workspace_with_connection(connection, campaign_id)


def save_campaign_plan(campaign_id, target_subscriptions, calling_capacity, shortlist_source, record_ids):
    """Persist campaign planning inputs and exact shortlist membership in one transaction.
    Clears prior customer assignments so stale allocations are never kept for a changed shortlist."""
    if shortlist_source not in ("plan", "manual"):
        raise ValueError("shortlist_source must be 'plan' or 'manual'.")

    unique_ids = list(dict.fromkeys(str(rid).strip() for rid in record_ids if str(rid).strip()))

    with engine.begin() as connection:
        # Clear previous plan, shortlist, and stale assignments inside this transaction.
        # If validation below raises an error, the transaction rolls back everything cleanly.
        connection.execute(delete(customer_assignments).where(customer_assignments.c.campaign_id == campaign_id))
        connection.execute(delete(campaign_shortlist).where(campaign_shortlist.c.campaign_id == campaign_id))
        connection.execute(delete(campaign_plans).where(campaign_plans.c.campaign_id == campaign_id))

        if unique_ids:
            existing_rows = connection.execute(
                select(customers.c.record_id).where(
                    (customers.c.campaign_id == campaign_id)
                    & (customers.c.record_id.in_(unique_ids))
                )
            ).scalars().all()
            existing_set = set(existing_rows)
            missing = [rid for rid in unique_ids if rid not in existing_set]
            if missing:
                raise ValueError(
                    f"Invalid customer record_id(s) for campaign {campaign_id}: {', '.join(missing[:5])}"
                )

        connection.execute(
            campaign_plans.insert().values(
                campaign_id=campaign_id,
                target_subscriptions=target_subscriptions,
                calling_capacity=calling_capacity,
                planned_count=len(unique_ids),
                shortlist_source=shortlist_source,
            )
        )

        if unique_ids:
            shortlist_items = [
                {
                    "campaign_id": campaign_id,
                    "record_id": rid,
                    "shortlist_order": index,
                }
                for index, rid in enumerate(unique_ids, start=1)
            ]
            connection.execute(campaign_shortlist.insert(), shortlist_items)

        return _read_workspace_with_connection(connection, campaign_id)


def list_campaign_employees(campaign_id):
    """Return ordered employee roster for a campaign."""
    stmt = (
        select(
            campaign_employees.c.id,
            campaign_employees.c.campaign_id,
            campaign_employees.c.name,
            campaign_employees.c.display_order,
            campaign_employees.c.created_at,
        )
        .where(campaign_employees.c.campaign_id == campaign_id)
        .order_by(campaign_employees.c.display_order, campaign_employees.c.id)
    )
    with engine.connect() as connection:
        return [dict(row) for row in connection.execute(stmt).mappings()]


def add_campaign_employee(campaign_id, employee_name):
    """Add an employee to a campaign with a stable database ID and unique name."""
    clean_name = " ".join((employee_name or "").strip().split())
    if not clean_name:
        raise ValueError("Employee name cannot be empty.")
    if len(clean_name) > 120:
        raise ValueError("Employee name must be 120 characters or fewer.")

    with engine.begin() as connection:
        duplicate = connection.execute(
            select(campaign_employees.c.id).where(
                (campaign_employees.c.campaign_id == campaign_id)
                & (func.lower(campaign_employees.c.name) == clean_name.lower())
            )
        ).first()
        if duplicate is not None:
            raise DuplicateEmployeeError(f"Employee '{clean_name}' already exists in this campaign.")

        max_order = connection.execute(
            select(func.max(campaign_employees.c.display_order)).where(
                campaign_employees.c.campaign_id == campaign_id
            )
        ).scalar()
        next_order = (int(max_order) if max_order is not None else 0) + 1

        try:
            result = connection.execute(
                campaign_employees.insert().values(
                    campaign_id=campaign_id,
                    name=clean_name,
                    display_order=next_order,
                )
            )
        except IntegrityError as exc:
            raise DuplicateEmployeeError(f"Employee '{clean_name}' already exists in this campaign.") from exc

        employee_id = result.inserted_primary_key[0]
        row = connection.execute(
            select(
                campaign_employees.c.id,
                campaign_employees.c.campaign_id,
                campaign_employees.c.name,
                campaign_employees.c.display_order,
                campaign_employees.c.created_at,
            ).where(campaign_employees.c.id == employee_id)
        ).mappings().first()
        return dict(row)


def rename_campaign_employee(campaign_id, employee_id, employee_name):
    """Rename an existing employee inside a campaign while keeping their database ID."""
    clean_name = " ".join((employee_name or "").strip().split())
    if not clean_name:
        raise ValueError("Employee name cannot be empty.")
    if len(clean_name) > 120:
        raise ValueError("Employee name must be 120 characters or fewer.")

    with engine.begin() as connection:
        existing = connection.execute(
            select(campaign_employees.c.id).where(
                (campaign_employees.c.campaign_id == campaign_id)
                & (campaign_employees.c.id == employee_id)
            )
        ).first()
        if existing is None:
            return None

        duplicate = connection.execute(
            select(campaign_employees.c.id).where(
                (campaign_employees.c.campaign_id == campaign_id)
                & (campaign_employees.c.id != employee_id)
                & (func.lower(campaign_employees.c.name) == clean_name.lower())
            )
        ).first()
        if duplicate is not None:
            raise DuplicateEmployeeError(f"Employee '{clean_name}' already exists in this campaign.")

        try:
            connection.execute(
                campaign_employees.update()
                .where(
                    (campaign_employees.c.campaign_id == campaign_id)
                    & (campaign_employees.c.id == employee_id)
                )
                .values(name=clean_name)
            )
        except IntegrityError as exc:
            raise DuplicateEmployeeError(f"Employee '{clean_name}' already exists in this campaign.") from exc

        return _read_workspace_with_connection(connection, campaign_id)


def delete_campaign_employee(campaign_id, employee_id):
    """Remove an employee and their assignments in one transaction without touching the shortlist."""
    with engine.begin() as connection:
        exists = connection.execute(
            select(campaign_employees.c.id).where(
                (campaign_employees.c.campaign_id == campaign_id)
                & (campaign_employees.c.id == employee_id)
            )
        ).first()
        if exists is None:
            return False

        connection.execute(
            delete(customer_assignments).where(
                (customer_assignments.c.campaign_id == campaign_id)
                & (customer_assignments.c.employee_id == employee_id)
            )
        )
        connection.execute(
            delete(campaign_employees).where(
                (campaign_employees.c.campaign_id == campaign_id)
                & (campaign_employees.c.id == employee_id)
            )
        )
        return True


def allocate_campaign_assignments(campaign_id):
    """Allocate all shortlisted customers across saved campaign employees using round-robin."""
    with engine.begin() as connection:
        employees = connection.execute(
            select(
                campaign_employees.c.id,
                campaign_employees.c.name,
                campaign_employees.c.display_order,
            )
            .where(campaign_employees.c.campaign_id == campaign_id)
            .order_by(campaign_employees.c.display_order, campaign_employees.c.id)
        ).mappings().all()

        if not employees:
            raise ValueError("Add at least one employee before allocating customers.")

        shortlist_rows = connection.execute(
            select(
                campaign_shortlist.c.record_id,
                campaign_shortlist.c.shortlist_order,
            )
            .where(campaign_shortlist.c.campaign_id == campaign_id)
            .order_by(campaign_shortlist.c.shortlist_order)
        ).mappings().all()

        if not shortlist_rows:
            raise ValueError("Save a campaign shortlist on Plan or Customers before allocating.")

        connection.execute(
            delete(customer_assignments).where(customer_assignments.c.campaign_id == campaign_id)
        )

        per_employee_order = {emp["id"]: 0 for emp in employees}
        assignment_rows = []
        for idx, customer in enumerate(shortlist_rows):
            employee = employees[idx % len(employees)]
            emp_id = employee["id"]
            per_employee_order[emp_id] += 1
            assignment_rows.append({
                "campaign_id": campaign_id,
                "record_id": customer["record_id"],
                "employee_id": emp_id,
                "assigned_order": per_employee_order[emp_id],
            })

        connection.execute(customer_assignments.insert(), assignment_rows)
        return _read_workspace_with_connection(connection, campaign_id)


# =====================================================================
# 6. DELETE
# =====================================================================

def delete_campaign(campaign_id):
    """Delete a campaign and all related planning, employee, and customer rows. Returns True if it existed."""
    with engine.begin() as connection:
        connection.execute(delete(customer_assignments).where(customer_assignments.c.campaign_id == campaign_id))
        connection.execute(delete(campaign_shortlist).where(campaign_shortlist.c.campaign_id == campaign_id))
        connection.execute(delete(campaign_employees).where(campaign_employees.c.campaign_id == campaign_id))
        connection.execute(delete(campaign_plans).where(campaign_plans.c.campaign_id == campaign_id))
        connection.execute(delete(customers).where(customers.c.campaign_id == campaign_id))
        result = connection.execute(delete(campaigns).where(campaigns.c.id == campaign_id))
    return result.rowcount > 0
