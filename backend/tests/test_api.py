"""
test_api.py - checks the API without starting a server.

Run:  python test_api.py
Every line starting with PASS worked. The first problem stops the script and says what is wrong.
"""
import io
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fastapi.testclient import TestClient
from sqlalchemy.engine import make_url

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_APP_DIR = PROJECT_ROOT / "backend" / "app"
FIXTURES_DIR = PROJECT_ROOT / "artifacts"

if str(BACKEND_APP_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_APP_DIR))

load_dotenv(PROJECT_ROOT / ".env")
DEV_DATABASE_URL = os.getenv("DATABASE_URL", "").strip()

# Tests use their OWN isolated test database, never the development or production database.
# Configure via TEST_DATABASE_URL (e.g. mysql+pymysql://user:pass@127.0.0.1:3306/campaignintel_test).
DEFAULT_TEST_MYSQL_URL = "mysql+pymysql://root@127.0.0.1:3306/campaignintel_test"
if os.getenv("ALLOW_SQLITE_UNIT_TESTS") == "1" and not os.getenv("TEST_DATABASE_URL"):
    TEMP_DB_FILE = os.path.join(tempfile.mkdtemp(), "test_campaigns.db")
    TEST_DB_URL = "sqlite:///" + TEMP_DB_FILE
else:
    TEST_DB_URL = os.getenv("TEST_DATABASE_URL", DEFAULT_TEST_MYSQL_URL).strip()

parsed_test_url = make_url(TEST_DB_URL)
if DEV_DATABASE_URL and TEST_DB_URL == DEV_DATABASE_URL:
    raise RuntimeError("Refusing to run tests against DATABASE_URL. Point TEST_DATABASE_URL to campaignintel_test.")
if parsed_test_url.get_backend_name() == "mysql":
    db_name = (parsed_test_url.database or "").lower()
    if not db_name or db_name == "campaignintel" or "prod" in db_name or "test" not in db_name:
        raise RuntimeError(
            f"Refusing to run destructive tests against non-test MySQL database '{parsed_test_url.database}'. "
            "Use an isolated test database such as 'campaignintel_test'."
        )

os.environ["DATABASE_URL"] = TEST_DB_URL

import main                      # loading main.py also loads the model and connects to the database
import database

if database.name == "mysql":
    database.metadata.drop_all(database.engine)
    database.metadata.create_all(database.engine)

client = TestClient(main.app)

HEADER = "age,balance,day,pdays,previous,job,marital,education,default,housing,loan,contact,month,poutcome"
ROW = "40,1000,5,-1,0,management,married,tertiary,no,yes,no,cellular,may,unknown"


def upload(csv_text, filename="test.csv", top_n=3, campaign_name=""):
    """Send a CSV (given as text) to /predict-csv and return the response."""
    files = {"file": (filename, io.BytesIO(csv_text.encode("utf-8")), "text/csv")}
    return client.post("/predict-csv", files=files, data={"top_n": str(top_n), "campaign_name": campaign_name})


# ---------------------------------------------------------------------
# A. Features, files and model loading
# ---------------------------------------------------------------------
metadata = json.loads(main.METADATA_FILE.read_text())
assert metadata["model_features"] == main.FEATURES, "metadata features differ from main.py"
assert list(main.model.feature_names_in_) == main.FEATURES, "model features differ from main.py"
for banned in ["duration", "campaign", "y", "customer_id"]:
    assert banned not in main.FEATURES, f"{banned} must not be a model feature"
print("PASS A1: main.py, metadata and the model use the same 14 features in the same order")

assert main.MODEL_FILE.exists() and main.MODEL_FILE.name == "model_pipeline.joblib"
print("PASS A2: model file path in main.py exists:", main.MODEL_FILE.name)

health = client.get("/health").json()
assert health["status"] == "ok" and health["model_loaded"] is True
assert health["scikit_learn_version"] == metadata["scikit_learn_version"]
assert health["database"] in ("mysql", "sqlite")
print("PASS A3: /health ok, scikit-learn", health["scikit_learn_version"], "matches the model, database:", health["database"])

assert client.get("/model-info").status_code == 200 and client.get("/").status_code == 200
print("PASS A4: / and /model-info respond")

