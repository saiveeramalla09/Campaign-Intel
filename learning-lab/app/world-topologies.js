/**
 * world-topologies.js
 * Maps each verified CampaignIntel operation from ../flows.js into a genuine
 * 3D spatial topology with X/Y/Z node coordinates and interactive connection
 * metadata (HTTP endpoints & internal function calls).
 */

import { OPERATIONS } from "../flows.js";

const TOPOLOGIES = {
  "csv-ml": {
    cameraStart: [0, 5.5, 21],
    lookAt: [0, 3.8, 0],
    positions: {
      "csv-1": [-14, 3.2, 8],
      "csv-2": [-8, 4.4, 3],
      "csv-3": [-1, 5.6, -2],
      "csv-4": [7, 7.2, -8],
      "csv-5": [13, 3.0, -2],
      "csv-6": [-7, 2.2, 10]
    },
    connections: [
      {
        id: "csv-e1",
        from: "csv-1",
        to: "csv-2",
        kind: "call",
        label: "api.uploadCampaign(formData)",
        caller: "campaigns.js → handleUploadSubmit()",
        callee: "api.js → api.uploadCampaign()",
        requestData: "FormData(file, top_n, campaign_name)",
        responseData: "Promise<PredictionResponse>",
        summary: "Passes validated CSV FormData from the Campaigns form handler to the API client."
      },
      {
        id: "csv-e2",
        from: "csv-2",
        to: "csv-3",
        kind: "http",
        method: "POST",
        endpoint: "/predict-csv",
        label: "POST /predict-csv",
        caller: "api.js → request('/predict-csv')",
        callee: "main.py → predict_csv()",
        requestData: "multipart/form-data (CSV file <= 20 MB, top_n, campaign_name)",
        responseData: "HTTP 200 JSON or HTTP 400/413/422 validation error",
        summary: "Sends the uploaded CSV to FastAPI for separator detection, column checks, and 14-feature validation."
      },
      {
        id: "csv-e3",
        from: "csv-3",
        to: "csv-4",
        kind: "call",
        label: "model.predict_proba(X)",
        caller: "main.py → prepare_model_input()",
        callee: "ML Pipeline → predict_proba() & rank_customers()",
        requestData: "Validated 14-column DataFrame X",
        responseData: "Ranked customers with subscription_probability & P1–P4 bands",
        summary: "Feeds clean feature matrix X into the calibrated Random Forest model and assigns priority bands."
      },
      {
        id: "csv-e4",
        from: "csv-4",
        to: "csv-5",
        kind: "call",
        label: "database.save_campaign()",
        caller: "main.py → predict_csv()",
        callee: "database.py → save_campaign()",
        requestData: "Campaign metadata + ranked customer predictions",
        responseData: "Persisted campaign_id & row counts",
        summary: "Writes the new campaign header and all scored customer rows atomically in a single MySQL transaction."
      },
      {
        id: "csv-e5",
        from: "csv-5",
        to: "csv-6",
        kind: "response",
        method: "HTTP 200",
        endpoint: "/predict-csv (response)",
        label: "JSON predictions -> UI",
        caller: "main.py → predict_csv() return",
        callee: "campaigns.js → showUploadResult()",
        requestData: "Committed campaign_id, summary metrics, warnings",
        responseData: "Updated DOM summary + refreshed campaign switcher",
        summary: "Returns scored campaign summary to the browser so Dashboard and Campaigns refresh immediately."
      }
    ]
  },

  "plan": {
    cameraStart: [0, 5.2, 19],
    lookAt: [0, 3.6, 0],
    positions: {
      "plan-1": [-14, 3.0, 7],
      "plan-2": [-8, 4.2, 4],
      "plan-3": [-2, 5.0, 0],
      "plan-4": [5, 5.8, -5],
      "plan-5": [12, 2.8, -2],
      "plan-6": [-6, 2.0, 10]
    },
    connections: [
      {
        id: "plan-e1",
        from: "plan-1",
        to: "plan-2",
        kind: "call",
        label: "computeContactPlan()",
        caller: "planner.js → computeContactPlan()",
        callee: "planner.js → calculatePlan()",
        requestData: "Ranked customers, target_subscriptions, max_contacts",
        responseData: "{ requiredContacts, expectedAtRequired, feasible }",
        summary: "Sums top-ranked probabilities until target subscriptions are reached and checks team capacity."
      },
      {
        id: "plan-e2",
        from: "plan-2",
        to: "plan-3",
        kind: "call",
        label: "api.savePlan(id, payload)",
        caller: "planner.js → calculatePlan()",
        callee: "api.js → api.savePlan()",
        requestData: "campaignId + plan thresholds + shortlist_source='plan'",
        responseData: "Promise<WorkspaceResponse>",
        summary: "Hands the computed contact plan to the API client for persistence."
      },
      {
        id: "plan-e3",
        from: "plan-3",
        to: "plan-4",
        kind: "http",
        method: "PUT",
        endpoint: "/campaigns/{id}/plan",
        label: "PUT /campaigns/{id}/plan",
        caller: "api.js → api.savePlan()",
        callee: "main.py → save_campaign_plan()",
        requestData: "JSON { target_subscriptions, max_contacts, required_contacts, shortlist_source }",
        responseData: "Updated workspace JSON",
        summary: "Validates plan bounds and campaign ownership in FastAPI."
      },
      {
        id: "plan-e4",
        from: "plan-4",
        to: "plan-5",
        kind: "call",
        label: "database.save_campaign_plan()",
        caller: "main.py → save_campaign_plan()",
        callee: "database.py → save_campaign_plan()",
        requestData: "Validated plan metrics & shortlist slice",
        responseData: "Persisted plan, shortlist rows, cleared stale assignments",
        summary: "Updates campaign_plans, replaces campaign_shortlist, and clears outdated employee assignments."
      },
      {
        id: "plan-e5",
        from: "plan-5",
        to: "plan-6",
        kind: "response",
        method: "HTTP 200",
        endpoint: "/campaigns/{id}/plan (response)",
        label: "Workspace -> state.js",
        caller: "main.py → save_campaign_plan() return",
        callee: "state.js → applyWorkspaceData()",
        requestData: "Persisted plan, shortlist_customers, employees, assignments",
        responseData: "Synchronized frontend state across Plan, Distribution & Review",
        summary: "Hydrates frontend state so the saved plan and shortlist persist across reloads."
      }
    ]
  },

  "manual-select": {
    cameraStart: [0, 5.2, 18],
    lookAt: [0, 3.6, 0],
    positions: {
      "cust-1": [-13, 3.0, 7],
      "cust-2": [-7, 4.4, 4],
      "cust-3": [-1, 5.2, -1],
      "cust-4": [6, 5.8, -6],
      "cust-5": [12, 2.8, -2]
    },
    connections: [
      {
        id: "cust-e1",
        from: "cust-1",
        to: "cust-2",
        kind: "call",
        label: "selectedCustomers Map",
        caller: "customers.js → handleBulkSelect()",
        callee: "customers.js → #apply-customer-shortlist",
        requestData: "Map<record_id, customer> across pages",
        responseData: "Rank-sorted selected_record_ids array",
        summary: "Collects manually checked customers across paginated pages and sorts them by rank."
      },
      {
        id: "cust-e2",
        from: "cust-2",
        to: "cust-3",
        kind: "call",
        label: "api.savePlan(manual)",
        caller: "customers.js → applyShortlist",
        callee: "api.js → api.savePlan()",
        requestData: "selected_record_ids + shortlist_source='manual'",
        responseData: "Promise<WorkspaceResponse>",
        summary: "Sends the non-contiguous manual shortlist to the API client."
      },
      {
        id: "cust-e3",
        from: "cust-3",
        to: "cust-4",
        kind: "http",
        method: "PUT",
        endpoint: "/campaigns/{id}/plan",
        label: "PUT /plan (manual)",
        caller: "api.js → api.savePlan()",
        callee: "main.py → save_campaign_plan()",
        requestData: "JSON { shortlist_source: 'manual', selected_record_ids: [...] }",
        responseData: "Updated workspace JSON",
        summary: "FastAPI validates that every selected record_id belongs to the active campaign."
      },
      {
        id: "cust-e4",
        from: "cust-4",
        to: "cust-5",
        kind: "call",
        label: "replace campaign_shortlist",
        caller: "main.py → save_campaign_plan()",
        callee: "database.py → save_campaign_plan()",
        requestData: "Validated manual record_ids",
        responseData: "Updated campaign_shortlist rows in MySQL",
        summary: "Replaces the campaign shortlist with the exact manually picked customer IDs."
      }
    ]
  },

  "employees": {
    cameraStart: [0, 5.0, 17],
    lookAt: [0, 3.8, 0],
    positions: {
      "emp-1": [-12, 3.2, 6],
      "emp-2": [-4, 4.6, 2],
      "emp-3": [4, 5.4, -3],
      "emp-4": [12, 2.8, -6]
    },
    connections: [
      {
        id: "emp-e1",
        from: "emp-1",
        to: "emp-2",
        kind: "call",
        label: "add / rename / delete",
        caller: "distribution.js → employee handlers",
        callee: "api.js → addEmployee() / renameEmployee() / deleteEmployee()",
        requestData: "campaignId, employeeId, trimmed employee name",
        responseData: "Promise<WorkspaceResponse>",
        summary: "Validates non-empty unique employee names locally before calling the API client."
      },
      {
        id: "emp-e2",
        from: "emp-2",
        to: "emp-3",
        kind: "http",
        method: "POST / PUT / DELETE",
        endpoint: "/campaigns/{id}/employees",
        label: "CRUD /employees",
        caller: "api.js → employee helpers",
        callee: "main.py → employee endpoints",
        requestData: "JSON { name } or employee_id path param",
        responseData: "Updated workspace JSON or HTTP 409 on duplicate name",
        summary: "Dispatches employee roster mutations to FastAPI and enforces unique name constraints."
      },
      {
        id: "emp-e3",
        from: "emp-3",
        to: "emp-4",
        kind: "call",
        label: "campaign_employees SQL",
        caller: "main.py → employee routes",
        callee: "database.py → add/update/delete_campaign_employee()",
        requestData: "campaign_id, employee_id, name",
        responseData: "Updated roster & cleaned customer_assignments",
        summary: "Inserts, renames, or deletes the employee row in MySQL and clears stale assignments."
      }
    ]
  },

  "allocate": {
    cameraStart: [0, 5.2, 18],
    lookAt: [0, 3.6, 0],
    positions: {
      "alloc-1": [-13, 3.2, 7],
      "alloc-2": [-6, 4.4, 2],
      "alloc-3": [2, 5.6, -3],
      "alloc-4": [11, 2.8, -5],
      "alloc-5": [-5, 2.0, 10]
    },
    connections: [
      {
        id: "alloc-e1",
        from: "alloc-1",
        to: "alloc-2",
        kind: "call",
        label: "api.allocateDistribution()",
        caller: "distribution.js → allocateEmployees()",
        callee: "api.js → api.allocateDistribution()",
        requestData: "campaignId",
        responseData: "Promise<WorkspaceResponse>",
        summary: "Requests balanced round-robin assignment of the saved shortlist across saved employees."
      },
      {
        id: "alloc-e2",
        from: "alloc-2",
        to: "alloc-3",
        kind: "http",
        method: "POST",
        endpoint: "/campaigns/{id}/distribution/allocate",
        label: "POST /distribution/allocate",
        caller: "api.js → api.allocateDistribution()",
        callee: "main.py → allocate_campaign_distribution()",
        requestData: "campaign_id",
        responseData: "Workspace JSON with grouped employee assignments",
        summary: "Invokes FastAPI allocation handler for the active campaign."
      },
      {
        id: "alloc-e3",
        from: "alloc-3",
        to: "alloc-4",
        kind: "call",
        label: "round-robin SQL write",
        caller: "main.py → allocate_campaign_distribution()",
        callee: "database.py → allocate_campaign_assignments()",
        requestData: "Ordered shortlist_customers + ordered campaign_employees",
        responseData: "Persisted customer_assignments rows",
        summary: "Distributes customers modulo employee count (index % N) so each employee gets balanced P1–P4 bands."
      },
      {
        id: "alloc-e4",
        from: "alloc-4",
        to: "alloc-5",
        kind: "response",
        method: "HTTP 200",
        endpoint: "/distribution/allocate (response)",
        label: "Assignments -> CSV export",
        caller: "main.py → allocate_campaign_distribution() return",
        callee: "distribution.js → renderEmployeeAssignments()",
        requestData: "Grouped employee workloads + customer lists",
        responseData: "Updated Distribution cards + client-side CSV worklist download",
        summary: "Returns per-employee assignments to the browser for workload rendering and CSV export."
      }
    ]
  },

  "review": {
    cameraStart: [0, 5.2, 18],
    lookAt: [0, 3.6, 0],
    positions: {
      "rev-1": [-13, 3.2, 7],
      "rev-2": [-6, 4.4, 2],
      "rev-3": [2, 5.6, -3],
      "rev-4": [11, 2.8, -5],
      "rev-5": [-4, 2.0, 10]
    },
    connections: [
      {
        id: "rev-e1",
        from: "rev-1",
        to: "rev-2",
        kind: "call",
        label: "loadReview() parallel fetch",
        caller: "review.js → loadReview()",
        callee: "api.js → workspace(), customers(), modelInfo()",
        requestData: "campaignId",
        responseData: "Workspace, customer pages, and model metadata",
        summary: "Requests saved workspace state, ranked customers, and offline model evaluation metrics."
      },
      {
        id: "rev-e2",
        from: "rev-2",
        to: "rev-3",
        kind: "http",
        method: "GET",
        endpoint: "/workspace, /customers, /model-info",
        label: "GET /workspace & /model-info",
        caller: "api.js → request()",
        callee: "main.py → campaign_workspace(), model_info()",
        requestData: "campaign_id + pagination params",
        responseData: "Saved plan/assignments + static held-out test metrics",
        summary: "Fetches persisted campaign state and static model_metadata.json metrics without running ML inference."
      },
      {
        id: "rev-e3",
        from: "rev-3",
        to: "rev-4",
        kind: "call",
        label: "_read_workspace_with_connection()",
        caller: "main.py → campaign_workspace()",
        callee: "database.py → _read_workspace_with_connection()",
        requestData: "campaign_id",
        responseData: "Joined rows from 5 child tables",
        summary: "Reads campaign_plans, campaign_shortlist, campaign_employees, and customer_assignments from MySQL."
      },
      {
        id: "rev-e4",
        from: "rev-4",
        to: "rev-5",
        kind: "response",
        method: "HTTP 200",
        endpoint: "/workspace + /customers (response)",
        label: "Metrics -> Chart.js",
        caller: "database.py + main.py",
        callee: "reviewCharts.js → createCumulativeChart()",
        requestData: "Ranked probabilities, shortlistSize, employee workloads",
        responseData: "Interactive Cumulative Curve, P1–P4 Distribution & Workload charts",
        summary: "Delivers persisted campaign data to Chart.js for interactive manager analytics."
      },
      {
        id: "rev-e5",
        from: "rev-3",
        to: "rev-5",
        kind: "http",
        method: "GET",
        endpoint: "/model-info",
        label: "Offline Test Metrics Branch",
        caller: "main.py → model_info()",
        callee: "review.js → renderTechnicalAudit()",
        requestData: "Static model_metadata.json",
        responseData: "Held-out ROC-AUC & PR-AUC metrics",
        summary: "Branches directly from FastAPI to the collapsible technical audit panel without hitting MySQL."
      }
    ]
  }
};

export function getWorldTopology(opId) {
  const op = OPERATIONS.find((item) => item.id === opId) || OPERATIONS[0];
  const topo = TOPOLOGIES[op.id] || TOPOLOGIES["csv-ml"];

  const nodes = op.steps.map((step, index) => ({
    ...step,
    index,
    position: topo.positions[step.id] || [index * 5 - 10, 3.2, 0]
  }));

  return {
    operation: op,
    cameraStart: topo.cameraStart,
    lookAt: topo.lookAt,
    nodes,
    connections: topo.connections
  };
}

export { OPERATIONS };
