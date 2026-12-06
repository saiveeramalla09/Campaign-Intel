"""
main.py - FastAPI ML scoring API, campaign management, and workspace persistence routes.

Validates uploaded CSVs, predicts term-deposit subscription probabilities,
ranks customers into P1-P4 priority bands, and stores results in MySQL.
"""
import json
from io import BytesIO
from pathlib import Path
from typing import Literal, Optional

import joblib
import pandas as pd
import sklearn
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

import database

import os


# =====================================================================
# 1. SETTINGS  (the things you are most likely to change in a demo)
# =====================================================================

ARTIFACTS = Path(__file__).resolve().parent / "artifacts"
MODEL_FILE = ARTIFACTS / "model_pipeline.joblib"
METADATA_FILE = ARTIFACTS / "model_metadata.json"
PROFILE_FILE = ARTIFACTS / "training_profile.json"

# Model input columns. SAME names and SAME order as the notebook.
NUMERIC_FEATURES = ["age", "balance", "day", "pdays", "previous"]
CATEGORICAL_FEATURES = ["job", "marital", "education", "default", "housing",
                        "loan", "contact", "month", "poutcome"]
FEATURES = NUMERIC_FEATURES + CATEGORICAL_FEATURES

# Allowed (min, max) for numeric columns. None = no limit.
NUMERIC_RANGES = {
    "age": (18, 100),
    "day": (1, 31),
    "pdays": (-1, None),      # -1 means "never contacted before"
    "previous": (0, None),
}

# Priority bands: P1 = best 10% of the file, P2 = next 20%, and so on.
PRIORITY_BANDS = [("P1", 0.10), ("P2", 0.30), ("P3", 0.60), ("P4", 1.00)]

# Optional outcome columns in uploaded CSVs (stored for reference only, never used to predict).
OUTCOME_COLUMNS = ["actual_outcome", "y"]

# Web pages allowed to call this API from the browser (add your deployed frontend's address here).
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "http://127.0.0.1:5500,http://localhost:5500").split(",")

DEFAULT_TOP_N = 20
MAX_FILE_MB = 20
MAX_ROWS = 50_000


# =====================================================================
# 2. LOAD THE MODEL (once, when the server starts)
# =====================================================================

metadata = json.loads(METADATA_FILE.read_text(encoding="utf-8"))
known_categories = json.loads(PROFILE_FILE.read_text(encoding="utf-8"))["categorical"]

# The model file only works with the scikit-learn version that saved it.
if metadata["scikit_learn_version"] != sklearn.__version__:
    raise RuntimeError(
        f"scikit-learn mismatch: the model was saved with {metadata['scikit_learn_version']} "
        f"but {sklearn.__version__} is installed. Put scikit-learn=={metadata['scikit_learn_version']} "
        "in requirements.txt and run: pip install -r requirements.txt"
    )

model = joblib.load(MODEL_FILE)

# The model must expect exactly the columns this API sends.
if list(model.feature_names_in_) != FEATURES:
    raise RuntimeError(
        f"Feature mismatch.\nModel expects: {list(model.feature_names_in_)}\nAPI sends:     {FEATURES}"
    )

# The database table must have a column for every model input.
not_in_database = [col for col in FEATURES if col not in database.customers.c.keys()]
if not_in_database:
    raise RuntimeError(f"database.py has no column for: {not_in_database}")

# predict_proba returns one column per class; find the column for "yes".
YES_COLUMN = list(model.classes_).index(metadata["positive_class"]["encoded_value"])

print(f"Loaded {metadata['selected_model']} (scikit-learn {sklearn.__version__}), database: {database.name}")


# =====================================================================
# 3. THE APP
# =====================================================================

app = FastAPI(
    title="Bank Campaign Intelligence - ML API",
    description="Upload a customer CSV to get term-deposit subscription probabilities and a ranked top-N list.",
    version="1.1.0",
)


# Without this, the browser blocks the frontend (port 5500) from calling the API (port 8000).
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["*"], allow_headers=["*"])


@app.get("/")
def home():
    """Return basic API metadata and documentation links."""
    return {"message": "Bank Campaign Intelligence ML API", "docs": "/docs",
            "health": "/health", "prediction_endpoint": "POST /predict-csv"}


@app.get("/health")
def health():
    """Report API readiness, loaded model version, and database dialect."""
    return {"status": "ok", "model_loaded": True,
            "model_version": metadata["model_version"],
            "scikit_learn_version": sklearn.__version__,
            "database": database.name}