# browser access (CORS): the Live Server page may call the API, other websites may not
page = main.ALLOWED_ORIGINS[0]
allowed = client.options("/predict-csv", headers={"Origin": page, "Access-Control-Request-Method": "POST"})
assert allowed.headers["access-control-allow-origin"] == page
assert client.get("/health", headers={"Origin": page}).headers["access-control-allow-origin"] == page
blocked = client.options("/predict-csv", headers={"Origin": "http://other-site.example", "Access-Control-Request-Method": "POST"})
assert "access-control-allow-origin" not in blocked.headers
print("PASS A5: the frontend origin", page, "is allowed by CORS; other websites are not")

# ---------------------------------------------------------------------
# B. Predictions match the notebook's expected values
# ---------------------------------------------------------------------
sample_text = (FIXTURES_DIR / "sample_campaign.csv").read_text()
expected = pd.read_csv(FIXTURES_DIR / "sample_expected_predictions.csv")
# the notebook calls this column subscription_probability (older exports: predicted_probability)
expected_column = "subscription_probability" if "subscription_probability" in expected.columns else "predicted_probability"

response = upload(sample_text, top_n=5)
assert response.status_code == 200, response.text
body = response.json()
by_row = {r["record_id"]: r["subscription_probability"] for r in body["all_ranked_predictions"]}
api_probs = [by_row[f"row-{i + 1:06d}"] for i in range(len(expected))]
assert np.allclose(api_probs, expected[expected_column], atol=1e-9)
print("PASS B1: API probabilities equal the notebook's saved probabilities (", len(expected), "rows )")

# the original UCI file: ';' separator and extra columns the model must NOT use
uci_header = HEADER.replace(",", ";") + ";duration;campaign;y"
uci_row = ROW.replace(",", ";") + ";261;1;no"
r = upload(uci_header + "\n" + uci_row)
assert r.status_code == 200
assert any("duration" in note and "campaign" in note for note in r.json()["warnings"])
print("PASS B2: UCI-style file (';' separator + duration, campaign, y) accepted; extra columns ignored and reported")

# ---------------------------------------------------------------------
# C. Ranking and expected-subscription maths
# ---------------------------------------------------------------------
ranked = body["all_ranked_predictions"]
probs = [r["subscription_probability"] for r in ranked]
assert probs == sorted(probs, reverse=True), "not sorted from highest to lowest"
assert [r["rank"] for r in ranked] == list(range(1, len(ranked) + 1))
print("PASS C1: ranks are 1..n and probabilities are sorted high to low")

assert body["returned_top_n"] == 5 and len(body["top_customers"]) == 5
assert abs(body["expected_subscriptions_top_n"] - sum(probs[:5])) < 1e-3
assert abs(body["expected_subscription_rate_top_n"] - sum(probs[:5]) / 5) < 1e-5
print("PASS C2: expected subscriptions = sum of top-5 probabilities; rate = their average")

assert upload(sample_text, top_n=500).json()["returned_top_n"] == len(expected)
print("PASS C3: top_n larger than the file is capped at the number of customers")

# customer_id must stay attached to the right probability after sorting
rows = [ROW.replace("40,", f"{age},", 1) for age in (25, 40, 55, 70, 85)]
ids = ["A1", "A2", "A3", "A4", "A5"]
csv_with_ids = "customer_id," + HEADER + "\n" + "\n".join(f"{i},{r}" for i, r in zip(ids, rows))
result = upload(csv_with_ids, top_n=5).json()["all_ranked_predictions"]
direct = main.model.predict_proba(pd.read_csv(io.StringIO(HEADER + "\n" + "\n".join(rows)),
                                              dtype={c: str for c in main.CATEGORICAL_FEATURES})[main.FEATURES])[:, main.YES_COLUMN]
for r in result:
    assert abs(r["subscription_probability"] - direct[ids.index(r["customer_id"])]) < 1e-12
print("PASS C4: customer_id stays attached to its own probability after ranking")

same = upload(HEADER + "\n" + "\n".join([ROW] * 4), top_n=4).json()["all_ranked_predictions"]
assert [r["record_id"] for r in same] == ["row-000001", "row-000002", "row-000003", "row-000004"]
print("PASS C5: equal probabilities keep upload order (stable sort)")

# priority bands, tested directly with made-up probabilities
twenty = pd.DataFrame(index=range(20))
distinct = main.rank_customers(twenty, np.linspace(0.90, 0.10, 20))
assert list(distinct["priority_band"]) == ["P1"] * 2 + ["P2"] * 4 + ["P3"] * 6 + ["P4"] * 8
print("PASS C6: 20 customers with different probabilities -> 2 P1, 4 P2, 6 P3, 8 P4")

