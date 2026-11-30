# CampaignIntel — Team Handover & Evaluation Guide

This document is the complete technical handover for **CampaignIntel** (`https://github.com/saiveeramalla09/Campaign-Intel`), written directly from the actual source code so any team member can understand, run, and explain the system during college project evaluation.

---

## A. Project Overview

- **What CampaignIntel does**: Scores customer term-deposit subscription probabilities from uploaded CSV files, ranks customers into `P1`–`P4` priority bands, calculates capacity-aware contact plans, distributes shortlists across employees via round-robin assignment, and displays held-out model evaluation metrics.
- **The problem it solves**: In bank telemarketing (`bank-full.csv`), only `11.70%` of customers subscribe (`5,289` of `45,211`). Calling everyone wastes agent capacity. CampaignIntel prioritizes the highest-propensity customers first and translates a subscription goal into an exact contact volume.
- **Who uses it**:
  - **Campaign Manager**: Uploads customer CSVs, sets subscription goals vs. calling capacity, refines shortlists, assigns employee worklists, and reviews model metrics.
  - **Outbound Calling Employees**: Receive individual UTF-8 CSV worklists (`<employee>_customers.csv`).

---

## B. Technology Architecture

```mermaid
flowchart LR
    subgraph Browser["Frontend SPA (Port 5500 - HTML/CSS/ES Modules)"]
        UI["Dashboard, Campaigns, Plan, Customers, Distribution, Review Views"]
        STATE["Workspace State Cache (state.js)\nHydrated from MySQL on Load & Campaign Switch"]
        CSV["On-Demand Client-Side CSV Export"]
        STATE --> CSV
    end

    subgraph Backend["FastAPI Backend (Port 8000 - Python 3.12)"]
        API["main.py\nCSV Validation, Ranking, Plan, Employees & Allocation APIs"]
        ML["Calibrated Random Forest\nmodel_pipeline.joblib (scikit-learn 1.9.0)"]
        DBLayer["database.py\nSQLAlchemy Core + PyMySQL"]
        API --> ML
        API --> DBLayer
    end

    subgraph Storage["MySQL Server (Port 3306)"]
        DB[("campaignintel\ncampaigns, customers, campaign_plans,\ncampaign_shortlist, campaign_employees,\ncustomer_assignments")]
    end

    UI -->|"HTTP/JSON & FormData"| API
    API -->|"Restores & persists workspace"| STATE
    DBLayer -->|"Transactional SQL"| DB
```

- **HTML, CSS & JavaScript Frontend (`frontend/`)**: Single-page application served statically on port `5500`. Uses native ES modules (`fetch`) to call FastAPI, hydrates persisted campaign planning and employee distribution from `/campaigns/{id}/workspace`, and generates CSV exports on demand.
- **FastAPI Backend (`backend/app/main.py`)**: Validates uploaded CSVs, executes ML inference, computes ranks and `P1`–`P4` bands, manages persisted plans/employees/round-robin assignments, and exposes REST endpoints on port `8000`.
- **Machine Learning Model (`backend/app/artifacts/model_pipeline.joblib`)**: Pre-trained scikit-learn `Pipeline` (`ColumnTransformer` + `CalibratedClassifierCV(RandomForestClassifier, method="isotonic")`).
- **MySQL Database (`backend/app/database.py`)**: Stores `campaigns`, `customers`, `campaign_plans`, `campaign_shortlist`, `campaign_employees`, and `customer_assignments` via SQLAlchemy Core and `PyMySQL`.

---

## C. Actual Directory Structure

