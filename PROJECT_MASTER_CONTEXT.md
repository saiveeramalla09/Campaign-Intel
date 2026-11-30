# CampaignIntel — Project Master Context

This document is the verified source of truth for **CampaignIntel**, based strictly on the actual source code in this repository.

---

## 1. Product Vision

CampaignIntel is a banking marketing decision-support workspace. It helps a bank marketing campaign manager upload customer CSVs, score term-deposit subscription probabilities using a calibrated machine learning model, rank and prioritize customers into P1–P4 bands, plan outreach volume against a subscription goal and calling capacity, distribute worklists fairly across employees, and review saved campaigns alongside held-out model evaluation metrics.

## 2. Problem Statement

Bank telemarketing campaigns face limited calling capacity and low overall term-deposit conversion rates (11.70% positive rate in the UCI `bank-full.csv` dataset). Without a ranked propensity score and capacity-aware planning layer, campaign teams either contact customers indiscriminately or cannot estimate how many calls are needed to hit a subscription target.

## 3. Target Stakeholder

- **Primary user**: Bank marketing campaign manager / outreach coordinator who prepares customer target lists, sets subscription goals, allocates calling capacity, and assigns worklists to outbound calling staff.
- **Secondary consumer**: Outbound calling employees who receive individual CSV worklists (`employee, rank, customer_id, record_id, subscription_probability, priority_band`).

## 4. Complete Application Workflow

1. **Upload CSV**: User selects or drags a `.csv` file (up to 20 MB, 50,000 rows, 14 required features), optionally sets `campaign_name` and `top_n`, and submits to `POST /predict-csv`.
2. **Score & Rank**: FastAPI validates columns and numeric ranges, runs `model.predict_proba(X)[:, YES_COLUMN]`, ranks customers high-to-low (`stable` sort), and assigns priority bands `P1` (top 10%), `P2` (next 20%), `P3` (next 30%), and `P4` (remaining 40%) while keeping tied probabilities in the same band.
3. **Persist**: FastAPI saves the campaign and all scored customer rows (including inputs and optional `true_outcome`) in a single database transaction.
4. **Inspect Rankings**: On **Customers**, the manager browses paginated ranked customers (`50` per page) and filters/searches the current page.
5. **Plan Contacts**: On **Plan**, the frontend fetches all ranked customers for the active campaign and sums predicted probabilities in rank order until cumulative expected subscriptions reach the target, comparing required contacts against available calling capacity.
6. **Distribute & Export**: On **Distribution**, the manager splits the planned shortlist across `1..100` employees via round-robin (`index % count`) and exports one UTF-8 BOM CSV per employee.
7. **Review**: On **Review**, the manager inspects the active campaign summary, saved campaign history, and offline model test metrics from `GET /model-info`.

## 5. Original Novelty and Contribution

CampaignIntel's contribution is the **decision-support layer** on top of ML propensity scoring:
- **Leakage-free scoring**: Excludes post-call/in-campaign leakage features (`duration`, `campaign`) at prediction time.
- **Tie-safe priority banding**: Assigns `P1–P4` based on the best rank within each equal-probability group so identical probabilities never split across bands.
- **Goal-first planning**: Works backward from expected subscriptions (`Σ customer probabilities`) to required contact volume and compares it against team capacity.
- **Fair round-robin distribution**: Cycles rank-ordered customers across employees so every caller gets a balanced mix of `P1–P4` leads.
- **Model transparency**: Surfaces offline held-out test metrics (`ROC-AUC`, `PR-AUC`, `Brier score`, etc.) with an explicit integrity disclaimer separating offline model performance from live campaign outcomes.

## 6. Frontend Architecture

- **Type**: Single-Page Application (SPA) served statically (e.g. port `5500`), using vanilla HTML, CSS, and native ES modules with `fetch`.
- **Entry HTML**: `frontend/index.html` contains the shared topbar, campaign switcher, API connection indicator, page header, all five view containers (`#campaigns-view`, `#plan-view`, `#customers-view`, `#distribution-view`, `#review-view`) toggled via the `hidden` attribute, and footer.
- **CSS**:
  - `frontend/assets/css/tokens.css`: Design tokens (warm paper/navy/amber palette, P1–P4 band colors, 4px spacing scale, typography, radii, shadows, motion).
  - `frontend/assets/css/app.css`: Base styles, layout shell, reusable components, view-specific layouts, and responsive breakpoints (`980px`, `720px`, `480px`).