tied = main.rank_customers(twenty, np.array([0.5, 0.5, 0.5] + list(np.linspace(0.4, 0.05, 17))))
assert list(tied["priority_band"][:3]) == ["P1", "P1", "P1"], "equal probabilities must share one band"
print("PASS C7: three customers with the same probability all get P1 (not P1, P2, P2)")

for probability, group in main.rank_customers(twenty, np.round(np.linspace(0.9, 0.1, 20), 1)).groupby("subscription_probability"):
    assert group["priority_band"].nunique() == 1, f"probability {probability} is split across bands"
print("PASS C8: whenever probabilities are equal, the band is equal")

api_rows = upload(sample_text, top_n=10).json()["all_ranked_predictions"]   # the real model gives many equal probabilities
for probability in {r["subscription_probability"] for r in api_rows}:
    assert len({r["priority_band"] for r in api_rows if r["subscription_probability"] == probability}) == 1
print("PASS C9: real model output on the sample file - equal probability, equal band")

# ---------------------------------------------------------------------
# D. CSV validation: missing, extra and invalid data
# ---------------------------------------------------------------------
no_age = HEADER.replace("age,", "") + "\n" + ROW.split(",", 1)[1]
r = upload(no_age)
assert r.status_code == 422 and r.json()["detail"]["missing_columns"] == ["age"]
print("PASS D1: missing column -> 422 and names the column")

r = upload(HEADER + "\n" + ROW.replace("40,", "forty,", 1))
assert r.status_code == 422 and r.json()["detail"]["rows_by_column"] == {"age": [2]}
print("PASS D2: text in a numeric column -> 422 with the CSV row number")

r = upload(HEADER + "\n" + ROW + "\n" + ROW.replace("40,", "-5,", 1))
assert r.status_code == 422 and r.json()["detail"]["rows_by_column"] == {"age": [3]}
print("PASS D3: age outside the allowed range -> 422 with the CSV row number")

r = upload(HEADER + "\n" + ROW.replace("management", "astronaut"))
assert r.status_code == 200 and any("astronaut" in note for note in r.json()["warnings"])
print("PASS D4: unseen category -> prediction still works, with a warning")

r = upload(HEADER + "\n" + ROW.replace("married", ""))
assert r.status_code == 200 and any("blank" in note for note in r.json()["warnings"])
print("PASS D5: blank cell -> prediction works (model fills it), with a warning")

assert upload("").status_code == 400
assert upload(HEADER + "\n").status_code == 400
assert upload(HEADER + "\n" + ROW, filename="data.txt").status_code == 400
print("PASS D6: empty file, header-only file and non-.csv file -> 400")

r = upload("\ufeff" + HEADER + "\n" + ROW)
assert r.status_code == 200
print("PASS D7: file saved by Excel (with BOM) is read correctly")

r = upload(HEADER.replace(",", ";") + "\n" + ROW.replace(",", ";"))
assert r.status_code == 200 and r.json()["total_customers"] == 1
print("PASS D8: single-row semicolon file works")

r = upload(HEADER + "\n" + ROW.replace("management", " management"))
assert r.status_code == 200 and not any("management" in note for note in r.json()["warnings"])
print("PASS D9: spaces after commas are ignored")

r = client.post("/predict-csv", files={"file": ("a.csv", io.BytesIO((HEADER + "\n" + ROW).encode()), "text/csv")},
                data={"top_n": "0"})
assert r.status_code == 422
print("PASS D10: top_n = 0 -> 422")

# ---------------------------------------------------------------------
# E. Database: saving and reading campaigns
# ---------------------------------------------------------------------
import database
from sqlalchemy import text


def count(sql, **params):
    """Run a COUNT query straight on the database."""
    with database.engine.connect() as connection:
        return connection.execute(text(sql), params).scalar()


campaigns_before = count("SELECT COUNT(*) FROM campaigns")
saved = upload(sample_text, top_n=5, campaign_name="Test campaign").json()
campaign_id = saved["campaign_id"]
assert count("SELECT COUNT(*) FROM campaigns") == campaigns_before + 1
assert count("SELECT COUNT(*) FROM customers WHERE campaign_id = :id", id=campaign_id) == len(expected)
print("PASS E1: an upload creates one campaign and one customer row per CSV row")

