# CampaignIntel

**Banking Campaign Intelligence & Decision-Support System**

CampaignIntel is a full-stack decision-support web application for banking marketing teams. It scores customer term-deposit subscription probabilities from uploaded CSV files, ranks customers into priority bands (`P1`–`P4`), calculates capacity-aware contact plans, distributes shortlists across employees via round-robin assignment, and presents held-out model evaluation metrics for transparency.

---

## 1. Problem Statement

Banks run outbound telemarketing campaigns to offer term deposits, but calling every customer is expensive and inefficient. In the UCI Bank Marketing dataset (`bank-full.csv`), only **11.70%** (`5,289` of `45,211`) of contacted customers subscribed to a term deposit. Without propensity ranking and capacity-aware planning, campaign managers cannot determine how many customers to contact to hit a subscription target or how to allocate leads fairly across callers.

## 2. Why CampaignIntel Is Different from a Basic Prediction App

A basic ML app only outputs `yes`/`no` or raw probabilities. CampaignIntel adds a complete **campaign decision-support workflow** on top of calibrated probability predictions:

- **Leakage-free scoring**: Excludes `duration` (only known after a call ends) and `campaign` (current-campaign contact count unavailable at prioritization time).
- **Tie-safe priority banding (`P1`–`P4`)**: Customers with identical probabilities always receive the same priority band.
- **Goal-based contact planning**: Accumulates predicted probabilities in rank order (`Σ probabilities`) to calculate how many contacts are needed to reach a target, and compares that against team calling capacity.
- **Round-robin workforce distribution**: Balances shortlisted customers across employees and exports individual and complete UTF-8 CSV worklists.
- **Built-in model transparency**: Displays held-out test metrics alongside explicit caveats separating predicted estimates from actual campaign outcomes.

## 3. Main Features

- **Dashboard (`#dashboard-view`)**: Active campaign overview, shortlist KPIs (tracking rank-based vs. manual shortlist source), `P1`–`P4` priority breakdown, workflow progress tracker, and recent campaigns with ID badges.
- **Campaigns (`#campaigns-view`)**: Drag-and-drop CSV upload (`,` or `;` separated, up to `20 MB` / `50,000` rows), client/server validation, API/MySQL/model health status, and saved campaign management.
- **Plan (`#plan-view`)**: Goal-based contact volume calculation, feasibility check against calling capacity, dynamic `25%` / `50%` / `75%` / `100%` scenario comparison, and top-ranked shortlist preview.
- **Customers (`#customers-view`)**: Server-paginated customer ranking table (`50` per page), page-level search, priority/probability filters, sorting, accurate filtered pagination footer, and manual shortlist selection.
- **Distribution (`#distribution-view`)**: Employee roster management (add, rename, remove, duplicate/empty validation), round-robin customer allocation, workload comparison, compact employee worklist viewer (`First 5` / `View all` dropdowns), and individual + complete CSV export.
- **Review (`#review-view`)**: Active campaign analytics dashboard (cumulative lift/planning curve, priority distribution, probability histogram, employee workload distribution, saved shortlist and allocation summary), saved campaign history, held-out ML metrics from `GET /model-info`, input feature list, and model limitations.

## 4. Technology Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | HTML5, CSS3 (custom properties), Vanilla JavaScript (ES Modules, `fetch`) |
| **Backend API** | Python 3.12, FastAPI `0.165.0`, Uvicorn `0.54.0`, Pandas `2.3.3` |
| **Machine Learning** | scikit-learn `1.9.0` (`RandomForestClassifier` + `CalibratedClassifierCV` isotonic), Joblib `1.6.0` |
| **Database** | MySQL (`8.x`/`9.x`), SQLAlchemy Core `2.1.9`, PyMySQL `1.1.1`, `cryptography` `44.0.2` |
| **Testing** | FastAPI `TestClient`, `httpx2`, `node --check`, isolated `campaignintel_test` MySQL database |

## 5. System Architecture

CampaignIntel persists both ML predictions and operational workspace state in MySQL:

