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
| `backend/app/database.py` | MySQL connection (`DATABASE_URL`), SQLAlchemy Core schema (`campaigns`, `customers`), transactions |
| `backend/app/artifacts/` | Production inference files: `model_pipeline.joblib`, `model_metadata.json`, `training_profile.json` |
| `backend/requirements.txt` | Pinned Python dependencies |
| `backend/tests/test_api.py` | 37 automated API & MySQL integration tests (`A1`–`E11`) against `campaignintel_test` |
| `frontend/index.html` | SPA shell for all 6 views (`dashboard`, `campaigns`, `plan`, `customers`, `distribution`, `review`) |
| `frontend/assets/css/` | `tokens.css` (design tokens) and `app.css` (layout & component styles) |
| `frontend/assets/js/` | `api.js`, `app.js`, `campaigns.js`, `customers.js`, `dashboard.js`, `distribution.js`, `planner.js`, `review.js`, `state.js`, `ui.js` |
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
- **Transactions**: `save_campaign()` and `delete_campaign()` run inside `with engine.begin():` for atomic commit/rollback.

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
| `DELETE /campaigns/{campaign_id}` | Delete campaign and its customer rows |

## 7. Persisted vs. Frontend-Only Functionality

- **Persisted in MySQL**: Campaign uploads, predicted probabilities, ranks, `P1`–`P4` bands, 14 input features, and optional `true_outcome`.
- **Frontend-Only (Browser Memory in `state.js`)**:
  - **Dashboard (`dashboard.js`)**: Active campaign overview, `P1`–`P4` breakdown, workflow progress, shortlist source tracking (`plan` vs. `manual`), and recent campaigns with `#id` badges.
  - **Plan (`planner.js`)**: Goal-based contact volume calculation, feasibility check, and `25%` / `50%` / `75%` / `100%` scenario comparison.
  - **Customers (`customers.js`)**: Paginated table (`50`/page), page-level search/priority/probability filters, sorting, accurate filtered pagination footer, and manual shortlist selection.
  - **Distribution (`distribution.js`)**: Employee roster editor (empty/duplicate validation), round-robin allocation, workload comparison, `First 5` / `View all` worklist dropdowns, and client-side UTF-8 BOM CSV exports.
  - **Review (`review.js`)**: Active campaign completion summary (using API + browser-memory state), campaign history, and `/model-info` transparency.

## 8. Known Limitations

1. Contact plans, manual shortlists, and employee round-robin allocations exist only in browser memory and reset on reload.
2. Actual call outcomes and confirmed subscriptions are not recorded; **Review** shows offline held-out test metrics, not live conversion results.
3. Search, filtering, and sorting on **Customers** apply to the currently loaded `50`-record page.
4. `DELETE /campaigns/{campaign_id}` is implemented in `main.py` and `api.js` but has no UI button.
5. No user authentication or role-based access control.
