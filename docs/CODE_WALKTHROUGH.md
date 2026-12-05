# CampaignIntel — Team Code Walkthrough

A plain-English guide to how every part of CampaignIntel works from upload to review.

---

## 1. Demo Flow (Step by Step)

| Step | Page | Frontend File & Function | API Route | Backend Function (`main.py` / `database.py`) | Database Tables Read / Written |
| --- | --- | --- | --- | --- | --- |
| **1. Upload CSV** | Campaigns | `campaigns.js` → `handleUploadSubmit()` → `api.uploadCampaign()` | `POST /predict-csv` | `main.py: predict_csv()` → `database.py: save_campaign()` | Writes `campaigns`, `customers` |
| **2. Predict & Rank** | Campaigns | *(Runs on upload)* | `POST /predict-csv` | `main.py: prepare_model_input()`, `rank_customers()` | Writes `campaigns`, `customers` |
| **3. Plan Contacts** | Plan | `planner.js` → `calculatePlan()` → `api.savePlan()` | `PUT /campaigns/{campaign_id}/plan` | `main.py: save_campaign_plan()` → `database.py: save_campaign_plan()` | Writes `campaign_plans`, `campaign_shortlist`; clears `customer_assignments` |
| **4. Manual Shortlist** | Customers | `customers.js` → `#apply-customer-shortlist` click / `handleBulkSelect()` → `api.savePlan()` | `PUT /campaigns/{campaign_id}/plan` | `main.py: save_campaign_plan()` → `database.py: save_campaign_plan()` | Writes `campaign_plans`, `campaign_shortlist`; clears `customer_assignments` |
| **5. Add Employees** | Distribution | `distribution.js` → `handleAddEmployee()` → `api.addEmployee()` | `POST /campaigns/{campaign_id}/employees` | `main.py: create_campaign_employee()` → `database.py: add_campaign_employee()` | Writes `campaign_employees` |
| **6. Allocate Worklists** | Distribution | `distribution.js` → `allocateEmployees()` → `api.allocateDistribution()` | `POST /campaigns/{campaign_id}/distribution/allocate` | `main.py: allocate_campaign_distribution()` → `database.py: allocate_campaign_assignments()` | Reads `campaign_employees`, `campaign_shortlist`; writes `customer_assignments` |
| **7. Review & Export** | Review / Distribution | `review.js` → `loadReview()` / `distribution.js` → `downloadEmployeeCsv()` | `GET /campaigns/{campaign_id}/workspace`, `GET /model-info` | `main.py: campaign_workspace()`, `model_info()` → `database.py: get_campaign_workspace()` | Reads `campaign_plans`, `campaign_shortlist`, `campaign_employees`, `customer_assignments`, `customers` |

*(On page refresh or campaign switch, `app.js` calls `loadCampaignWorkspace()` in `state.js`, which fetches `GET /campaigns/{campaign_id}/workspace` so plans, shortlists, employees, and assignments stay intact.)*

---

## 2. Database Tables (`backend/app/database.py`)

| Table | Purpose (1-line) | Key & Foreign Key Relationships |
| --- | --- | --- |
| `campaigns` | Stores one header row per uploaded CSV campaign. | PK: `id` |
| `customers` | Stores each customer's rank, probability, `P1–P4` band, and 14 input columns. | PK: `(campaign_id, record_id)` · FK `campaign_id` → `campaigns.id` |
| `campaign_plans` | Stores the saved subscription target, calling capacity, and shortlist mode (`plan` or `manual`). | PK & FK: `campaign_id` → `campaigns.id` |
| `campaign_shortlist` | Stores the exact ordered list of customers chosen for outreach. | PK: `(campaign_id, record_id)` · Composite FK → `customers(campaign_id, record_id)` |
| `campaign_employees` | Stores the team roster for a campaign with unique employee names. | PK: `id` · FK `campaign_id` → `campaigns.id` · Unique `(campaign_id, name)` and `(campaign_id, id)` |
| `customer_assignments` | Links each shortlisted customer to at most one employee in the same campaign. | PK: `(campaign_id, record_id)` · Composite FKs → `customers(campaign_id, record_id)` and `campaign_employees(campaign_id, id)` |

---

## 3. Where the Core Logic Lives

- **Where the ML model is loaded:** `backend/app/main.py` loads `backend/app/artifacts/model_pipeline.joblib` once at startup (`model = joblib.load(MODEL_FILE)`).
- **Where probabilities become `P1` to `P4` bands:** `backend/app/main.py` inside `rank_customers(df, probabilities)` using `PRIORITY_BANDS` (`P1` top 10%, `P2` next 20%, `P3` next 30%, `P4` remaining 40%, keeping tied probabilities in the same band).
- **Where round-robin allocation happens:** `backend/app/database.py` inside `allocate_campaign_assignments(campaign_id)`, looping over the saved `campaign_shortlist` and assigning `employees[idx % len(employees)]` inside a single transaction.

---

## 4. How to Start Locally (5 Lines)

```bash
cp .env.example .env                     # 1. Add your MySQL credentials
# 2. Ensure MySQL is running and databases `campaignintel` & `campaignintel_test` exist
backend/.venv/bin/pip install -r backend/requirements.txt   # 3. First-time setup
make dev                                 # 4. Starts backend (:8000) & frontend (:5500)
# 5. Open http://127.0.0.1:5500/index.html
```