@app.get("/model-info")
def model_info():
    """Return model metadata, feature list, and offline test evaluation metrics."""
    return {"model_version": metadata["model_version"],
            "selected_model": metadata["selected_model"],
            "what_is_predicted": metadata["what_is_predicted"],
            "model_features": FEATURES,
            "test_metrics": metadata.get("test_metrics", {}),
            "scikit_learn_version": metadata["scikit_learn_version"]}


# =====================================================================
# 4. HELPERS  (each does one small job)
# =====================================================================

def read_csv_upload(file: UploadFile) -> pd.DataFrame:
    """Read the uploaded file into a table. Stops with a clear error if it is unusable."""
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(400, "Please upload a .csv file.")

    content = file.file.read()
    if not content:
        raise HTTPException(400, "The uploaded CSV is empty.")
    if len(content) > MAX_FILE_MB * 1024 * 1024:
        raise HTTPException(413, f"The CSV is larger than {MAX_FILE_MB} MB.")

    # Accept both comma files and semicolon files (the original UCI file uses ';').
    header = content.split(b"\n")[0].decode("utf-8-sig", errors="ignore")
    separator = ";" if header.count(";") > header.count(",") else ","

    # Text columns are read as text, so "12" or an ID like 007 are not turned into numbers.
    text_columns = CATEGORICAL_FEATURES + ["customer_id"]
    try:
        df = pd.read_csv(BytesIO(content), sep=separator, encoding="utf-8-sig",
                         skipinitialspace=True, dtype={col: str for col in text_columns})
    except Exception as error:
        raise HTTPException(400, f"Could not read the CSV: {error}")

    df.columns = df.columns.str.strip()

    if df.empty:
        raise HTTPException(400, "The CSV has a header but no customer rows.")
    if len(df) > MAX_ROWS:
        raise HTTPException(413, f"The CSV has {len(df)} rows; the limit is {MAX_ROWS}.")
    return df


def check_required_columns(df: pd.DataFrame) -> None:
    """Every model column must be present. Extra columns are allowed (they are just ignored)."""
    missing = [col for col in FEATURES if col not in df.columns]
    if missing:
        raise HTTPException(422, {"message": "The CSV is missing required columns.",
                                  "missing_columns": missing,
                                  "required_columns": FEATURES})


def prepare_model_input(df: pd.DataFrame) -> pd.DataFrame:
    """Keep only the model columns and check the numeric ones (type and allowed range)."""
    X = df[FEATURES].copy()
    bad_rows = {}   # column name -> CSV row numbers that are wrong

    for col in NUMERIC_FEATURES:
        numbers = pd.to_numeric(X[col], errors="coerce")        # "forty" becomes NaN
        not_a_number = X[col].notna() & numbers.isna()           # had a value, but not a number
        low, high = NUMERIC_RANGES.get(col, (None, None))
        too_low = (numbers < low) if low is not None else False
        too_high = (numbers > high) if high is not None else False

        wrong = not_a_number | too_low | too_high
        if wrong.any():
            # +2 because the CSV header is row 1 and counting starts from 0
            bad_rows[col] = [int(i) + 2 for i in wrong.to_numpy().nonzero()[0][:10]]
        X[col] = numbers

    if bad_rows:
        raise HTTPException(422, {"message": "Some numeric values are not numbers or are outside the allowed range.",
                                  "rows_by_column": bad_rows,
                                  "allowed_ranges": NUMERIC_RANGES})
    return X


def make_warnings(df: pd.DataFrame, X: pd.DataFrame) -> list:
    """Things the user should know about, but that do not stop the prediction."""
    notes = []

    extra = [col for col in df.columns if col not in FEATURES and col != "customer_id"]
    if extra:
        notes.append("Ignored columns (not used by the model): " + ", ".join(extra))
    if "customer_id" not in df.columns:
        notes.append("No customer_id column: customers are identified by record_id (row number).")
    outcome_column = find_outcome_column(df)
    if outcome_column:
        notes.append(f"Column '{outcome_column}' was NOT used for prediction and is stored for reference only.")

    for col in CATEGORICAL_FEATURES:
        unseen = sorted(set(X[col].dropna()) - set(known_categories[col]))
        if unseen:
            notes.append(f"Column '{col}' has values the model never saw: {', '.join(unseen[:5])}. "
                         "The model ignores them, so those predictions are less reliable.")
    if X.isna().any().any():
        notes.append("Some cells are blank; they were filled automatically by the model's preprocessing.")
    return notes


def make_record_ids(n: int) -> list:
    """record_id = row number in the uploaded file: row-000001, row-000002, ..."""
    return [f"row-{i + 1:06d}" for i in range(n)]


def find_outcome_column(df: pd.DataFrame):
    """Name of the column holding real outcomes (yes/no), or None."""
    return next((col for col in OUTCOME_COLUMNS if col in df.columns), None)