| Path | Classification | Purpose |
| --- | --- | --- |
| `backend/app/main.py` | App execution | FastAPI app, CSV parsing/validation, ML inference, ranking, API routes |
| `backend/app/database.py` | App execution | MySQL connection (`DATABASE_URL`), 6-table schema (`campaigns`, `customers`, `campaign_plans`, `campaign_shortlist`, `campaign_employees`, `customer_assignments`), transactions |
| `backend/app/artifacts/` | ML inference | `model_pipeline.joblib`, `model_metadata.json`, `training_profile.json` |
| `backend/requirements.txt` | App execution | Pinned Python dependencies (`fastapi`, `scikit-learn==1.9.0`, `SQLAlchemy`, `PyMySQL`, `cryptography`) |
| `backend/tests/test_api.py` | Testing | 47 automated API & MySQL integration tests (`A1`–`F10`) |
| `frontend/index.html` | App execution | SPA shell containing all 6 views |
| `frontend/assets/css/` | App execution | `tokens.css` (design tokens) and `app.css` (layout & component styles) |
| `frontend/assets/js/` | App execution | Modular JS: `api.js`, `app.js`, `campaigns.js`, `customers.js`, `dashboard.js`, `distribution.js`, `planner.js`, `review.js`, `state.js`, `ui.js` |
| `ML/FinalRandomForest.py` | ML training | Script that trains, calibrates, evaluates, and exports the model |
| `ML/bank-full.csv` | ML training | UCI Bank Marketing dataset (`45,211` rows) |
| `ML/artifacts/` | ML training | Generated plots (`roc_curve.png`, etc.) and model exports |
| `artifacts/` | Testing (+ duplicate model) | `sample_campaign.csv` & `sample_expected_predictions.csv` used by `test_api.py` |
| `.env.example` | Team setup | Placeholder MySQL `DATABASE_URL` and `TEST_DATABASE_URL` |
| `.gitignore` | Team setup | Excludes `.env`, virtualenvs, caches, DB files, and private CSVs |
| `README.md`, `docs/PROJECT_HANDOFF.md`, `PROJECT_MASTER_CONTEXT.md` | Documentation | Project setup, architecture, and handover guides |

---

## D. End-to-End Data Flow (Persisted vs. Frontend-Only)

| Step | Action | Where It Runs | Persisted in MySQL? |
| --- | --- | --- | --- |
| 1 | Upload CSV (`POST /predict-csv`) | Frontend → FastAPI | — |
| 2 | Validate 14 features & numeric ranges | FastAPI (`main.py`) | — |
| 3 | Predict probabilities (`predict_proba`) | ML Pipeline (`model_pipeline.joblib`) | — |
| 4 | Sort high-to-low & assign `P1`–`P4` | FastAPI (`rank_customers`) | — |
| 5 | Save `campaigns` + `customers` rows | FastAPI → MySQL (`save_campaign`) | **Yes (single transaction)** |
| 6 | Set goal & capacity, save plan (`PUT /campaigns/{id}/plan`) | Frontend (`planner.js`) → FastAPI → MySQL | **Yes (`campaign_plans` + `campaign_shortlist`)** |
| 7 | Search/filter/manually save shortlist (`PUT /campaigns/{id}/plan`) | Frontend (`customers.js`) → FastAPI → MySQL | **Yes (`campaign_plans` + `campaign_shortlist`)** |
| 8 | Manage employees & allocate round-robin (`POST /employees`, `POST /distribution/allocate`) | Frontend (`distribution.js`) → FastAPI → MySQL | **Yes (`campaign_employees` + `customer_assignments`)** |
| 9 | Export per-employee / complete CSV | Frontend (`distribution.js`) from saved assignments | **No (downloaded CSV generated on demand)** |
| 10 | Open Review page / refresh browser | Frontend (`app.js`, `review.js`) + FastAPI (`/workspace`, `/campaigns`, `/model-info`) | **Yes (all workspace views restore from MySQL)** |

---

## E. Machine Learning Explanation

- **Dataset & Target**: UCI Bank Marketing (`ML/bank-full.csv`, `45,211` rows). Target `y` (`yes` = `1`, `no` = `0`, positive rate `11.70%`).
- **14 Input Features**:
  - Numeric (`5`): `age`, `balance`, `day`, `pdays`, `previous`
  - Categorical (`9`): `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome`
- **Excluded Leakage Features**: `duration` (only known after a call ends) and `campaign` (current-campaign contact count unavailable before calling).
- **Preprocessing**: `ColumnTransformer` — numeric median imputation; categorical most-frequent imputation + `OneHotEncoder(handle_unknown="ignore")`.
- **Model & Calibration**: `RandomForestClassifier` (`n_estimators=200`, `max_depth=20`, `min_samples_split=20`, `min_samples_leaf=2`, `max_features=0.5`, `random_state=42`) calibrated with `CalibratedClassifierCV(method="isotonic", cv=3)`.
- **Ranking & Priority Bands (`main.py`)**: Customers are sorted descending by probability (`kind="mergesort"` stable sort). Bands `P1` (`<= 10%`), `P2` (`<= 30%`), `P3` (`<= 60%`), `P4` (`<= 100%`) are assigned using the best rank in each equal-probability group so ties always share a band.
- **Held-Out Test Metrics (`9,043` records)**: Accuracy `89.55%`, Precision `66.97%`, Recall `21.08%`, F1 `32.06%`, ROC-AUC `80.27%`, PR-AUC `45.48%`, Brier Score `0.0809`.
- **Limitations**: Predicts subscription probability (not call answer rate); expected subscriptions are probability sums (estimates, not guarantees); test metrics are offline, not live results.