- **JavaScript Modules (`frontend/assets/js/`)**:
  - `api.js`: `fetch` wrapper for `http://127.0.0.1:8000`.
  - `state.js`: Centralized in-memory state + `localStorage` persistence for `campaignintel.selectedCampaignId`.
  - `ui.js`: DOM helpers (`byId`), toast notifications, date/number formatters, probability clamping, and table message rendering.
  - `campaigns.js`: `/health` and `/model-info` status checks, CSV drag-and-drop, client validation, `/predict-csv` upload, saved campaigns table.
  - `customers.js`: Paginated `/campaigns/{id}/customers` fetching, page-level search and priority filtering.
  - `planner.js`: Full-campaign probability fetching (`limit=1000`, batches of 5) and cumulative contact plan calculation.
  - `distribution.js`: Round-robin employee allocation and browser-side CSV generation/download.
  - `review.js`: Active campaign summary, saved history table, and `/model-info` evaluation metrics + feature chips.
  - `app.js`: Application initialization, navigation (`showSection`), and campaign switcher wiring.

## 7. Backend Architecture

- **Framework**: FastAPI (`backend/app/main.py`, 370 lines) + SQLAlchemy Core (`backend/app/database.py`, 151 lines).
- **Execution Flow**:
  - Startup loads `artifacts/model_pipeline.joblib`, `artifacts/model_metadata.json`, and `artifacts/training_profile.json`, verifies `scikit-learn == 1.9.0` and `model.feature_names_in_ == FEATURES`.
  - CORS middleware allows `http://127.0.0.1:5500` and `http://localhost:5500`.
  - `POST /predict-csv` reads CSV (auto-detecting `,` or `;`), validates the 14 required features and numeric ranges, computes `model.predict_proba(X)[:, YES_COLUMN]`, ranks & bands customers, writes `campaigns` + `customers` in one SQLAlchemy transaction, and returns predictions + warnings.
- **Database selection**: Controlled by `DATABASE_URL` environment variable (`sqlite:///.../campaigns.db` by default, or `postgresql+psycopg://...` when `postgres://` / `postgresql://` is set).

## 8. Database Schema

Defined in `backend/app/database.py`:

### `campaigns`
| Column | Type | Constraints |
| --- | --- | --- |
| `id` | `Integer` | Primary key |
| `name` | `String(200)` | `nullable=False` |
| `filename` | `String(200)` | |
| `uploaded_at` | `DateTime` | `server_default=func.now()` |
| `model_version` | `String(100)` | |
| `total_customers` | `Integer` | |

### `customers`
| Column | Type | Notes |
| --- | --- | --- |
| `campaign_id` | `Integer` | Composite PK, FK → `campaigns.id` |
| `record_id` | `String(20)` | Composite PK (`row-000001`, …) |
| `customer_id` | `String(100)` | Optional ID from CSV |
| `rank` | `Integer` | `nullable=False` (1 = highest probability) |
| `probability` | `Float` | `nullable=False` (0.0–1.0) |
| `band` | `String(2)` | `nullable=False` (`P1`–`P4`) |
| `age`, `balance`, `day`, `pdays`, `previous` | `Float` | Numeric model inputs |
| `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome` | `String(50)` | Categorical model inputs |
| `true_outcome` | `String(20)` | Optional `y` / `actual_outcome` column (stored only, never used to predict) |

Index: `ix_customers_rank` on `(campaign_id, rank)`.

## 9. ML Model Details

From `backend/app/artifacts/model_metadata.json`:
- **Model**: `Calibrated Random Forest Pipeline` (`RandomForestClassifier` with `Isotonic Calibration`, `cv=3`)
- **Version**: `2.0.0` (`scikit-learn==1.9.0`)
- **Target**: `y` (positive class `"yes"`, encoded `1`)
- **14 Input Features**: `age`, `balance`, `day`, `pdays`, `previous`, `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome`
- **Excluded Features**: `duration` (post-call leakage), `campaign` (unavailable at prioritization time)
- **Dataset**: `bank-full.csv` (`45,211` rows: `5,289` positive, `39,922` negative; `11.70%` positive rate; 80/20 stratified split)
- **Held-out Test Metrics (`9,043` records)**:
  - Accuracy: `0.895499` (89.55%)
  - Precision: `0.66967` (66.97%)
  - Recall: `0.210775` (21.08%)
  - F1 Score: `0.320633` (32.06%)
  - ROC-AUC: `0.80265` (80.27%)
  - PR-AUC: `0.454829` (45.48%)
  - Brier Score: `0.080943`