def rank_customers(df: pd.DataFrame, probabilities) -> pd.DataFrame:
    """Attach probabilities to customers and sort best first."""
    ids = df["customer_id"].fillna("") if "customer_id" in df.columns else [""] * len(df)

    results = pd.DataFrame({
        "record_id": make_record_ids(len(df)),
        "customer_id": ids,
        "subscription_probability": probabilities,
    })

    # kind="stable": customers with equal probability keep their upload order.
    results = results.sort_values("subscription_probability", ascending=False, kind="stable")
    results = results.reset_index(drop=True)
    results.insert(0, "rank", range(1, len(results) + 1))
    results["subscription_probability_pct"] = (results["subscription_probability"] * 100).round(2)

    # Priority band. Customers with the SAME probability must get the SAME band, so the band
    # is based on the best rank inside each group of equal probabilities (calibrated models
    # often give many customers exactly the same probability).
    best_rank_in_group = results.groupby("subscription_probability")["rank"].transform("min")
    position = (best_rank_in_group - 1) / len(results)   # 0.0 for the best customer
    # Work from the last band to the first, so the best band wins.
    results["priority_band"] = PRIORITY_BANDS[-1][0]
    for band, cutoff in reversed(PRIORITY_BANDS):
        results.loc[position < cutoff, "priority_band"] = band
    return results


def build_database_table(df: pd.DataFrame, X: pd.DataFrame, results: pd.DataFrame) -> pd.DataFrame:
    """One row per customer: the model's answer + the inputs, in the layout of the `customers` table."""
    answers = results.rename(columns={"subscription_probability": "probability", "priority_band": "band"})
    answers = answers[["record_id", "customer_id", "rank", "probability", "band"]]

    inputs = X.copy()
    inputs.insert(0, "record_id", make_record_ids(len(X)))
    outcome_column = find_outcome_column(df)
    if outcome_column:
        inputs["true_outcome"] = df[outcome_column].map(lambda v: str(v).strip().lower() if pd.notna(v) else None)
    else:
        inputs["true_outcome"] = None

    return answers.merge(inputs, on="record_id")


# =====================================================================
# 5. THE MAIN ENDPOINT
# =====================================================================

@app.post("/predict-csv")
def predict_csv(
    file: UploadFile = File(..., description="CSV with one customer per row"),
    top_n: int = Form(DEFAULT_TOP_N, ge=1, le=MAX_ROWS, description="How many top customers to shortlist"),
    campaign_name: str = Form("", description="A name for this campaign (default: the file name)"),
):
    """Validate an uploaded CSV, score subscription probabilities, rank customers, and save to MySQL."""
    # 1. read and check the file
    df = read_csv_upload(file)
    check_required_columns(df)
    X = prepare_model_input(df)

    # 2. predict: probability of "yes" for every customer
    probabilities = model.predict_proba(X)[:, YES_COLUMN]

    # 3. rank, and take the top N
    results = rank_customers(df, probabilities)
    returned_n = min(top_n, len(results))
    top_customers = results.head(returned_n)

    # 4. expected subscriptions = sum of the probabilities of the shortlisted customers
    expected_subscriptions = float(top_customers["subscription_probability"].sum())
    expected_rate = expected_subscriptions / returned_n

    # 5. save everything in the database (only after all checks passed)
    campaign_id = database.save_campaign(
        campaign_name.strip() or file.filename, file.filename, metadata["model_version"],
        build_database_table(df, X, results))

    return {
        "campaign_id": campaign_id,
        "filename": file.filename,
        "total_customers": len(results),
        "requested_top_n": top_n,
        "returned_top_n": returned_n,
        "model_version": metadata["model_version"],
        "selected_model": metadata["selected_model"],
        "what_is_predicted": metadata["what_is_predicted"],
        "expected_subscriptions_top_n": round(expected_subscriptions, 4),
        "expected_subscription_rate_top_n": round(expected_rate, 6),
        "warnings": make_warnings(df, X),
        "top_customers": top_customers.to_dict(orient="records"),
        "all_ranked_predictions": results.to_dict(orient="records"),
    }


# =====================================================================
# 6. SAVED CAMPAIGNS (read back from the database)
# =====================================================================

def get_campaign_or_404(campaign_id: int) -> dict:
    """Fetch a campaign by ID or raise HTTP 404 if it does not exist."""
    campaign = database.get_campaign(campaign_id)
    if campaign is None:
        raise HTTPException(404, f"Campaign {campaign_id} not found.")
    return campaign


