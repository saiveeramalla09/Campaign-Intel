# CampaignIntel — Architecture Map

Verified source-code map of the six core operations across the frontend (`frontend/assets/js/`), FastAPI backend (`backend/app/main.py`), ML pipeline (`backend/app/artifacts/model_pipeline.joblib`), and MySQL/TiDB persistence layer (`backend/app/database.py`).

---

## 1. CSV Upload and ML Prediction

- **Frontend File & Event Handler**:
  - `frontend/assets/js/campaigns.js` → `initCampaigns()` attaches `submit` on `#campaign-upload-form` to `handleUploadSubmit(event)`.
  - Drag/drop & file selection handled by `setupFileDrop()` → `displaySelectedFile(file)`.
- **API Function & HTTP Endpoint**:
  - `frontend/assets/js/api.js` → `api.uploadCampaign(formData)` → `POST /predict-csv` (`multipart/form-data` with `file`, `top_n`, `campaign_name`).
- **FastAPI Route & Handler**:
  - `backend/app/main.py` → `@app.post("/predict-csv")` → `predict_csv(file, top_n, campaign_name)`.
- **Helper Functions Involved**:
  - `read_csv_upload(file)` (`.csv` extension, `<= 20 MB`, `<= 50,000` rows, `,` or `;` separator detection, UTF-8 BOM handling).
  - `check_required_columns(df)` (verifies all 14 `FEATURES` columns exist).
  - `prepare_model_input(df)` (numeric coercion and `NUMERIC_RANGES` validation).
  - `rank_customers(df, probabilities)` (stable descending sort, `make_record_ids()`, tie-safe `P1`–`P4` banding via `PRIORITY_BANDS`).
  - `make_warnings(df, X)` (ignored columns, missing `customer_id`, `find_outcome_column(df)`, unseen categories, blank cells).
  - `build_database_table(df, X, results)` (merges scored outputs with the 14 input features and optional `true_outcome`).
- **ML Functions**:
  - Startup load in `backend/app/main.py`: `model = joblib.load(MODEL_FILE)` (`backend/app/artifacts/model_pipeline.joblib`, `CalibratedClassifierCV` wrapping `RandomForestClassifier`).
  - Inference inside `predict_csv()`: `probabilities = model.predict_proba(X)[:, YES_COLUMN]`.
- **Database Operations & Affected Tables**:
  - `backend/app/database.py` → `save_campaign(campaign_name, filename, model_version, table)` inside `with engine.begin():`.
  - **Tables written**: `campaigns` (1 header row) and `customers` (`N` rows with composite PK `(campaign_id, record_id)`).
- **Request & Response Flow**:
  1. Browser sends `FormData` (`file`, `top_n`, `campaign_name`) to `POST /predict-csv`.
  2. FastAPI validates CSV, runs `model.predict_proba(X)`, ranks & bands customers, and writes `campaigns` + `customers` atomically.
  3. Response JSON returns `campaign_id`, `filename`, `total_customers`, `requested_top_n`, `returned_top_n`, `model_version`, `selected_model`, `what_is_predicted`, `expected_subscriptions_top_n`, `expected_subscription_rate_top_n`, `warnings`, `top_customers`, and `all_ranked_predictions`.
  4. `handleUploadSubmit()` calls `showUploadResult(result)`, `loadCampaigns()`, `selectCampaign(created)`, `resetDerivedCampaignData()`, and `onCampaignSelectCallback(created)` (`handleActiveCampaignChanged()` in `app.js`).

---

## 2. Campaign Planning and Shortlist Persistence

- **Frontend File & Event Handler**:
  - `frontend/assets/js/planner.js` → `initPlanner()` attaches `click` on `#calculate-plan` to `calculatePlan({ notify: true })` (while `input` listeners on `#subscription-target` and `#calling-capacity` call `previewPlanInputs()` without writing to DB).
  - On tab load: `loadPlanData()` loads full campaign customers via `loadAllCampaignCustomers(campaign.id)` (`state.js`) and renders `renderSavedPlanState()`.
- **API Function & HTTP Endpoint**:
  - `frontend/assets/js/api.js` → `api.savePlan(campaignId, payload)` → `PUT /campaigns/{campaign_id}/plan` (`application/json`).
  - Restore on load / campaign switch: `state.js` → `loadCampaignWorkspace(campaignId)` → `api.workspace(campaignId)` → `GET /campaigns/{campaign_id}/workspace`.