---

## F. Backend Explanation (`backend/app/main.py`)

- `GET /health` — Returns API status, `model_loaded`, `model_version`, `scikit_learn_version`, and `database` dialect (`"mysql"`).
- `GET /model-info` — Returns `model_version`, `selected_model`, `what_is_predicted`, `model_features`, `test_metrics`, and `scikit_learn_version` from `model_metadata.json`.
- `POST /predict-csv` — Accepts `file` (`.csv`, `,` or `;`, max `20 MB` / `50,000` rows), `top_n` (`1–50000`, default `20`), and optional `campaign_name`. Validates columns and ranges (`age` `18–100`, `day` `1–31`, `pdays >= -1`, `previous >= 0`), scores, ranks, saves atomically to MySQL, and returns `campaign_id`, `top_customers`, `all_ranked_predictions`, and `warnings`.
- `GET /campaigns` — Lists saved campaigns ordered newest first (`ORDER BY id DESC`).
- `GET /campaigns/{campaign_id}` — Returns one campaign or `404`.
- `GET /campaigns/{campaign_id}/customers?limit=50&offset=0` — Returns a paginated slice (`limit` `1–1000`) ordered by `rank` ascending.
- `GET /campaigns/{campaign_id}/workspace` — Returns `{ plan, shortlist_customers, employees, assignments }` for a campaign (empty/null defaults for legacy campaigns with 0 saved employees).
- `PUT /campaigns/{campaign_id}/plan` — Validates `record_ids` ownership and saves `campaign_plans` + `campaign_shortlist` while clearing stale `customer_assignments` in one transaction.
- `GET /campaigns/{campaign_id}/employees`, `POST /campaigns/{campaign_id}/employees`, `PUT /campaigns/{campaign_id}/employees/{employee_id}`, `DELETE /campaigns/{campaign_id}/employees/{employee_id}` — Manage campaign employees with stable IDs and duplicate-name rejection (`409`); deleting an employee clears only their assignments while keeping the shortlist.
- `POST /campaigns/{campaign_id}/distribution/allocate` — Runs deterministic round-robin assignment across saved employees and persists `customer_assignments` atomically.
- `DELETE /campaigns/{campaign_id}` — Deletes child assignments, shortlist, employees, plan, customers, and the `campaigns` row in one transaction.

---

## G. Database Explanation (`backend/app/database.py`)

- **Connection**: Configured via `DATABASE_URL` (`mysql+pymysql://...`), normalized in `_normalize_database_url()`, with `pool_pre_ping=True`. No silent SQLite fallback in application config.
- **`campaigns`**: `id` (`INT` PK `AUTO_INCREMENT`), `name` (`VARCHAR(200)`), `filename` (`VARCHAR(200)`), `uploaded_at` (`DATETIME` default `CURRENT_TIMESTAMP`), `model_version` (`VARCHAR(100)`), `total_customers` (`INT`).
- **`customers`**: Composite PK `(campaign_id, record_id)`, `campaign_id` FK → `campaigns.id`, `customer_id`, `rank` (`INT`), `probability` (`DOUBLE`), `band` (`VARCHAR(2)`), 14 model inputs, `true_outcome` (`VARCHAR(20)`), and index `ix_customers_rank(campaign_id, rank)`.
- **`campaign_plans`**: `campaign_id` (PK & FK → `campaigns.id`), `target_subscriptions`, `calling_capacity`, `planned_count`, `shortlist_source` (`"plan"` or `"manual"`), `updated_at`.
- **`campaign_shortlist`**: Composite PK `(campaign_id, record_id)`, composite FK → `customers(campaign_id, record_id)`, `shortlist_order`.
- **`campaign_employees`**: `id` (PK `AUTO_INCREMENT`), `campaign_id` (FK → `campaigns.id`), `name`, `display_order`, unique constraints `(campaign_id, name)` and `(campaign_id, id)`.
- **`customer_assignments`**: Composite PK `(campaign_id, record_id)`, `employee_id`, `assigned_order`, composite FK `(campaign_id, record_id)` → `customers(campaign_id, record_id)`, and composite FK `(campaign_id, employee_id)` → `campaign_employees(campaign_id, id)` preventing cross-campaign employee assignments.
- **Transactions**: `save_campaign()`, `save_campaign_plan()`, `delete_campaign_employee()`, `allocate_campaign_assignments()`, and `delete_campaign()` all use `with engine.begin():`, guaranteeing atomic commit or full rollback on error.