@app.get("/campaigns")
def list_campaigns():
    """Return all saved campaigns, newest first."""
    return database.list_campaigns()


@app.get("/campaigns/{campaign_id}")
def campaign_summary(campaign_id: int):
    """Return metadata for a single saved campaign."""
    return get_campaign_or_404(campaign_id)


@app.get("/campaigns/{campaign_id}/customers")
def campaign_customers(
    campaign_id: int,
    limit: int = Query(50, ge=1, le=1000, description="How many customers to return"),
    offset: int = Query(0, ge=0, description="How many customers to skip (for the next page)"),
):
    """A page of the ranked customers of a saved campaign (rank 1 first)."""
    campaign = get_campaign_or_404(campaign_id)
    rows = database.get_customers(campaign_id, limit, offset)
    for row in rows:
        row["subscription_probability_pct"] = round(row["subscription_probability"] * 100, 2)
    return {"campaign_id": campaign_id, "total_customers": campaign["total_customers"],
            "limit": limit, "offset": offset, "customers": rows}


@app.delete("/campaigns/{campaign_id}")
def delete_campaign(campaign_id: int):
    """Delete a campaign and all associated customer, plan, employee, and assignment records."""
    get_campaign_or_404(campaign_id)
    database.delete_campaign(campaign_id)
    return {"deleted": campaign_id}


# =====================================================================
# 7. CAMPAIGN PLANNING, EMPLOYEES & CUSTOMER ASSIGNMENTS
# =====================================================================

class CampaignPlanRequest(BaseModel):
    target_subscriptions: Optional[int] = Field(default=None, ge=1, le=MAX_ROWS)
    calling_capacity: Optional[int] = Field(default=None, ge=1, le=MAX_ROWS)
    shortlist_source: Literal["plan", "manual"] = "plan"
    record_ids: list[str] = Field(default_factory=list)


class EmployeeCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)


@app.get("/campaigns/{campaign_id}/workspace")
def campaign_workspace(campaign_id: int):
    """Return saved plan, full shortlist, employees, and customer assignments."""
    get_campaign_or_404(campaign_id)
    return database.get_campaign_workspace(campaign_id)


@app.put("/campaigns/{campaign_id}/plan")
def save_campaign_plan(campaign_id: int, payload: CampaignPlanRequest):
    """Save the active contact plan inputs and complete shortlist for a campaign."""
    get_campaign_or_404(campaign_id)
    try:
        return database.save_campaign_plan(
            campaign_id=campaign_id,
            target_subscriptions=payload.target_subscriptions,
            calling_capacity=payload.calling_capacity,
            shortlist_source=payload.shortlist_source,
            record_ids=payload.record_ids,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/campaigns/{campaign_id}/employees")
def list_campaign_employees(campaign_id: int):
    """List saved employees for a campaign in display order."""
    get_campaign_or_404(campaign_id)
    return database.list_campaign_employees(campaign_id)


@app.post("/campaigns/{campaign_id}/employees", status_code=201)
def create_campaign_employee(campaign_id: int, payload: EmployeeCreateRequest):
    """Add an employee to a campaign roster."""
    get_campaign_or_404(campaign_id)
    try:
        return database.add_campaign_employee(campaign_id, payload.name)
    except database.DuplicateEmployeeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.put("/campaigns/{campaign_id}/employees/{employee_id}")
def update_campaign_employee(campaign_id: int, employee_id: int, payload: EmployeeCreateRequest):
    """Rename an existing employee without changing their ID or assignments."""
    get_campaign_or_404(campaign_id)
    try:
        workspace = database.rename_campaign_employee(campaign_id, employee_id, payload.name)
    except database.DuplicateEmployeeError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if workspace is None:
        raise HTTPException(404, f"Employee {employee_id} not found for campaign {campaign_id}.")
    return workspace


@app.delete("/campaigns/{campaign_id}/employees/{employee_id}")
def remove_campaign_employee(campaign_id: int, employee_id: int):
    """Remove an employee and clear only their assignments while keeping the shortlist."""
    get_campaign_or_404(campaign_id)
    deleted = database.delete_campaign_employee(campaign_id, employee_id)
    if not deleted:
        raise HTTPException(404, f"Employee {employee_id} not found for campaign {campaign_id}.")
    return {
        "deleted_employee_id": employee_id,
        "workspace": database.get_campaign_workspace(campaign_id),
    }


@app.post("/campaigns/{campaign_id}/distribution/allocate")
def allocate_campaign_distribution(campaign_id: int):
    """Run deterministic round-robin allocation on the persisted shortlist and employees."""
    get_campaign_or_404(campaign_id)
    try:
        return database.allocate_campaign_assignments(campaign_id)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