- **Frontend (`frontend/`)** communicates with **FastAPI (`backend/app/main.py`)** over HTTP/JSON (`http://127.0.0.1:8000`) and restores the active campaign's saved plan, complete shortlist, employee roster, and customer assignments on startup and campaign switching (`GET /campaigns/{id}/workspace`).
- **FastAPI** validates CSVs, runs inference with the serialized **Calibrated Random Forest** pipeline (`backend/app/artifacts/model_pipeline.joblib`), computes deterministic round-robin allocations, and reads/writes all campaign, planning, employee, and assignment records in **MySQL** via `backend/app/database.py`.
- **Employee CSV worklists** are generated client-side on demand (`frontend/assets/js/distribution.js`) directly from the persisted assignments without duplicating CSV blobs in MySQL.

## 6. Actual Project Directory Structure

```text
.
├── .env.example                       # Placeholder MySQL connection URLs (DATABASE_URL, TEST_DATABASE_URL)
├── .gitignore                         # Protects .env, virtualenvs, caches, DB files, and private CSVs
├── .python-version                    # Python version pin
├── PROJECT_MASTER_CONTEXT.md          # Architectural reference context
├── README.md                          # Project documentation (this file)
├── ML/
│   ├── FinalRandomForest.py           # End-to-end training, calibration, and evaluation script
│   ├── bank-full.csv                  # UCI Bank Marketing dataset (45,211 rows)
│   └── artifacts/                     # Training plots, joblib models, metadata, and sample CSVs
├── artifacts/
│   ├── sample_campaign.csv            # 10-row test fixture used by backend/tests/test_api.py
│   └── sample_expected_predictions.csv# Reference probabilities for test verification
├── backend/
│   ├── requirements.txt               # Python dependencies (pinned scikit-learn==1.9.0, PyMySQL, SQLAlchemy)
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py                    # FastAPI app, CSV validation, ML inference, ranking, API routes
│   │   ├── database.py                # SQLAlchemy Core + PyMySQL connection, schema, transactions
│   │   └── artifacts/
│   │       ├── model_pipeline.joblib  # Production preprocessing + calibrated Random Forest pipeline
│   │       ├── model_metadata.json    # Feature list, hyperparameters, held-out test metrics
│   │       └── training_profile.json  # Known training categories for unseen-value warnings
│   └── tests/
│       └── test_api.py                # 47 automated API + MySQL integration tests (A1–F10)
├── docs/
│   └── PROJECT_HANDOFF.md             # Comprehensive team handover and viva guide
└── frontend/
    ├── index.html                     # Single-page application shell (Dashboard, Campaigns, Plan, Customers, Distribution, Review)
    ├── README.md                      # Frontend architecture notes
    └── assets/
        ├── css/
        │   ├── tokens.css             # Design tokens (colors, typography, spacing)
        │   └── app.css                # Application layout and component styles
        └── js/
            ├── api.js                 # Backend fetch client
            ├── app.js                 # Navigation, initialization, campaign switching
            ├── campaigns.js           # System status, CSV upload, saved campaigns
            ├── customers.js           # Paginated customer table, filters, manual selection
            ├── dashboard.js           # Command overview, priority breakdown, workflow progress
            ├── distribution.js        # Employee roster, round-robin allocation, CSV exports
            ├── planner.js             # Goal-based contact planning and 25/50/75/100% scenarios
            ├── review.js              # Campaign completion summary, history, model transparency
            ├── state.js               # Shared browser-memory state + localStorage active campaign ID
            └── ui.js                  # Shared DOM, formatting, and toast helpers
```

## 7. Complete Application Workflow

1. **Upload CSV**: Manager uploads a customer CSV on **Campaigns** (`POST /predict-csv`).
2. **Validate & Predict**: FastAPI validates required columns and numeric ranges, then runs `model.predict_proba(X)` to get subscription probabilities.
3. **Rank & Band**: Customers are stably sorted high-to-low (`rank` `1..N`) and assigned `P1` (top 10%), `P2` (next 20%), `P3` (next 30%), or `P4` (remaining 40%), keeping tied probabilities in the same band.
4. **Persist to MySQL**: FastAPI saves the `campaigns` header row and all `customers` rows inside a single MySQL transaction.
5. **Plan**: On **Plan**, the manager enters a desired number of expected subscriptions and team calling capacity to compute required contacts and compare `25%` / `50%` / `75%` / `100%` scenarios.
6. **Refine Customers**: On **Customers**, the manager inspects rankings, searches/filters by priority or probability, and can optionally create a manually customized shortlist.
7. **Distribute & Export**: On **Distribution**, the manager configures the employee roster, runs round-robin allocation, previews each employee's worklist (`First 5` / `View all`), and exports per-employee or complete CSVs.
8. **Review**: On **Review**, the manager inspects the active campaign completion summary, saved campaign history, held-out model metrics, and model limitations.

