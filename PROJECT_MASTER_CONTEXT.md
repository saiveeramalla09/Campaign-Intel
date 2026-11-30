# CampaignIntel — Project Master Context

Concise architectural source of truth for **CampaignIntel**, reflecting the current codebase (`https://github.com/saiveeramalla09/Campaign-Intel`).

---

## 1. Product Overview

CampaignIntel is a banking marketing decision-support SPA. A campaign manager uploads customer CSVs, scores term-deposit subscription probabilities using a calibrated ML model, ranks customers into tie-safe `P1`–`P4` priority bands, plans contact volume against calling capacity, distributes shortlists across employees via round-robin assignment, and reviews saved campaigns alongside held-out model evaluation metrics.

## 2. Technology Stack

- **Frontend**: Vanilla HTML5, CSS3 (`tokens.css`, `app.css`), ES Modules (`fetch`) served statically on port `5500`.
- **Backend**: Python `3.12`, FastAPI (`backend/app/main.py`), Uvicorn on port `8000`.
- **ML**: `scikit-learn==1.9.0` (`RandomForestClassifier` + `CalibratedClassifierCV` isotonic calibration, `cv=3`), `joblib==1.6.0`, `pandas==2.3.3`.
- **Database**: **MySQL** (`campaignintel` for development, `campaignintel_test` for testing) via SQLAlchemy Core `2.1.9` + `PyMySQL` `1.1.1` + `cryptography` `44.0.2`.

## 3. Actual Directory Structure

| Path | Purpose |
| --- | --- |
| `backend/app/main.py` | FastAPI app, CSV validation, ML inference, ranking, API endpoints |
| `backend/app/database.py` | MySQL connection (`DATABASE_URL`), SQLAlchemy Core 6-table schema (`campaigns`, `customers`, `campaign_plans`, `campaign_shortlist`, `campaign_employees`, `customer_assignments`), transactions |
| `backend/app/artifacts/` | Production inference files: `model_pipeline.joblib`, `model_metadata.json`, `training_profile.json` |
| `backend/requirements.txt` | Pinned Python dependencies |
| `backend/tests/test_api.py` | 47 automated API & MySQL integration tests (`A1`–`F10`) against `campaignintel_test` |
| `frontend/index.html` | SPA shell for all 6 views (`dashboard`, `campaigns`, `plan`, `customers`, `distribution`, `review`) |
| `frontend/assets/css/` | `tokens.css` (design tokens) and `app.css` (layout & component styles) |
| `frontend/assets/js/` | `api.js`, `app.js`, `campaigns.js`, `customers.js`, `dashboard.js`, `distribution.js`, `planner.js`, `review.js`, `reviewCharts.js`, `state.js`, `ui.js` |
| `ML/` | `FinalRandomForest.py`, `bank-full.csv` (UCI Bank Marketing dataset), and `ML/artifacts/` (training plots & exports) |
| `artifacts/` | Test CSV fixtures (`sample_campaign.csv`, `sample_expected_predictions.csv`) |
| `docs/PROJECT_HANDOFF.md` | Team handover, Mermaid architecture diagram, and viva Q&A |
| `.env.example`, `.gitignore` | Placeholder MySQL URLs and git exclusions (`.env`, `backend/.venv/`, caches, DB files) |

## 4. Machine Learning Model

- **Dataset**: UCI Bank Marketing (`ML/bank-full.csv`, `45,211` rows, target `y`: `yes`/`no`, `11.70%` positive rate; public benchmark dataset by Moro et al., 2014).
- **Model**: `Calibrated Random Forest Pipeline` (`v2.0.0`, `RandomForestClassifier` with isotonic calibration, `80/20` stratified split, `random_state=42`).
- **14 Input Features**: `age`, `balance`, `day`, `pdays`, `previous`, `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome`.
- **Excluded Features**: `duration` (post-call leakage), `campaign` (unavailable at prioritization time), `customer_id`, and `y`/`actual_outcome`.
- **Held-out Test Metrics (`9,043` records)**: Accuracy `89.55%`, Precision `66.97%`, Recall `21.08%`, F1 `32.06%`, ROC-AUC `80.27%`, PR-AUC `45.48%`, Brier Score `0.0809`.

## 5. MySQL Schema & Persistence

Configured via `DATABASE_URL` (`mysql+pymysql://...`) in `.env` with `pool_pre_ping=True`. Application config has no silent SQLite fallback.