summary = client.get(f"/campaigns/{campaign_id}").json()
assert summary["name"] == "Test campaign" and summary["total_customers"] == len(expected)
assert upload(sample_text, filename="named_by_file.csv").json()["campaign_id"] > campaign_id
assert client.get(f"/campaigns/{campaign_id + 1}").json()["name"] == "named_by_file.csv"
assert campaign_id in [c["id"] for c in client.get("/campaigns").json()]
print("PASS E2: /campaigns lists it; the name defaults to the file name")

page = client.get(f"/campaigns/{campaign_id}/customers", params={"limit": 5}).json()
for from_database, from_upload in zip(page["customers"], saved["top_customers"]):
    assert from_database["rank"] == from_upload["rank"]
    assert from_database["record_id"] == from_upload["record_id"]
    assert from_database["subscription_probability"] == from_upload["subscription_probability"]
    assert from_database["priority_band"] == from_upload["priority_band"]
print("PASS E3: what the database returns is exactly what the upload returned")

seen = []
for offset in (0, 4, 8):
    rows = client.get(f"/campaigns/{campaign_id}/customers", params={"limit": 4, "offset": offset}).json()["customers"]
    seen += [r["rank"] for r in rows]
assert seen == list(range(1, len(expected) + 1)), seen
print("PASS E4: pages of 4 give ranks 1..", len(expected), "with no gaps or repeats")

csv_first_row = pd.read_csv(io.StringIO(sample_text), sep=";").iloc[0]
with database.engine.connect() as connection:
    stored = connection.execute(text("SELECT age, job, balance FROM customers WHERE campaign_id = :id AND record_id = 'row-000001'"),
                                {"id": campaign_id}).mappings().first()
assert stored["age"] == csv_first_row["age"] and stored["job"] == csv_first_row["job"] and stored["balance"] == csv_first_row["balance"]
print("PASS E5: the model inputs are stored exactly as uploaded")

for url in (f"/campaigns/999999", f"/campaigns/999999/customers"):
    assert client.get(url).status_code == 404
assert client.delete("/campaigns/999999").status_code == 404
print("PASS E6: unknown campaign -> 404")

campaigns_now = count("SELECT COUNT(*) FROM campaigns")
assert upload(no_age).status_code == 422
assert upload(HEADER + "\n" + ROW.replace("40,", "forty,", 1)).status_code == 422
assert upload("").status_code == 400
assert count("SELECT COUNT(*) FROM campaigns") == campaigns_now
print("PASS E7: a rejected upload saves nothing")

bad_table = pd.DataFrame({"record_id": ["row-000001"], "customer_id": [""], "rank": [1],
                          "probability": [0.5], "band": ["P1"], "not_a_column": [1]})
try:
    database.save_campaign("broken", "broken.csv", "v", bad_table)
    raise AssertionError("saving a broken table should fail")
except AssertionError:
    raise
except Exception:
    pass
assert count("SELECT COUNT(*) FROM campaigns") == campaigns_now
print("PASS E8: if saving fails half-way, nothing is left behind (one transaction)")

with_ids = upload(csv_with_ids, top_n=5, campaign_name="ids").json()
stored_ids = client.get(f"/campaigns/{with_ids['campaign_id']}/customers", params={"limit": 10}).json()["customers"]
assert [r["customer_id"] for r in stored_ids] == [r["customer_id"] for r in with_ids["all_ranked_predictions"]]
assert sorted(r["customer_id"] for r in stored_ids) == ids
print("PASS E9: customer_id is saved next to the right probability")

assert count("SELECT COUNT(*) FROM customers WHERE campaign_id = :id AND true_outcome IN ('yes', 'no')", id=campaign_id) == len(expected)
no_outcome = upload(HEADER + "\n" + ROW, campaign_name="no y").json()
assert count("SELECT COUNT(*) FROM customers WHERE campaign_id = :id AND true_outcome IS NULL", id=no_outcome["campaign_id"]) == 1
assert any("NOT used for prediction" in note for note in saved["warnings"])
print("PASS E10: a y column is stored for the replay demo only (and reported); no y column -> empty")

assert client.delete(f"/campaigns/{campaign_id}").json() == {"deleted": campaign_id}
assert client.get(f"/campaigns/{campaign_id}").status_code == 404
assert count("SELECT COUNT(*) FROM customers WHERE campaign_id = :id", id=campaign_id) == 0
print("PASS E11: delete removes the campaign and all its customers")

# ---------------------------------------------------------------------
# F. Campaign planning, shortlist, employees & customer assignment persistence
# ---------------------------------------------------------------------
from sqlalchemy.exc import IntegrityError