---

## H. Frontend Explanation (`frontend/`)

- **Dashboard (`dashboard.js`)**: Active campaign KPIs, `P1`–`P4` distribution bar/table, workflow progress tracker, shortlist source description (`plan` vs. `manual`), and recent campaigns with `#id` badges.
- **Campaigns (`campaigns.js`)**: `/health` & `/model-info` status cards, CSV drag-and-drop upload, and saved campaigns table.
- **Plan (`planner.js`)**: Fetches all campaign customers (`limit=1000`), restores saved inputs from `state.campaignPlan`, computes `computeContactPlan(customers, target, capacity)`, renders `25%` / `50%` / `75%` / `100%` scenarios (`computeScenarios`), previews 10 shortlist rows, and saves the complete shortlist to MySQL (`PUT /plan`).
- **Customers (`customers.js`)**: Fetches `50`-row pages, computes full-campaign `P1`–`P4` distribution, filters/sorts the active page with an accurate filtered footer, and saves manual shortlists to MySQL (`PUT /plan`).
- **Distribution (`distribution.js`)**: Database-backed employee roster (starts at 0 employees with an add-employee prompt for legacy campaigns; supports add, rename, remove, duplicate/empty validation), backend round-robin allocation (`POST /distribution/allocate`), workload cards, compact worklist viewer (`First 5` / `View all` dropdowns), and on-demand UTF-8 BOM CSV exports from persisted assignments.
- **Review (`review.js`)**: Active campaign analytics & completion summary (using persisted API workspace state), campaign history table, and `/model-info` metrics + limitations.

---

## I. Team Learning & Viva Preparation

1. **Why Random Forest?** Handles mixed numeric and categorical features well, resists outliers, and supports calibrated probability estimation without heavy feature scaling.
2. **Why probability ranking instead of binary classification?** With an `11.70%` positive rate, a binary `yes/no` cutoff misses many potential subscribers and cannot adapt to changing calling capacity. Ranking by probability lets managers contact the highest-propensity customers up to any budget.
3. **Why MySQL?** Structured relational data (`1` campaign → `N` customers), foreign key integrity, `DOUBLE` precision storage, and standard SQL pagination (`ORDER BY rank LIMIT ... OFFSET ...`).
4. **Why FastAPI?** Automatic request validation, interactive `/docs` (Swagger UI), clean JSON responses, and fast integration with scikit-learn/pandas.
5. **How does the frontend communicate with the backend?** Standard `fetch()` calls in `frontend/assets/js/api.js` sending `FormData` for CSV uploads and receiving JSON.
6. **How are records saved?** `save_campaign()` inserts into `campaigns`, captures `inserted_primary_key[0]`, assigns `campaign_id` to all customer rows, and appends to `customers` in one transaction.
7. **What happens if CSV validation fails?** FastAPI raises `HTTPException(400/413/422)` *before* `database.save_campaign()` is called, so nothing is written to MySQL.
8. **How are `P1`–`P4` assigned?** Sorted high-to-low; equal probabilities share the best rank in their tie group, mapped to `<=10%` (`P1`), `<=30%` (`P2`), `<=60%` (`P3`), and `<=100%` (`P4`).
9. **What is round-robin distribution?** Iterates through the ranked shortlist and assigns `customer[i]` to `employees[i % count]`, balancing workload and priority mix across employees.
10. **What happens if the database transaction fails?** `with engine.begin():` automatically rolls back the entire transaction so no partial `campaigns` or `customers` rows remain.
11. **How do plans, employees, and assignments survive refresh?** `PUT /campaigns/{id}/plan`, employee CRUD routes, and `POST /campaigns/{id}/distribution/allocate` persist rows in MySQL (`campaign_plans`, `campaign_shortlist`, `campaign_employees`, `customer_assignments`), and `GET /campaigns/{id}/workspace` restores them on startup and campaign switch.

---

## J. Known Limitations & Pending Work

- **No actual outcome capture**: Backend does not store whether a contacted customer answered or subscribed.
- **Page-level filtering on Customers**: Search/filter/sort operates on the current `50`-row page.
- **No authentication**: Designed for local single-manager demonstration.
