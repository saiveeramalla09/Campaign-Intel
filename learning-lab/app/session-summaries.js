/**
 * session-summaries.js
 * Source-verified technical summaries, execution walkthroughs, takeaways,
 * and expandable project-review Q&As for all 6 CampaignIntel operations.
 */

export const SESSION_SUMMARIES = {
  "csv-ml": {
    subtitle: "Frontend Upload -> POST /predict-csv -> ML Scoring -> MySQL Persistence",
    overview:
      "Scores a bank customer CSV with the calibrated Random Forest model, ranks customers into P1–P4 priority bands, and stores the entire campaign in MySQL inside one atomic transaction.",
    walkthrough: [
      {
        title: "User uploads the CSV",
        boundary: "Browser UI",
        stepId: "csv-1",
        detail: "The manager selects a .csv file, optional campaign name, and top_n limit on the Campaigns page."
      },
      {
        title: "campaigns.js handles the form submission",
        boundary: "Frontend JS",
        stepId: "csv-1",
        detail: "handleUploadSubmit() verifies the file is non-empty, ends in .csv, is under 20 MB, and packages a FormData object."
      },
      {
        title: "api.js prepares and sends the HTTP request",
        boundary: "HTTP Request",
        stepId: "csv-2",
        detail: "api.uploadCampaign(formData) calls request('/predict-csv', { method: 'POST', body: formData }) without manually setting Content-Type so the browser generates the multipart boundary."
      },
      {
        title: "FastAPI receives POST /predict-csv",
        boundary: "FastAPI Route",
        stepId: "csv-3",
        detail: "predict_csv() in main.py receives the UploadFile, top_n, and campaign_name parameters."
      },
      {
        title: "main.py reads and validates the CSV",
        boundary: "Internal Python",
        stepId: "csv-3",
        detail: "read_csv_upload() detects ',' or ';' separators, strips BOM/whitespace, and checks file size and non-empty rows."
      },
      {
        title: "Model input is prepared",
        boundary: "Internal Python",
        stepId: "csv-3",
        detail: "prepare_model_input() extracts only the 14 required FEATURES columns and validates numeric ranges (such as age >= 18), excluding leaky columns like duration."
      },
      {
        title: "Calibrated Random Forest generates probabilities",
        boundary: "Internal ML Call",
        stepId: "csv-4",
        detail: "Python invokes model.predict_proba(X)[:, 1] in-process inside main.py (no HTTP call is made to the ML model)."
      },
      {
        title: "Customers are ranked and assigned P1–P4 priority groups",
        boundary: "Internal Python",
        stepId: "csv-4",
        detail: "Rows are sorted by descending probability, ranked 1..N, and grouped into P1–P4 bands using assign_priority_band()."
      },
      {
        title: "Campaign and customer information is saved through database.py",
        boundary: "MySQL Transaction",
        stepId: "csv-5",
        detail: "save_campaign() inserts the campaign header into campaigns and bulk-inserts all scored rows into customers inside one engine.begin() transaction."
      },
      {
        title: "Backend returns JSON response and frontend updates UI",
        boundary: "HTTP Response",
        stepId: "csv-6",
        detail: "FastAPI returns HTTP 200 JSON (campaign_id, metrics, warnings); showUploadResult() and loadCampaigns() refresh the browser workspace."
      }
    ],
    takeaways: [
      "Client + Server Dual Validation: campaigns.js catches obvious file mistakes early, while main.py enforces strict 14-column schema and numeric bounds before ML or DB code runs.",
      "In-Process ML Execution: The Random Forest model is loaded into FastAPI memory; predict_csv() calls model.predict_proba(X) directly as a Python function call, not over HTTP.",
      "Atomic Persistence: database.save_campaign() uses engine.begin() so either both the campaigns row and all customers rows commit together, or both roll back on error.",
      "Leakage Prevention: Columns like duration and y are explicitly ignored by prepare_model_input() so future call-duration data never leaks into predictions."
    ],
    questions: [
      {
        q: "Why does api.uploadCampaign() pass FormData without setting a Content-Type header?",
        a: "When sending multipart/form-data with fetch(), the browser must automatically generate the Content-Type header with a unique multipart boundary string. Setting it manually omits the boundary and causes FastAPI's UploadFile parser to fail."
      },
      {
        q: "Does the ML model run as a separate microservice or inside FastAPI?",
        a: "It runs in-process inside FastAPI. main.py loads the serialized scikit-learn pipeline at startup and calls model.predict_proba(X) directly on the validated DataFrame."
      },
      {
        q: "What happens if a CSV has missing columns or invalid age values?",
        a: "prepare_model_input() raises a validation error mapped to HTTP 422 before ML scoring or database writes occur, and api.js formats the FastAPI error detail for the user."
      },
      {
        q: "Why are both campaigns and customers written inside one engine.begin() block?",
        a: "To guarantee atomicity. If inserting the 2,000th customer row fails, SQLAlchemy rolls back the campaigns header row too so no half-saved orphan campaign exists in MySQL."
      },
      {
        q: "Why is the 'duration' column ignored during CSV prediction?",
        a: "Call duration is only known after a phone call finishes. Using it to predict who to call beforehand would be target leakage, inflating accuracy artificially."
      }
    ]
  },

  "plan": {
    subtitle: "planner.js Calculation -> PUT /campaigns/{id}/plan -> campaign_plans & campaign_shortlist",
    overview:
      "Calculates how many top-ranked customers must be contacted to hit a subscription goal within team capacity, and persists the resulting plan and shortlist in MySQL.",
    walkthrough: [
      {
        title: "User enters campaign planning parameters",
        boundary: "Browser UI",
        stepId: "plan-1",
        detail: "The manager enters target_subscriptions and max_contacts (team calling capacity) on the Plan view."
      },
      {
        title: "planner.js calculates the contact plan",
        boundary: "Frontend JS",
        stepId: "plan-1",
        detail: "computeContactPlan() walks the rank-ordered customers, accumulating subscription_probability until cumulative >= target_subscriptions."
      },
      {
        title: "The shortlist is generated",
        boundary: "Frontend JS",
        stepId: "plan-2",
        detail: "calculatePlan() slices the top requiredContacts customer record_ids and checks whether requiredContacts <= capacity."
      },
      {
        title: "The frontend calls the relevant API",
        boundary: "HTTP Request",
        stepId: "plan-3",
        detail: "api.savePlan(campaignId, payload) sends HTTP PUT /campaigns/{id}/plan with shortlist_source: 'plan' and selected_record_ids."
      },
      {
        title: "FastAPI validates and processes the plan",
        boundary: "FastAPI Route",
        stepId: "plan-4",
        detail: "save_campaign_plan() in main.py verifies the campaign exists, validates numeric bounds, and passes record_ids to database.py."
      },
      {
        title: "Database updates campaign_plans and campaign_shortlist",
        boundary: "MySQL Transaction",
        stepId: "plan-5",
        detail: "database.save_campaign_plan() clears stale customer_assignments, replaces rows in campaign_plans and campaign_shortlist, and commits atomically."
      },
      {
        title: "Workspace state can be restored on reload",
        boundary: "HTTP Response",
        stepId: "plan-6",
        detail: "The updated workspace JSON is returned and hydrated by state.js (applyWorkspaceData / loadCampaignWorkspace) across refreshes."
      }
    ],
    takeaways: [
      "No ML Re-Inference Needed: Planning uses the probabilities already scored and stored in customers; it never re-runs the Random Forest model.",
      "HTTP PUT Semantics: Saving a plan replaces the campaign's active plan and shortlist idempotently via PUT /campaigns/{id}/plan.",
      "Stale Assignment Cleanup: Whenever a plan changes the shortlist, database.save_campaign_plan() clears customer_assignments so employees are never left with outdated worklists.",
      "Server-Side Ownership Check: database.py verifies every submitted record_id actually belongs to campaign_id before inserting into campaign_shortlist."
    ],
    questions: [
      {
        q: "Why does computeContactPlan() accumulate probabilities instead of counting P1 customers?",
        a: "Each customer's subscription_probability is an expected value (e.g., 0.72). Summing them in rank order estimates expected total subscriptions across any cutoff size."
      },
      {
        q: "Why does saving a new plan delete rows from customer_assignments?",
        a: "If the shortlist changed, old employee assignments would point to outdated customers. Clearing customer_assignments forces a fresh, consistent allocation."
      },
      {
        q: "Why is PUT used instead of POST for /campaigns/{id}/plan?",
        a: "Each campaign has one active plan configuration; PUT cleanly expresses replacing that campaign's plan and shortlist state."
      },
      {
        q: "How does the Plan page survive a full browser refresh?",
        a: "On load, app.js calls loadCampaignWorkspace(), which fetches GET /campaigns/{id}/workspace from FastAPI and restores state.campaignPlan and state.plannedCustomers."
      },
      {
        q: "What happens if an invalid record_id is sent in selected_record_ids?",
        a: "database.save_campaign_plan() checks existing_rows in customers for that campaign_id, raises a ValueError (mapped to HTTP 400/422), and rolls back the transaction."
      }
    ]
  },

  "manual-select": {
    subtitle: "customers.js Map -> PUT /campaigns/{id}/plan (manual) -> campaign_shortlist",
    overview:
      "Lets managers hand-pick specific customers across paginated pages and persist a non-contiguous manual shortlist in MySQL.",
    walkthrough: [
      {
        title: "User selects customers manually",
        boundary: "Browser UI",
        stepId: "cust-1",
        detail: "The manager toggles individual customer checkboxes or uses the bulk selector on the Customers view."
      },
      {
        title: "customers.js handles selection across pages",
        boundary: "Frontend JS",
        stepId: "cust-1",
        detail: "selectedCustomers (a JS Map keyed by record_id) preserves selections even when paginating via GET /campaigns/{id}/customers."
      },
      {
        title: "Selected customer IDs are collected and sorted",
        boundary: "Frontend JS",
        stepId: "cust-2",
        detail: "Clicking Apply shortlist sorts the Map entries by rank and extracts selected_record_ids."
      },
      {
        title: "The API saves the updated shortlist",
        boundary: "HTTP Request",
        stepId: "cust-3",
        detail: "api.savePlan(campaignId, { shortlist_source: 'manual', selected_record_ids }) sends PUT /campaigns/{id}/plan."
      },
      {
        title: "FastAPI validates the campaign and customer records",
        boundary: "FastAPI Route",
        stepId: "cust-4",
        detail: "save_campaign_plan() validates the campaign and forwards the manual record_id list to database.py."
      },
      {
        title: "MySQL persists the updated shortlist",
        boundary: "MySQL Transaction",
        stepId: "cust-5",
        detail: "database.save_campaign_plan() stores shortlist_source='manual' in campaign_plans and writes each picked record_id into campaign_shortlist."
      }
    ],
    takeaways: [
      "Unified Shortlist Endpoint: Both automatic planning and manual selection persist through PUT /campaigns/{id}/plan, distinguished by shortlist_source ('plan' vs 'manual').",
      "Pagination-Safe State: Storing selections in a Map in state.js prevents losing checked customers when switching pages.",
      "Non-Contiguous Shortlists: campaign_shortlist stores explicit (campaign_id, record_id, shortlist_order) rows rather than just a top-N integer, enabling arbitrary manual picks."
    ],
    questions: [
      {
        q: "Why does CampaignIntel store campaign_shortlist as a join table instead of just saving a number like top_n = 50?",
        a: "Manual selection allows picking non-contiguous customers (e.g., ranks 1, 4, 19). A join table stores exact record_id membership and ordering."
      },
      {
        q: "How does the UI remember checked boxes when the user moves from page 1 to page 2?",
        a: "state.selectedCustomers is a JavaScript Map keyed by record_id that persists across paginated GET /customers fetches."
      },
      {
        q: "What happens to existing employee assignments when a manual shortlist is applied?",
        a: "Just like automatic planning, database.save_campaign_plan() clears stale rows in customer_assignments inside the same transaction."
      },
      {
        q: "How does the backend distinguish a manual shortlist from a calculated plan?",
        a: "Via the shortlist_source field ('manual' vs 'plan') validated in save_campaign_plan() and stored in campaign_plans."
      },
      {
        q: "Does manual selection run any ML code?",
        a: "No. It operates purely on already-scored customers stored in MySQL."
      }
    ]
  },

  "employees": {
    subtitle: "distribution.js Roster -> /campaigns/{id}/employees -> campaign_employees & Cleanup",
    overview:
      "Manages the campaign's calling-agent roster (add, rename, remove) in MySQL while keeping employee names unique and cleaning up deleted employees' assignments safely.",
    walkthrough: [
      {
        title: "User adds, renames, or removes an employee",
        boundary: "Browser UI",
        stepId: "emp-1",
        detail: "The manager uses the Employee Roster controls on the Distribution page."
      },
      {
        title: "distribution.js handles the operation",
        boundary: "Frontend JS",
        stepId: "emp-1",
        detail: "Roster handlers trim whitespace and run validateEmployeeNames() to catch empty or duplicate names before sending network requests."
      },
      {
        title: "The relevant API endpoint is called",
        boundary: "HTTP Request",
        stepId: "emp-2",
        detail: "api.js sends POST /employees (add), PUT /employees/{employeeId} (rename), or DELETE /employees/{employeeId} (remove)."
      },
      {
        title: "FastAPI validates the operation",
        boundary: "FastAPI Route",
        stepId: "emp-3",
        detail: "create_campaign_employee(), update_campaign_employee(), and remove_campaign_employee() in main.py validate names and map duplicate-name errors to HTTP 409 Conflict."
      },
      {
        title: "database.py updates campaign_employees",
        boundary: "MySQL Transaction",
        stepId: "emp-4",
        detail: "Inserts, updates, or deletes the employee row in campaign_employees and returns the refreshed workspace."
      },
      {
        title: "Associated assignments cleanup on removal",
        boundary: "MySQL Transaction",
        stepId: "emp-4",
        detail: "When removing an employee, delete_campaign_employee() deletes that employee's rows from customer_assignments and campaign_employees in one transaction without touching campaign_shortlist."
      }
    ],
    takeaways: [
      "RESTful CRUD Mapping: Add -> POST, Rename -> PUT, Remove -> DELETE under /campaigns/{id}/employees.",
      "409 Conflict for Duplicates: Duplicate employee names are rejected both on the client and at the FastAPI/DB layer with HTTP 409.",
      "Safe Removal Semantics: Deleting an employee removes only their customer_assignments and their campaign_employees row; the campaign's shortlist remains intact for re-allocation."
    ],
    questions: [
      {
        q: "What happens to customer_assignments and campaign_shortlist when an employee is deleted?",
        a: "In database.delete_campaign_employee(), that employee's rows in customer_assignments and campaign_employees are deleted in one transaction, while campaign_shortlist is left completely untouched."
      },
      {
        q: "Why does FastAPI return HTTP 409 instead of 500 if a duplicate employee name is submitted?",
        a: "409 Conflict accurately communicates a uniqueness constraint conflict so the frontend can show a clear message rather than a generic server failure."
      },
      {
        q: "Why validate employee names in both distribution.js and main.py?",
        a: "Frontend validation gives instant feedback without a round-trip, while backend validation protects database integrity against direct API calls."
      },
      {
        q: "Are employees shared globally across all campaigns?",
        a: "No. campaign_employees has a campaign_id foreign key, so each campaign maintains its own roster."
      },
      {
        q: "Does adding or removing an employee run any ML scoring?",
        a: "No. Employee management only touches campaign_employees and customer_assignments."
      }
    ]
  },

  "allocate": {
    subtitle: "distribution.js -> POST /distribution/allocate -> Round-Robin -> customer_assignments",
    overview:
      "Distributes the campaign's shortlisted customers across saved employees using balanced round-robin assignment, persists assignments in MySQL, and enables client-side CSV worklist export.",
    walkthrough: [
      {
        title: "User requests employee allocation",
        boundary: "Browser UI",
        stepId: "alloc-1",
        detail: "The manager clicks Allocate customers on the Distribution page."
      },
      {
        title: "distribution.js handles the operation",
        boundary: "Frontend JS",
        stepId: "alloc-1",
        detail: "allocateEmployees() verifies there is an active campaign, saved shortlist, and at least one employee."
      },
      {
        title: "api.allocateDistribution() sends the allocation request",
        boundary: "HTTP Request",
        stepId: "alloc-2",
        detail: "Calls POST /campaigns/{id}/distribution/allocate."
      },
      {
        title: "FastAPI receives the request",
        boundary: "FastAPI Route",
        stepId: "alloc-3",
        detail: "allocate_campaign_distribution() in main.py handles the request and calls database.allocate_campaign_assignments(campaign_id)."
      },
      {
        title: "Backend validates shortlist and employees",
        boundary: "Internal Python",
        stepId: "alloc-4",
        detail: "database.py fetches ordered employees from campaign_employees and ordered shortlist rows from campaign_shortlist, raising an error if either is empty."
      },
      {
        title: "Round-robin allocation assigns customers",
        boundary: "Internal Python",
        stepId: "alloc-4",
        detail: "Each shortlisted customer at index i is assigned to employees[i % len(employees)], balancing P1–P4 priorities evenly across the team."
      },
      {
        title: "customer_assignments persists the results",
        boundary: "MySQL Transaction",
        stepId: "alloc-4",
        detail: "Existing assignments for the campaign are replaced and new (campaign_id, employee_id, record_id) rows are inserted atomically."
      },
      {
        title: "Frontend displays employee worklists & CSV export",
        boundary: "HTTP Response",
        stepId: "alloc-5",
        detail: "distribution.js renders per-employee cards and generates downloadable CSV worklists locally in the browser using buildCsvString()."
      }
    ],
    takeaways: [
      "Fairness via Round-Robin: Because the shortlist is already rank-ordered by probability, modulo assignment (i % N) gives every employee a balanced mix of P1–P4 leads.",
      "Single-Source Persistence: Assignments live in MySQL's customer_assignments table so Review and Distribution always show the exact same numbers.",
      "Client-Side CSV Export: Exporting individual or combined employee CSVs happens directly in distribution.js from the loaded workspace data without extra server calls."
    ],
    questions: [
      {
        q: "Why does CampaignIntel use round-robin (i % N) instead of giving the top 50% to Employee 1 and bottom 50% to Employee 2?",
        a: "Since the shortlist is sorted from highest to lowest probability, chunking top/bottom halves would give Employee 1 all the P1 leads and Employee 2 only lower-band leads. Round-robin balances expected conversions across all employees."
      },
      {
        q: "Where are employee worklist CSV files generated?",
        a: "In the browser inside distribution.js (buildCsvString() and downloadEmployeeCsv()), using the assignments already returned by the workspace."
      },
      {
        q: "What happens if you click Allocate before saving any employees or shortlist?",
        a: "allocate_campaign_assignments() checks for non-empty employees and shortlist rows and returns a clear validation error without modifying customer_assignments."
      },
      {
        q: "Why replace all customer_assignments for the campaign during allocation?",
        a: "Replacing within one transaction ensures no duplicate or stale customer-to-employee mappings remain from a previous allocation."
      },
      {
        q: "Does allocation call the ML model?",
        a: "No. It uses the ranked shortlist already saved in campaign_shortlist joined with customers."
      }
    ]
  },

  "review": {
    subtitle: "review.js -> GET /workspace, /customers, /model-info -> 5-Table Read -> Chart.js",
    overview:
      "Loads the persisted campaign workspace, ranked customer probabilities, and offline model evaluation metrics to render interactive cumulative curves, P1–P4 distributions, and employee workload charts.",
    walkthrough: [
      {
        title: "User opens the Review page",
        boundary: "Browser UI",
        stepId: "rev-1",
        detail: "Navigating to Review or clicking Refresh triggers loadReview() in review.js."
      },
      {
        title: "review.js loads campaign information",
        boundary: "Frontend JS",
        stepId: "rev-1",
        detail: "Coordinates workspace hydration, full customer list loading, and optional offline model-info fetching."
      },
      {
        title: "Relevant API requests retrieve workspace, customer, and model info",
        boundary: "HTTP Request",
        stepId: "rev-2",
        detail: "api.js issues GET /campaigns/{id}/workspace, paginated GET /campaigns/{id}/customers, and GET /model-info."
      },
      {
        title: "FastAPI reads 5 MySQL tables & offline metadata",
        boundary: "MySQL Transaction",
        stepId: "rev-3",
        detail: "_read_workspace_with_connection() joins campaign_plans, campaign_shortlist, campaign_employees, customer_assignments, and customers; /model-info returns static model_metadata.json."
      },
      {
        title: "Analytics are calculated and displayed",
        boundary: "Frontend JS",
        stepId: "rev-5",
        detail: "review.js summarizes shortlist counts, priority band totals, and employee workload totals."
      },
      {
        title: "reviewCharts.js renders visualizations (Persisted vs Derived)",
        boundary: "Browser Canvas",
        stepId: "rev-5",
        detail: "Persisted values (probabilities, shortlist membership, employee assignments) come directly from MySQL; cumulative expected-subscription curves and yield percentages are derived in JS for presentation."
      }
    ],
    takeaways: [
      "Read-Only Analytics: Review executes SELECT queries only; it never mutates database tables or runs live ML inference.",
      "Persisted vs Derived Distinction: Customer probabilities, shortlist membership, and employee assignments are persisted in MySQL. Cumulative curve points and expected conversion rates are derived client-side in reviewCharts.js.",
      "Offline Model Metrics Branch: GET /model-info reads static held-out test metrics from model_metadata.json on the FastAPI server without querying MySQL.",
      "Safe Chart Redraws: reviewCharts.js destroys previous Chart.js instances before creating new ones so switching campaigns never causes overlapping canvas artifacts."
    ],
    questions: [
      {
        q: "Which numbers on the Review page come directly from MySQL versus being calculated in the browser?",
        a: "Campaign metadata, customer probabilities, P1–P4 bands, shortlist membership, and employee assignments are persisted in MySQL. Cumulative expected subscriptions and yield rates along the curve are derived in reviewCharts.js."
      },
      {
        q: "Do the ROC-AUC / PR-AUC metrics in the Technical Model Audit come from the currently uploaded CSV?",
        a: "No. They come from GET /model-info, which serves precomputed offline evaluation metrics from model_metadata.json on a held-out test split, because uploaded CSVs don't have ground-truth call outcomes."
      },
      {
        q: "Why does Review call destroyChart() before rendering a new chart?",
        a: "Chart.js binds event listeners to a <canvas>. Without destroying the prior instance, hovering over the canvas after switching campaigns would flicker between old and new datasets."
      },
      {
        q: "What happens if /model-info fails while /workspace and /customers succeed?",
        a: "review.js handles /model-info gracefully so manager analytics and charts still render, and only the collapsed technical audit section notes that model metadata is unavailable."
      },
      {
        q: "Why does _read_workspace_with_connection() run 5 queries inside one connection?",
        a: "Reusing a single SQLAlchemy connection avoids repeated connection-pool checkout overhead while assembling plan, shortlist, employees, and assignments cleanly."
      }
    ]
  }
};