## 8. Machine Learning Methodology

- **Dataset**: UCI Bank Marketing (`ML/bank-full.csv`, `45,211` rows, `y` target: `yes`/`no`, `11.70%` positive rate) — public academic benchmark dataset (Moro, Cortez, & Rita, 2014, UCI Machine Learning Repository; contains no private customer PII).
- **Split**: Stratified `80/20` train/test split (`36,168` train / `9,043` held-out test, `random_state=42`).
- **Preprocessing**: `ColumnTransformer` with median imputation for numeric features and most-frequent imputation + `OneHotEncoder(handle_unknown="ignore")` for categorical features.
- **Model & Calibration**: `RandomForestClassifier` (`n_estimators=200`, `max_depth=20`, `min_samples_split=20`, `min_samples_leaf=2`, `max_features=0.5`, `random_state=42`) wrapped in `CalibratedClassifierCV` with **isotonic calibration** (`cv=3`).
- **Prediction Meaning**: Outputs calibrated probability of term-deposit subscription (`y = yes`), **not** whether a customer answers a phone call. Expected subscriptions are calculated by summing predicted probabilities and are statistical estimates, not guarantees.

## 9. Input Features and Excluded Features

**14 Required Model Input Features** (in exact order):
- **Numeric (5)**: `age` (`18–100`), `balance`, `day` (`1–31`), `pdays` (`>= -1`), `previous` (`>= 0`)
- **Categorical (9)**: `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome`

**Excluded Features**:
- `duration`: Excluded because call duration is only known *after* a call finishes (would cause data leakage).
- `campaign`: Excluded because the number of contacts during the current campaign is unavailable at pre-call prioritization time.
- `customer_id`: Preserved in outputs/database for identification, never passed to the model.
- `y` / `actual_outcome`: Never passed to the model; stored only in `customers.true_outcome` if present in the upload.

## 10. Model Evaluation Metrics

Metrics below are from `backend/app/artifacts/model_metadata.json` evaluated on the **held-out test set** (`9,043` records: `1,058` positives, `7,985` negatives) — **not** live campaign results:

| Metric | Value | Meaning |
| --- | --- | --- |
| **Accuracy** | `89.55%` (`0.895499`) | Overall share of correct classifications |
| **Precision** | `66.97%` (`0.669670`) | Among predicted positives, share that subscribed |
| **Recall** | `21.08%` (`0.210775`) | Among actual subscribers, share identified |
| **F1 Score** | `32.06%` (`0.320633`) | Harmonic mean of precision and recall |
| **ROC-AUC** | `80.27%` (`0.802650`) | Ranking discrimination across thresholds |
| **PR-AUC** | `45.48%` (`0.454829`) | Area under the precision–recall curve |
| **Brier Score** | `0.0809` (`0.080943`) | Probability calibration error (lower is better) |

*(5-fold cross-validation ROC-AUC mean: `0.7931`, std: `0.0055`.)*

## 11. Database Design and Relationships (MySQL)

Defined via SQLAlchemy Core in [backend/app/database.py](backend/app/database.py):

- **`campaigns`** (parent table — 1 row per uploaded CSV):
  - `id` (`INT`, Primary Key, `AUTO_INCREMENT`)
  - `name` (`VARCHAR(200)`, `NOT NULL`)
  - `filename` (`VARCHAR(200)`)
  - `uploaded_at` (`DATETIME`, server default `CURRENT_TIMESTAMP`)
  - `model_version` (`VARCHAR(100)`)
  - `total_customers` (`INT`)
