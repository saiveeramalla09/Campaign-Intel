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
        UI["Campaigns, Customers, Review Views"]
        MEM["Frontend-Only State (state.js)\nPlan, Manual Shortlist, Round-Robin Distribution\n(Browser Memory Only — NOT Persisted)"]
        CSV["Client-Side CSV Export"]
        MEM --> CSV
    end

    subgraph Backend["FastAPI Backend (Port 8000 - Python 3.12)"]
        API["main.py\nCSV Validation, Ranking, P1-P4 Banding"]
        ML["Calibrated Random Forest\nmodel_pipeline.joblib (scikit-learn 1.9.0)"]
        DBLayer["database.py\nSQLAlchemy Core + PyMySQL"]
        API --> ML
        API --> DBLayer
    end

    subgraph Storage["MySQL Server (Port 3306)"]
        DB[("campaignintel\ncampaigns & customers tables")]
    end

    UI -->|"HTTP/JSON & FormData"| API
    UI -.->|"Reads ranked customers"| MEM
    DBLayer -->|"Transactional SQL"| DB
```

- **HTML, CSS & JavaScript Frontend (`frontend/`)**: Single-page application served statically on port `5500`. Uses native ES modules (`fetch`) to call FastAPI, and holds planning/distribution state in browser memory (`state.js`).
- **FastAPI Backend (`backend/app/main.py`)**: Validates uploaded CSVs, executes ML inference, computes ranks and `P1`–`P4` bands, and exposes REST endpoints on port `8000`.
- **Machine Learning Model (`backend/app/artifacts/model_pipeline.joblib`)**: Pre-trained scikit-learn `Pipeline` (`ColumnTransformer` + `CalibratedClassifierCV(RandomForestClassifier, method="isotonic")`).
- **MySQL Database (`backend/app/database.py`)**: Stores `campaigns` and `customers` (predictions + 14 input features) via SQLAlchemy Core and `PyMySQL`.

---

## C. Actual Directory Structure

| Path | Classification | Purpose |
| --- | --- | --- |
| `backend/app/main.py` | App execution | FastAPI app, CSV parsing/validation, ML inference, ranking, API routes |
| `backend/app/database.py` | App execution | MySQL connection (`DATABASE_URL`), schema (`campaigns`, `customers`), transactions |
| `backend/app/artifacts/` | ML inference | `model_pipeline.joblib`, `model_metadata.json`, `training_profile.json` |
| `backend/requirements.txt` | App execution | Pinned Python dependencies (`fastapi`, `scikit-learn==1.9.0`, `SQLAlchemy`, `PyMySQL`, `cryptography`) |
| `backend/tests/test_api.py` | Testing | 37 automated API & MySQL integration tests (`A1`–`E11`) |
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
| 6 | Set goal & capacity, compare scenarios | Frontend (`planner.js`) | **No (browser memory only)** |
| 7 | Search/filter/manually select shortlist | Frontend (`customers.js`) | **No (browser memory only)** |
| 8 | Assign employees via round-robin | Frontend (`distribution.js`) | **No (browser memory only)** |
| 9 | Export per-employee / complete CSV | Frontend (`distribution.js`) | **No (downloaded file)** |
| 10 | Open Review page | Frontend (`review.js`) + FastAPI (`/campaigns`, `/model-info`) | Campaign history & metrics from backend; shortlist/allocation summary from browser memory |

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
- `DELETE /campaigns/{campaign_id}` — Deletes child `customers` rows then the `campaigns` row in one transaction.

---

## G. Database Explanation (`backend/app/database.py`)

- **Connection**: Configured via `DATABASE_URL` (`mysql+pymysql://...`), normalized in `_normalize_database_url()`, with `pool_pre_ping=True`. No silent SQLite fallback in application config.
- **`campaigns`**: `id` (`INT` PK `AUTO_INCREMENT`), `name` (`VARCHAR(200)`), `filename` (`VARCHAR(200)`), `uploaded_at` (`DATETIME` default `CURRENT_TIMESTAMP`), `model_version` (`VARCHAR(100)`), `total_customers` (`INT`).
- **`customers`**: Composite PK `(campaign_id, record_id)`, `campaign_id` FK → `campaigns.id`, `customer_id`, `rank` (`INT`), `probability` (`DOUBLE`), `band` (`VARCHAR(2)`), 14 model inputs, `true_outcome` (`VARCHAR(20)`), and index `ix_customers_rank(campaign_id, rank)`.
- **Transactions**: `save_campaign()` and `delete_campaign()` both use `with engine.begin():`, guaranteeing atomic commit or full rollback on error.

---

## H. Frontend Explanation (`frontend/`)

- **Dashboard (`dashboard.js`)**: Active campaign KPIs, `P1`–`P4` distribution bar/table, workflow progress tracker, shortlist source description (`plan` vs. `manual`), and recent campaigns with `#id` badges.
- **Campaigns (`campaigns.js`)**: `/health` & `/model-info` status cards, CSV drag-and-drop upload, and saved campaigns table.
- **Plan (`planner.js`)**: Fetches all campaign customers (`limit=1000`), computes `computeContactPlan(customers, target, capacity)`, and renders `25%` / `50%` / `75%` / `100%` scenarios (`computeScenarios`).
- **Customers (`customers.js`)**: Fetches `50`-row pages, computes full-campaign `P1`–`P4` distribution, filters/sorts the active page with an accurate filtered footer, and builds manual shortlists (`Apply as shortlist`).
- **Distribution (`distribution.js`)**: Editable employee roster (empty/duplicate validation), round-robin allocation (`index % employees.length`), workload cards, compact worklist viewer (`First 5` / `View all` dropdowns), and individual/complete UTF-8 BOM CSV exports.
- **Review (`review.js`)**: Active campaign completion summary (using API + browser-memory state with explicit persistence caveats), campaign history table, and `/model-info` metrics + limitations.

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
11. **Which features are not persisted?** Contact plans, manual shortlist selections, and employee worklist allocations live only in `frontend/assets/js/state.js` (browser memory) and reset on reload.

---

## J. Known Limitations & Pending Work

- **No backend persistence for plans or allocations**: Stored only in browser memory (`state.js`).
- **No actual outcome capture**: Backend does not store whether a contacted customer answered or subscribed.
- **Page-level filtering on Customers**: Search/filter/sort operates on the current `50`-row page.
- **No authentication**: Designed for local single-manager demonstration.