- **FastAPI Route & Handler**:
  - `backend/app/main.py` → `@app.put("/campaigns/{campaign_id}/plan")` → `save_campaign_plan(campaign_id, payload: CampaignPlanRequest)`.
  - `backend/app/main.py` → `@app.get("/campaigns/{campaign_id}/workspace")` → `campaign_workspace(campaign_id)`.
- **Helper Functions Involved**:
  - Frontend (`planner.js`): `readPlanInputs()`, `computeContactPlan(customers, target, capacity)`, `deduplicateByRecordId(customers)`, `renderPlanSummary()`, `computeScenarios()`, `renderScenarios()`, `renderShortlist()` (10-row UI preview via `SHORTLIST_PREVIEW_LIMIT = 10`), `applyWorkspaceData()` (`state.js`).
  - Backend (`main.py` / `database.py`): `get_campaign_or_404(campaign_id)`, `_read_workspace_with_connection(connection, campaign_id)`, `_format_customer_row(row)`.
- **ML Functions**:
  - None (uses stored `customers.probability` values).
- **Database Operations & Affected Tables**:
  - `backend/app/database.py` → `save_campaign_plan(campaign_id, target_subscriptions, calling_capacity, shortlist_source, record_ids)` inside `with engine.begin():`.
  - **Tables written**: deletes prior rows for `campaign_id` in `customer_assignments`, `campaign_shortlist`, `campaign_plans`; validates `record_ids` belong to `customers` for `campaign_id`; inserts new `campaign_plans` row (`shortlist_source = "plan"`) and all `campaign_shortlist` rows in `shortlist_order`.
- **Request & Response Flow**:
  1. `calculatePlan()` sends `{ target_subscriptions, calling_capacity, shortlist_source: "plan", record_ids }` to `PUT /campaigns/{campaign_id}/plan`.
  2. Backend validates campaign & customer ownership, updates `campaign_plans` + `campaign_shortlist`, clears stale `customer_assignments`, and returns the refreshed workspace `{ plan, shortlist_customers, employees, assignments }`.
  3. Frontend calls `applyWorkspaceData(campaign.id, workspace)` so `state.plannedCustomers` holds the complete shortlist while Plan renders the 10-row preview.

---

## 3. Manual Customer Selection

- **Frontend File & Event Handler**:
  - `frontend/assets/js/customers.js` → `initCustomers({ onNavigate })`:
    - Individual row checkboxes inside `renderCustomerRows()` update `state.selectedCustomers`.
    - `#customer-bulk-select` (`change`) → `handleBulkSelect(ratio)` (loads all ranked customers via `loadAllCampaignCustomers(campaign.id)` and selects `Top 25%`, `Top 50%`, `Top 75%`, or `All`).
    - `#select-page-customers` (`click`) selects filtered rows on current 50-row page; `#clear-selected-customers` (`click`) clears `state.selectedCustomers`.
    - `#apply-customer-shortlist` (`click`) persists the manual shortlist.
- **API Function & HTTP Endpoint**:
  - Pagination read: `api.customers(campaignId, limit, offset)` → `GET /campaigns/{campaign_id}/customers?limit=50&offset=0` (and `limit=1000` inside `loadAllCampaignCustomers()`).
  - Save manual shortlist: `api.savePlan(campaignId, payload)` → `PUT /campaigns/{campaign_id}/plan` with `shortlist_source: "manual"`.
- **FastAPI Route & Handler**:
  - `backend/app/main.py` → `@app.get("/campaigns/{campaign_id}/customers")` → `campaign_customers(campaign_id, limit, offset)`.
  - `backend/app/main.py` → `@app.put("/campaigns/{campaign_id}/plan")` → `save_campaign_plan(campaign_id, payload)`.
- **Helper Functions Involved**:
  - Frontend (`customers.js`): `customerKey()`, `filterAndSortCustomers()`, `summarizeSelection()`, `renderSelectionSummary()`, `renderBulkSelectDropdown()`, `renderPriorityIntelligence()`, `applyWorkspaceData()` (`state.js`).
  - Backend: `get_campaign_or_404()`, `database.get_customers()`, `database.save_campaign_plan()`.
- **ML Functions**:
  - None.
- **Database Operations & Affected Tables**:
  - Read: `database.get_customers(campaign_id, limit, offset)` queries `customers` ordered by `rank`.
  - Write: `database.save_campaign_plan(...)` updates `campaign_plans` (`shortlist_source = "manual"`), replaces `campaign_shortlist`, and clears stale `customer_assignments`.