- **`customers`** (child table — 1 row per customer):
  - `campaign_id` (`INT`, Primary Key, Foreign Key → `campaigns.id`)
  - `record_id` (`VARCHAR(20)`, Primary Key, e.g. `row-000001`)
  - `customer_id` (`VARCHAR(100)`)
  - `rank` (`INT`, `NOT NULL`)
  - `probability` (`DOUBLE`, `NOT NULL`)
  - `band` (`VARCHAR(2)`, `NOT NULL`, `P1`–`P4`)
  - 14 stored model input columns (`age`, `balance`, `day`, `pdays`, `previous`, `job`, `marital`, `education`, `default`, `housing`, `loan`, `contact`, `month`, `poutcome`)
  - `true_outcome` (`VARCHAR(20)`)
  - Index `ix_customers_rank(campaign_id, rank)`

- **`campaign_plans`** (1-to-0/1 per campaign — saves planning goals and shortlist mode):
  - `campaign_id` (`INT`, Primary Key, Foreign Key → `campaigns.id`)
  - `target_subscriptions` (`INT`, nullable), `calling_capacity` (`INT`, nullable)
  - `planned_count` (`INT`, `NOT NULL`), `shortlist_source` (`VARCHAR(20)`, `"plan"` or `"manual"`), `updated_at` (`DATETIME`)
- **`campaign_shortlist`** (complete selected shortlist per campaign in rank/selection order):
  - Composite Primary Key `(campaign_id, record_id)`
  - Composite Foreign Key `fk_shortlist_customer` `(campaign_id, record_id)` → `customers(campaign_id, record_id)`
  - `shortlist_order` (`INT`, `NOT NULL`), indexed on `(campaign_id, shortlist_order)`
- **`campaign_employees`** (saved team roster per campaign with stable database IDs):
  - `id` (`INT`, Primary Key, `AUTO_INCREMENT`), `campaign_id` (`INT`, Foreign Key → `campaigns.id`)
  - `name` (`VARCHAR(120)`, `NOT NULL`), `display_order` (`INT`, `NOT NULL`), `created_at` (`DATETIME`)
  - Unique constraints on `(campaign_id, name)` and `(campaign_id, id)`
- **`customer_assignments`** (round-robin customer-to-employee assignments):
  - Composite Primary Key `(campaign_id, record_id)` (prevents duplicate customer assignments within a campaign)
  - `employee_id` (`INT`, `NOT NULL`), `assigned_order` (`INT`, `NOT NULL`), `assigned_at` (`DATETIME`)
  - Composite Foreign Keys `fk_assignment_customer` `(campaign_id, record_id)` → `customers(campaign_id, record_id)` and `fk_assignment_employee` `(campaign_id, employee_id)` → `campaign_employees(campaign_id, id)` (prevents cross-campaign employee assignments)

**Transactions**: `save_campaign()`, `save_campaign_plan()`, `delete_campaign_employee()`, `allocate_campaign_assignments()`, and `delete_campaign()` run inside `with engine.begin():` so multi-table writes commit or roll back atomically. Updating a plan/shortlist clears stale `customer_assignments` without deleting saved employees; deleting an employee removes only their assignments while preserving the campaign shortlist; deleting a campaign clears all six tables safely in child-to-parent order.