- **`campaigns`**: `id` (`INT` PK `AUTO_INCREMENT`), `name` (`VARCHAR(200)`), `filename` (`VARCHAR(200)`), `uploaded_at` (`DATETIME` default `CURRENT_TIMESTAMP`), `model_version` (`VARCHAR(100)`), `total_customers` (`INT`).
- **`customers`**: Composite PK `(campaign_id, record_id)`, `campaign_id` FK → `campaigns.id`, `customer_id` (`VARCHAR(100)`), `rank` (`INT`), `probability` (`DOUBLE`), `band` (`VARCHAR(2)` `P1`–`P4`), 14 stored input columns (`Double` for numeric, `String(50)` for categorical), `true_outcome` (`VARCHAR(20)`), and index `ix_customers_rank(campaign_id, rank)`.
- **`campaign_plans`**: `campaign_id` (PK & FK → `campaigns.id`), `target_subscriptions`, `calling_capacity`, `planned_count`, `shortlist_source` (`"plan"` or `"manual"`), `updated_at`.
- **`campaign_shortlist`**: Composite PK `(campaign_id, record_id)`, composite FK → `customers(campaign_id, record_id)`, `shortlist_order`.
- **`campaign_employees`**: `id` (`INT` PK `AUTO_INCREMENT`), `campaign_id` (FK → `campaigns.id`), `name`, `display_order`, unique constraints `(campaign_id, name)` and `(campaign_id, id)`.
- **`customer_assignments`**: Composite PK `(campaign_id, record_id)`, `employee_id`, `assigned_order`, composite FKs `(campaign_id, record_id)` → `customers(campaign_id, record_id)` and `(campaign_id, employee_id)` → `campaign_employees(campaign_id, id)`.
- **Transactions**: `save_campaign()`, `save_campaign_plan()`, `delete_campaign_employee()`, `allocate_campaign_assignments()`, and `delete_campaign()` run inside `with engine.begin():` for atomic commit/rollback.

## 6. API Endpoints (`backend/app/main.py`)

| Method & Path | Purpose |
| --- | --- |
| `GET /` | API root metadata |
| `GET /health` | Health status, model version, `scikit-learn` version, DB dialect (`"mysql"`) |
| `GET /model-info` | Model name, version, 14 features, held-out `test_metrics` |
| `POST /predict-csv` | Upload CSV (`,` or `;`, max `20 MB` / `50,000` rows), validate, predict, rank, save to MySQL |
| `GET /campaigns` | List all saved campaigns (newest first) |
| `GET /campaigns/{campaign_id}` | Get one campaign summary (`404` if missing) |
| `GET /campaigns/{campaign_id}/customers` | Paginated ranked customers (`limit` `1–1000` default `50`, `offset >= 0`) |
| `GET /campaigns/{campaign_id}/workspace` | Get saved plan, complete shortlist, employee roster, and customer assignments |
| `PUT /campaigns/{campaign_id}/plan` | Save plan inputs and full shortlist (`record_ids`), clearing stale assignments |
| `GET /campaigns/{campaign_id}/employees` | List saved employees in display order |
| `POST /campaigns/{campaign_id}/employees` | Add employee (`201`, rejects duplicate/empty names) |
| `PUT /campaigns/{campaign_id}/employees/{employee_id}` | Rename employee while keeping ID and assignments |
| `DELETE /campaigns/{campaign_id}/employees/{employee_id}` | Remove employee and clear only their assignments while keeping shortlist |
| `POST /campaigns/{campaign_id}/distribution/allocate` | Run deterministic round-robin assignment and save to MySQL |
| `DELETE /campaigns/{campaign_id}` | Delete campaign and all associated workspace and customer rows |

## 7. Persisted vs. Computed Functionality

- **Persisted in MySQL**: Campaign uploads, predicted probabilities, ranks, `P1`–`P4` bands, 14 input features, optional `true_outcome`, contact plans (`campaign_plans`), full selected shortlists (`campaign_shortlist`), employee rosters (`campaign_employees`), and round-robin customer assignments (`customer_assignments`).
- **Frontend Workspace Views (`frontend/assets/js/`)**:
  - **Dashboard (`dashboard.js`)**: Active campaign overview, `P1`–`P4` breakdown, workflow progress, shortlist source tracking (`plan` vs. `manual`), and recent campaigns with `#id` badges.
  - **Plan (`planner.js`)**: Goal-based contact volume calculation, feasibility check, `25%` / `50%` / `75%` / `100%` scenario comparison, 10-row shortlist preview, and DB persistence via `PUT /plan`.
  - **Customers (`customers.js`)**: Paginated table (`50`/page), page-level search/priority/probability filters, sorting, accurate filtered pagination footer, and persistent manual shortlist selection.
  - **Distribution (`distribution.js`)**: DB-backed employee roster (starts at `0` for legacy campaigns with add-employee prompt), backend round-robin allocation, workload comparison, `First 5` / `View all` worklist dropdowns, and on-demand UTF-8 BOM CSV exports.
  - **Review (`review.js`, `reviewCharts.js`)**: Campaign analytics charts (cumulative curve, priority distribution, probability histogram, employee workload), active campaign completion summary, campaign history, and `/model-info` transparency.

## 8. Known Limitations

1. Actual call outcomes and confirmed subscriptions are not recorded; **Review** shows offline held-out test metrics, not live conversion results.
2. Search, filtering, and sorting on **Customers** apply to the currently loaded `50`-record page.
3. `DELETE /campaigns/{campaign_id}` is implemented in `main.py` and `api.js` but has no UI button.
4. No user authentication or role-based access control.