## 10. API Endpoint Documentation

| Method & Path | Description | Query / Form Params |
| --- | --- | --- |
| `GET /` | API root metadata | — |
| `GET /health` | Service health, model status, `scikit-learn` version, DB dialect | — |
| `GET /model-info` | Model name, version, 14 features, held-out `test_metrics` | — |
| `POST /predict-csv` | Upload CSV, validate, score, rank, band, and save campaign | Form: `file`, `top_n` (1–50,000, default 20), `campaign_name` |
| `GET /campaigns` | List all saved campaigns, newest first | — |
| `GET /campaigns/{campaign_id}` | Get one campaign summary | Path: `campaign_id` |
| `GET /campaigns/{campaign_id}/customers` | Get paginated ranked customers | Query: `limit` (1–1000, default 50), `offset` (≥ 0) |
| `DELETE /campaigns/{campaign_id}` | Delete campaign and its customer rows | Path: `campaign_id` |

## 11. API Request and Response Examples

### `GET /health`
```json
{
  "status": "ok",
  "model_loaded": true,
  "model_version": "2.0.0",
  "scikit_learn_version": "1.9.0",
  "database": "sqlite"
}
```

### `POST /predict-csv` (FormData: `file`, `top_n=20`, `campaign_name=""`)
```json
{
  "campaign_id": 1,
  "filename": "sample_campaign.csv",
  "total_customers": 10,
  "requested_top_n": 20,
  "returned_top_n": 10,
  "model_version": "2.0.0",
  "selected_model": "Calibrated Random Forest",
  "what_is_predicted": "term-deposit subscription probability",
  "expected_subscriptions_top_n": 2.415,
  "expected_subscription_rate_top_n": 0.2415,
  "warnings": ["Column 'y' was NOT used for prediction. It is stored only for the replay demo."],
  "top_customers": [
    {
      "rank": 1,
      "record_id": "row-000001",
      "customer_id": "",
      "subscription_probability": 0.52,
      "subscription_probability_pct": 52.0,
      "priority_band": "P1"
    }
  ],
  "all_ranked_predictions": []
}
```

### `GET /campaigns/{campaign_id}/customers?limit=50&offset=0`
```json
{
  "campaign_id": 1,
  "total_customers": 10,
  "limit": 50,
  "offset": 0,
  "customers": [
    {
      "rank": 1,
      "record_id": "row-000001",
      "customer_id": "",
      "subscription_probability": 0.52,
      "subscription_probability_pct": 52.0,
      "priority_band": "P1"
    }
  ]
}
```

## 12. Frontend Sections and Responsibilities

1. **Campaigns (`#campaigns-view` / `campaigns.js`)**: System health check, working campaign summary, CSV upload with drag-and-drop & validation, upload result metrics/warnings, and saved campaigns table.
2. **Plan (`#plan-view` / `planner.js`)**: Target subscriptions & calling capacity inputs, cumulative probability calculation across all ranked customers, feasibility status, utilisation bar, and capacity scenario summary.
3. **Customers (`#customers-view` / `customers.js`)**: Paginated ranked customer table (`50` per page), page-level search by rank/ID, and `P1–P4` priority filter.
4. **Distribution (`#distribution-view` / `distribution.js`)**: Employee count (`1–100`), optional employee names, round-robin assignment of `plannedCustomers`, per-employee priority breakdown, and individual CSV export.
5. **Review (`#review-view` / `review.js`)**: Active campaign summary, saved campaign history table, offline `/model-info` evaluation metrics, metric guide, 14 model input chips, and evaluation scope disclaimer.

## 13. Existing Functionality (Backend + Frontend)

- CSV upload (`,` and `;` delimiters, UTF-8 BOM support, up to 20 MB / 50,000 rows).
- Input validation (14 required columns, numeric range checks for `age`, `day`, `pdays`, `previous`).
- ML probability prediction, stable ranking, and tie-safe `P1–P4` banding.
- Transactional campaign & customer persistence in SQLite or PostgreSQL.
- Campaign listing, switching (`localStorage`), and paginated customer retrieval.
- Held-out model evaluation metadata endpoint (`/model-info`).

## 14. Frontend-Only Functionality