# Build a 25-row campaign so >10 shortlist persistence is thoroughly tested
csv_25 = HEADER + "\n" + "\n".join([ROW for _ in range(25)])
persist_campaign = upload(csv_25, filename="persist_25.csv", top_n=15, campaign_name="Persist 25").json()
pid = persist_campaign["campaign_id"]
ranked_25 = client.get(f"/campaigns/{pid}/customers", params={"limit": 50}).json()["customers"]
assert len(ranked_25) == 25

# F1: Legacy / fresh campaign workspace defaults cleanly to empty plan, shortlist, 0 employees
ws0 = client.get(f"/campaigns/{pid}/workspace")
assert ws0.status_code == 200
assert ws0.json() == {"plan": None, "shortlist_customers": [], "employees": [], "assignments": []}
assert client.get("/campaigns/999999/workspace").status_code == 404
print("PASS F1: fresh/legacy campaign workspace returns empty state with 0 employees")

# F2: Saving a ranked plan (>10 customers) persists plan parameters and exact full shortlist
shortlist_14 = [row["record_id"] for row in ranked_25[:14]]
saved_plan_ws = client.put(
    f"/campaigns/{pid}/plan",
    json={
        "target_subscriptions": 5,
        "calling_capacity": 14,
        "shortlist_source": "plan",
        "record_ids": shortlist_14,
    },
)
assert saved_plan_ws.status_code == 200, saved_plan_ws.text
plan_body = saved_plan_ws.json()
assert plan_body["plan"]["target_subscriptions"] == 5
assert plan_body["plan"]["calling_capacity"] == 14
assert plan_body["plan"]["planned_count"] == 14
assert plan_body["plan"]["shortlist_source"] == "plan"
assert [c["record_id"] for c in plan_body["shortlist_customers"]] == shortlist_14
print("PASS F2: saving a contact plan persists all 14 shortlisted customers in order")

# F3: Transaction rollback check — saving a plan with a non-existent record_id leaves prior plan untouched
bad_plan_res = client.put(
    f"/campaigns/{pid}/plan",
    json={
        "target_subscriptions": 9,
        "calling_capacity": 20,
        "shortlist_source": "plan",
        "record_ids": [shortlist_14[0], "row-999999"],
    },
)
assert bad_plan_res.status_code == 400
ws_after_bad = client.get(f"/campaigns/{pid}/workspace").json()
assert ws_after_bad["plan"]["planned_count"] == 14
assert [c["record_id"] for c in ws_after_bad["shortlist_customers"]] == shortlist_14
print("PASS F3: invalid customer record_id rejects cleanly and rolls back transaction")

# F4: Employees get stable DB IDs, support rename, and reject duplicates (case-insensitive)
emp_a = client.post(f"/campaigns/{pid}/employees", json={"name": "Priya"}).json()
emp_b = client.post(f"/campaigns/{pid}/employees", json={"name": "Rohan"}).json()
emp_c = client.post(f"/campaigns/{pid}/employees", json={"name": "Ananya"}).json()
assert emp_a["id"] < emp_b["id"] < emp_c["id"]
assert client.post(f"/campaigns/{pid}/employees", json={"name": "priya"}).status_code == 409
assert client.post(f"/campaigns/{pid}/employees", json={"name": "   "}).status_code == 400
renamed = client.put(f"/campaigns/{pid}/employees/{emp_b['id']}", json={"name": "Rohan K."})
assert renamed.status_code == 200
assert [e["id"] for e in renamed.json()["employees"]] == [emp_a["id"], emp_b["id"], emp_c["id"]]
assert renamed.json()["employees"][1]["name"] == "Rohan K."
print("PASS F4: employees keep stable DB IDs, support rename, and enforce unique names")

# F5: Round-robin distribution persists deterministic assignments with zero duplicates
alloc_res = client.post(f"/campaigns/{pid}/distribution/allocate")
assert alloc_res.status_code == 200, alloc_res.text
alloc_ws = alloc_res.json()
assigned_groups = alloc_ws["assignments"]
assert [len(g["customers"]) for g in assigned_groups] == [5, 5, 4]  # 14 split across 3 round-robin
assigned_ids = [c["record_id"] for g in assigned_groups for c in g["customers"]]
assert sorted(assigned_ids) == sorted(shortlist_14)
assert len(set(assigned_ids)) == 14
assert count("SELECT COUNT(*) FROM customer_assignments WHERE campaign_id = :id", id=pid) == 14
# Simulate full reload by re-fetching workspace
reloaded_ws = client.get(f"/campaigns/{pid}/workspace").json()
assert reloaded_ws["assignments"] == assigned_groups
print("PASS F5: round-robin allocation persists 14 assignments (5/5/4) with no duplicates across reload")