- **Request & Response Flow**:
  1. Manager selects rows or a bulk range on **Customers** (`state.selectedCustomers` updated across pages).
  2. Clicking **Use as shortlist** sorts `state.selectedCustomers` by `rank` and sends `{ target_subscriptions, calling_capacity, shortlist_source: "manual", record_ids }` to `PUT /campaigns/{campaign_id}/plan`.
  3. Backend persists the manual shortlist and returns the updated workspace; frontend calls `applyWorkspaceData()`, reveals `#customers-go-distribution`, and shows a confirmation toast with a **View in Distribution →** link.

---

## 4. Employee Management

- **Frontend File & Event Handler**:
  - `frontend/assets/js/distribution.js` → `initDistribution({ onNavigate })`:
    - `#add-employee-btn` (`click`) & `#new-employee-name` (`Enter`) → `handleAddEmployee()`.
    - `#employee-count` (`change`) → `handleEmployeeCountChange()`.
    - Inline name input (`change`) in `renderEmployeeRoster()` → `handleRenameEmployee(employee, input)`.
    - `Remove` button (`click`) in `renderEmployeeRoster()` → `handleRemoveEmployee(employee)`.
- **API Function & HTTP Endpoint**:
  - `api.addEmployee(campaignId, name)` → `POST /campaigns/{campaign_id}/employees`
  - `api.renameEmployee(campaignId, employeeId, name)` → `PUT /campaigns/{campaign_id}/employees/{employee_id}`
  - `api.deleteEmployee(campaignId, employeeId)` → `DELETE /campaigns/{campaign_id}/employees/{employee_id}`
  - *(Also available in backend: `GET /campaigns/{campaign_id}/employees` → `list_campaign_employees()`)*
- **FastAPI Route & Handler**:
  - `backend/app/main.py`:
    - `create_campaign_employee(campaign_id, payload: EmployeeCreateRequest)`
    - `update_campaign_employee(campaign_id, employee_id, payload: EmployeeCreateRequest)`
    - `remove_campaign_employee(campaign_id, employee_id)`
- **Helper Functions Involved**:
  - Frontend (`distribution.js`): `validateEmployeeNames()`, `nextDefaultEmployeeName()`, `setValidationMessage()`, `renderEmployeeRoster()`, `refreshDistributionView()`.
  - Backend (`database.py`): `add_campaign_employee()`, `rename_campaign_employee()`, `delete_campaign_employee()`, `_read_workspace_with_connection()`.
- **ML Functions**:
  - None.
- **Database Operations & Affected Tables**:
  - **Add**: inserts into `campaign_employees` with unique `(campaign_id, name)` check (`409` on duplicate via `DuplicateEmployeeError`).
  - **Rename**: updates `campaign_employees.name` keeping `id` and `customer_assignments` intact.
  - **Delete**: inside `with engine.begin():`, deletes that employee's rows from `customer_assignments` and then deletes the row from `campaign_employees`, leaving `campaign_shortlist` untouched.
- **Request & Response Flow**:
  1. Add returns `201` with `{ id, campaign_id, name, display_order, created_at }` and appends to `state.employees`.
  2. Rename returns updated `workspace`; Delete returns `{ deleted_employee_id, workspace }` and calls `applyWorkspaceData()` + `renderEmployeeRoster()` + `refreshDistributionView()`.

---

## 5. Customer Allocation

- **Frontend File & Event Handler**:
  - `frontend/assets/js/distribution.js` → `initDistribution()`:
    - `#allocate-employees` (`click`) → `allocateEmployees()`.
    - `#worklist-employee-select` (`change`) & `#worklist-limit-select` (`change`) update `renderSelectedWorklist()`.
    - `#worklist-export-btn` (`click`) → `downloadEmployeeCsv(employee)`; `#export-all-csv` (`click`) → `downloadAllAllocationsCsv()`.
- **API Function & HTTP Endpoint**:
  - `frontend/assets/js/api.js` → `api.allocateDistribution(campaignId)` → `POST /campaigns/{campaign_id}/distribution/allocate`.
  - *(CSV exports are generated client-side in `distribution.js` directly from `state.employeeAssignments` — no extra backend request.)*
- **FastAPI Route & Handler**:
  - `backend/app/main.py` → `@app.post("/campaigns/{campaign_id}/distribution/allocate")` → `allocate_campaign_distribution(campaign_id)`.
- **Helper Functions Involved**:
  - Frontend (`distribution.js`): `validateEmployeeNames()`, `renderDistributionOverview()`, `renderEmployeeAssignments()`, `renderSelectedWorklist()`, `buildCsvRowsForEmployee()`, `buildCsvString()`, `triggerCsvDownload()`.
  - Backend (`database.py`): `get_campaign_or_404()`, `allocate_campaign_assignments(campaign_id)`, `_read_workspace_with_connection()`, `_build_employee_assignments()`.