- **Contact planning (`planner.js`)**: Fetches all ranked customers via `/campaigns/{id}/customers` and calculates required contacts, capacity gap, and shortlist in browser memory.
- **Workforce distribution (`distribution.js`)**: Allocates the planned shortlist round-robin across employees in browser memory.
- **CSV export (`distribution.js`)**: Generates and downloads per-employee CSV files directly in the browser.
- **Customer search & priority filter (`customers.js`)**: Filters only the currently loaded 50-row page in browser memory.

## 15. Known Limitations

1. Planning results (`plannedCustomers`) and employee assignments (`employeeAssignments`) are stored only in frontend memory and reset on page refresh or campaign switch.
2. Customer search and priority filtering on the **Customers** tab apply only to the current 50-record page, not the entire campaign on the backend.
3. Actual call outcomes and confirmed subscriptions are not recorded by the backend; **Review** displays offline held-out test metrics rather than live campaign conversion.
4. `DELETE /campaigns/{campaign_id}` exists in `main.py` and `api.js` (`api.deleteCampaign`), but is not wired to any UI button yet.
5. `backend/tests/test_api.py` line 19 passes a Neon PostgreSQL connection string as the environment variable key in `os.getenv(...)`, so it always falls back to a temporary SQLite database unless fixed to `os.getenv("TEST_DATABASE_URL", ...)`.

## 16. Environment Setup Instructions

- **Python**: `3.11+` (`3.12` recommended; `scikit-learn==1.9.0` does not support Python 3.9).
- **Backend virtual environment**:
  ```bash
  python3.12 -m venv backend/.venv
  source backend/.venv/bin/activate
  pip install -r backend/requirements.txt
  ```
- **Optional PostgreSQL**: Set `DATABASE_URL="postgresql://user:password@host/dbname?sslmode=require"` in the environment or `backend/app/.env`. If unset, SQLite `backend/app/campaigns.db` is used.

## 17. Commands to Run the Application

- **Run backend tests**:
  ```bash
  cd backend/app
  ../.venv/bin/python ../tests/test_api.py
  ```
- **Start FastAPI backend (port `8000`)**:
  ```bash
  cd backend/app
  ../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
  ```
- **Start static frontend (port `5500`)**:
  ```bash
  python3 -m http.server 5500 --directory frontend
  ```
  Open `http://127.0.0.1:5500/index.html`.

## 18. File and Folder Responsibilities

| Path | Responsibility |
| --- | --- |
| `frontend/index.html` | Single-page application shell and markup for all 5 views |
| `frontend/assets/css/tokens.css` | Design system tokens (colors, typography, spacing, radii, motion) |
| `frontend/assets/css/app.css` | Layout, reusable components, view styles, responsive rules |
| `frontend/assets/js/api.js` | FastAPI HTTP client |
| `frontend/assets/js/state.js` | Shared frontend state and `localStorage` campaign selection |
| `frontend/assets/js/ui.js` | DOM helpers, formatting, and toast notifications |
| `frontend/assets/js/campaigns.js` | System status, CSV upload, and saved campaigns list |
| `frontend/assets/js/customers.js` | Paginated ranked customer table and page-level filtering |
| `frontend/assets/js/planner.js` | Goal-first contact volume and capacity calculations |
| `frontend/assets/js/distribution.js` | Round-robin employee allocation and CSV export |
| `frontend/assets/js/review.js` | Campaign history and `/model-info` evaluation metrics |
| `frontend/assets/js/app.js` | App initialization and section navigation |
| `backend/app/main.py` | FastAPI app, CSV validation, ML prediction, ranking, and API routes |
| `backend/app/database.py` | SQLAlchemy schema (`campaigns`, `customers`) and queries |
| `backend/app/artifacts/` | Trained `model_pipeline.joblib`, `model_metadata.json`, `training_profile.json` |
| `backend/tests/test_api.py` | End-to-end API, prediction, ranking, and database test suite |
| `ML/` | Model training script (`FinalRandomForest.py`), dataset (`bank-full.csv`), evaluation plots |

## 19. Remaining Development Tasks

- Optional backend persistence for contact plans and employee worklist allocations.
- Server-side search and priority filtering across all campaign rows (beyond the current 50-row page).
- UI wiring for `DELETE /campaigns/{campaign_id}` with confirmation.
- Replay / actual-outcome comparison using the stored `true_outcome` column.
- Fixing `os.getenv("TEST_DATABASE_URL", ...)` in `backend/tests/test_api.py` if PostgreSQL test runs are needed.