# F6: Database integrity — reject duplicate customer assignment AND cross-campaign employee FK violation
other_camp_id = no_outcome["campaign_id"]
try:
    with database.engine.begin() as connection:
        connection.execute(
            database.customer_assignments.insert().values(
                campaign_id=pid,
                record_id=shortlist_14[0],
                employee_id=emp_b["id"],
                assigned_order=99,
            )
        )
    raise AssertionError("Duplicate assignment PK (campaign_id, record_id) should fail")
except IntegrityError:
    pass

emp_other = client.post(f"/campaigns/{other_camp_id}/employees", json={"name": "Other Emp"}).json()
try:
    with database.engine.begin() as connection:
        connection.execute(
            database.customer_assignments.insert().values(
                campaign_id=other_camp_id,
                record_id="row-000001",
                employee_id=emp_a["id"],   # belongs to pid, NOT other_camp_id!
                assigned_order=1,
            )
        )
    raise AssertionError("Cross-campaign composite FK (campaign_id, employee_id) should fail")
except IntegrityError:
    pass
print("PASS F6: composite PK and composite FK enforce single assignment & same-campaign employee ownership")

# F7: Deleting an employee deletes only their assignments and preserves the campaign shortlist
del_emp = client.delete(f"/campaigns/{pid}/employees/{emp_b['id']}")
assert del_emp.status_code == 200
after_del = del_emp.json()["workspace"]
assert len(after_del["shortlist_customers"]) == 14
assert [e["name"] for e in after_del["employees"]] == ["Priya", "Ananya"]
assert count("SELECT COUNT(*) FROM customer_assignments WHERE campaign_id = :id", id=pid) == 9
assert client.delete(f"/campaigns/{pid}/employees/{emp_b['id']}").status_code == 404
print("PASS F7: deleting an employee removes their assignments while preserving the 14-customer shortlist")

# F8: Updating shortlist via manual Customers selection clears stale assignments but preserves employees
manual_ids = [ranked_25[2]["record_id"], ranked_25[7]["record_id"], ranked_25[19]["record_id"]]
manual_ws = client.put(
    f"/campaigns/{pid}/plan",
    json={
        "target_subscriptions": 5,
        "calling_capacity": 14,
        "shortlist_source": "manual",
        "record_ids": manual_ids,
    },
).json()
assert manual_ws["plan"]["shortlist_source"] == "manual"
assert [c["record_id"] for c in manual_ws["shortlist_customers"]] == manual_ids
assert manual_ws["assignments"] == []
assert [e["name"] for e in manual_ws["employees"]] == ["Priya", "Ananya"]
assert client.post(f"/campaigns/{pid}/distribution/allocate").status_code == 200
print("PASS F8: manual shortlist persists exact selected customers, clears stale assignments, keeps team roster")

# F9: Deleting the campaign cleanly removes rows across all 6 tables without FK errors
assert client.delete(f"/campaigns/{pid}").json() == {"deleted": pid}
assert count("SELECT COUNT(*) FROM customer_assignments WHERE campaign_id = :id", id=pid) == 0
assert count("SELECT COUNT(*) FROM campaign_shortlist WHERE campaign_id = :id", id=pid) == 0
assert count("SELECT COUNT(*) FROM campaign_employees WHERE campaign_id = :id", id=pid) == 0
assert count("SELECT COUNT(*) FROM campaign_plans WHERE campaign_id = :id", id=pid) == 0
assert count("SELECT COUNT(*) FROM customers WHERE campaign_id = :id", id=pid) == 0
assert count("SELECT COUNT(*) FROM campaigns WHERE id = :id", id=pid) == 0
print("PASS F9: deleting a persisted campaign cleans up all 6 MySQL tables safely")

# F10: Cannot allocate without employees or without shortlist
assert client.post(f"/campaigns/{other_camp_id}/distribution/allocate").status_code == 400
client.delete(f"/campaigns/{other_camp_id}/employees/{emp_other['id']}")
assert client.post(f"/campaigns/{other_camp_id}/distribution/allocate").status_code == 400
print("PASS F10: allocate rejects campaigns missing employees or a shortlist (400)")

print("\nALL TESTS PASSED")