- **ML Functions**:
  - None.
- **Database Operations & Affected Tables**:
  - `allocate_campaign_assignments(campaign_id)` inside `with engine.begin():`:
    - Reads `campaign_employees` (ordered by `display_order, id`) and `campaign_shortlist` (ordered by `shortlist_order`).
    - Deletes existing `customer_assignments` for `campaign_id`.
    - Assigns `employees[idx % len(employees)]` round-robin and bulk-inserts into `customer_assignments` (composite PK `(campaign_id, record_id)` prevents duplicate assignments; composite FK `(campaign_id, employee_id)` prevents cross-campaign assignments).
- **Request & Response Flow**:
  1. `allocateEmployees()` calls `POST /campaigns/{campaign_id}/distribution/allocate`.
  2. Server runs round-robin assignment on persisted shortlist & employees, saves `customer_assignments`, and returns the full `workspace`.
  3. Frontend runs `applyWorkspaceData(campaign.id, workspace)` and renders KPI strip (`renderDistributionOverview()`), employee cards (`renderEmployeeAssignments()`), and worklist table (`renderSelectedWorklist()`).

---

## 6. Campaign Review and Analytics

- **Frontend File & Event Handler**:
  - `frontend/assets/js/app.js` → `showSection("review")` calls `loadReview()` (`frontend/assets/js/review.js`).
  - `frontend/assets/js/review.js` → `initReview({ onCampaignSelect })` binds `#refresh-review` (`click` → `loadCampaigns()` + `loadReview()`), and `renderReviewHistory()` binds `Inspect` buttons to `selectCampaign()`, `resetDerivedCampaignData()`, `onCampaignSelectCallback()`, `renderReviewCampaign()`, and `renderReviewHistory()`.
- **API Function & HTTP Endpoint**:
  - Workspace restore (on startup / campaign switch): `api.workspace(campaignId)` → `GET /campaigns/{campaign_id}/workspace`.
  - Full campaign customers (for priority breakdown & cumulative curve): `state.js` → `loadAllCampaignCustomers(campaign.id)` → `api.customers(campaignId, 1000, offset)` → `GET /campaigns/{campaign_id}/customers`.
  - Campaign history list: `api.campaigns()` → `GET /campaigns`.
  - Model evaluation details (for collapsed technical audit section): `api.modelInfo()` → `GET /model-info`.
- **FastAPI Route & Handler**:
  - `backend/app/main.py`: `campaign_workspace(campaign_id)`, `campaign_customers(campaign_id, limit, offset)`, `list_campaigns()`, and `model_info()`.
- **Helper Functions Involved**:
  - `review.js`: `renderReviewCampaign()`, `renderCampaignOverviewKPIs()`, `renderEmployeeWorkloadSection()`, `loadReviewPriorityDistribution()`, `summarizeCampaignPriority()`, `summarizeShortlistExpected()`, `summarizeAllocationState()`, `renderReviewHistory()`, `buildModelMetricsList()`, `renderReviewMetrics()`, `renderModelTransparency()`.
  - `reviewCharts.js`: `calculateCampaignSummary()`, `getPriorityCounts()`, `calculateCumulativeExpectedSubscriptions()`, `createCumulativeChart()`, `createPriorityChart()`, `createEmployeeWorkloadChart()`, `destroyAllReviewCharts()`, `destroyChart()`.
- **ML Functions**:
  - None at runtime; `model_info()` reads precomputed offline test metrics from `backend/app/artifacts/model_metadata.json` (`metadata.get("test_metrics", {})`).
- **Database Operations & Affected Tables**:
  - Read-only queries via `database.list_campaigns()`, `database.get_customers()`, and `database.get_campaign_workspace()` across `campaigns`, `customers`, `campaign_plans`, `campaign_shortlist`, `campaign_employees`, and `customer_assignments`.
- **Request & Response Flow**:
  1. `loadReview()` renders active campaign overview KPIs, target progress bar, shortlist/allocation summary, and campaign history from `state`.
  2. `loadReviewPriorityDistribution()` fetches all ranked customers via `loadAllCampaignCustomers(campaign.id)`, updates the stacked `P1–P4` bar, and draws the Chart.js cumulative curve (`createCumulativeChart`), priority chart (`createPriorityChart`), and employee workload chart (`createEmployeeWorkloadChart`).
  3. `loadReview()` fetches `GET /model-info` to populate the collapsed `#review-technical-details` audit section.