## 12. Backend API Endpoints

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/` | API info and doc links |
| `GET` | `/health` | Health check (`status`, `model_loaded`, `model_version`, `scikit_learn_version`, `database`) |
| `GET` | `/model-info` | Model name, version, 14 features, and held-out test metrics |
| `POST` | `/predict-csv` | Upload CSV (`file`, `top_n`, optional `campaign_name`), predict, rank, save to MySQL, return predictions & warnings |
| `GET` | `/campaigns` | List all saved campaigns (newest first) |
| `GET` | `/campaigns/{campaign_id}` | Get metadata for a single campaign (`404` if missing) |
| `GET` | `/campaigns/{campaign_id}/customers` | Paginated ranked customers (`limit` `1–1000`, `offset >= 0`) |
| `GET` | `/campaigns/{campaign_id}/workspace` | Get saved plan, complete shortlist, employee roster, and customer assignments |
| `PUT` | `/campaigns/{campaign_id}/plan` | Persist plan inputs and full shortlist (`record_ids`), clearing stale assignments |
| `GET` | `/campaigns/{campaign_id}/employees` | List saved employees for a campaign in display order |
| `POST` | `/campaigns/{campaign_id}/employees` | Add a campaign employee (`201`, rejects duplicate/empty names) |
| `PUT` | `/campaigns/{campaign_id}/employees/{employee_id}` | Rename an employee while keeping their ID and assignments |
| `DELETE` | `/campaigns/{campaign_id}/employees/{employee_id}` | Remove an employee and clear only their assignments (`campaign_shortlist` stays intact) |
| `POST` | `/campaigns/{campaign_id}/distribution/allocate` | Execute deterministic round-robin assignment and save to MySQL |
| `DELETE` | `/campaigns/{campaign_id}` | Delete a campaign and all associated workspace and customer rows (`404` if missing) |

## 13. Installation and Environment Setup

**Requirements**: Python `3.12` (recommended; `scikit-learn==1.9.0` must match the saved model), MySQL Server (`8.x` or `9.x`).

```bash
python3.12 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
cp .env.example .env
```

Edit `.env` with your local MySQL credentials (never commit `.env`):

```dotenv
DATABASE_URL=mysql+pymysql://campaignintel_user:your_password@127.0.0.1:3306/campaignintel
TEST_DATABASE_URL=mysql+pymysql://campaignintel_user:your_password@127.0.0.1:3306/campaignintel_test
```

## 14. MySQL Database Setup (macOS)

1. Start MySQL (via **System Settings → MySQL** or `sudo /usr/local/mysql/support-files/mysql.server start`).
2. Create the development and isolated test databases:
   ```sql
   CREATE DATABASE IF NOT EXISTS campaignintel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE DATABASE IF NOT EXISTS campaignintel_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
3. Tables (`campaigns`, `customers`, `campaign_plans`, `campaign_shortlist`, `campaign_employees`, `customer_assignments`) are created automatically by SQLAlchemy `metadata.create_all(engine)` on backend startup.

## 15. How to Run Frontend and Backend

Start the FastAPI backend (Terminal 1):
```bash
cd backend/app
../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Start the static frontend server (Terminal 2):
```bash
python3 -m http.server 5500 --bind 127.0.0.1 --directory frontend
```

Open `http://127.0.0.1:5500/index.html` in your browser (API docs at `http://127.0.0.1:8000/docs`).

## 16. How to Run Automated Tests

**Backend API & MySQL integration suite** (`47` tests `A1`–`F10` against isolated `campaignintel_test`):
```bash
backend/.venv/bin/python backend/tests/test_api.py
```
*(Safety guard in `test_api.py` blocks execution if `TEST_DATABASE_URL` matches `DATABASE_URL` or points to `campaignintel` / a non-test database.)*

**Frontend JavaScript syntax check**:
```bash
for f in frontend/assets/js/*.js; do node --check "$f" || exit 1; done
```

## 17. Screenshots

- `[Placeholder: Dashboard View — Campaign command overview & P1–P4 distribution]`
- `[Placeholder: Campaigns View — CSV upload & saved campaigns table]`
- `[Placeholder: Plan View — Goal-based contact planning & 25/50/75/100% scenarios]`
- `[Placeholder: Customers View — Ranked table, filters & shortlist selection]`
- `[Placeholder: Distribution View — Employee roster, round-robin allocation & CSV export]`
- `[Placeholder: Review View — Completion summary, campaign history & model transparency]`

## 18. Current Limitations

- **No actual outcome tracking**: The backend does not record whether a customer answered a call or subscribed after outreach, so live conversion vs. predicted comparisons are not available.
- **Page-scoped customer search/filtering**: On the Customers page, search, priority/probability filters, and sorting apply to the currently loaded `50`-record page.
- **Single-user local setup**: No authentication or role-based access control is implemented.

## 19. Future Improvements

- Record actual call outcomes (`answered`, `subscribed`, `declined`) to compare predicted vs. actual campaign performance.
- Add server-side search, filtering, and sorting across all campaign customers.
- Add per-customer feature explanation cards using the 14 stored model inputs.

## 20. Team Contributions

- **Team Member 1**: `[Placeholder — e.g., ML pipeline, calibration & evaluation]`
- **Team Member 2**: `[Placeholder — e.g., FastAPI backend & MySQL database integration]`
- **Team Member 3**: `[Placeholder — e.g., Frontend SPA, planning & distribution workflows]`
- **Team Member 4**: `[Placeholder — e.g., Testing, QA verification & documentation]`
