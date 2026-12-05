/**
 * distribution.js - Employee roster management, round-robin assignment, and CSV exports (Distribution view).
 */
import { api } from "./api.js?v=22";
import { state, getActiveCampaign, applyWorkspaceData } from "./state.js?v=22";
import {
  byId,
  showToast,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js?v=22";

const BANDS = ["P1", "P2", "P3", "P4"];
const CSV_HEADERS = [
  "employee",
  "rank",
  "customer_id",
  "record_id",
  "subscription_probability",
  "priority_band"
];

let selectedEmployeeIndex = 0;
let worklistLimit = "5";
let onNavigateCallback = () => {};

function csvCell(value) {
  const text = value == null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export function validateEmployeeNames(names) {
  if (!Array.isArray(names) || names.length === 0) {
    return { valid: false, error: "Add at least one employee.", normalized: [] };
  }

  const normalized = [];
  const seen = new Set();

  for (let i = 0; i < names.length; i += 1) {
    const trimmed = String(names[i] ?? "").trim();
    if (!trimmed) {
      return {
        valid: false,
        error: `Employee #${i + 1} cannot have an empty name.`,
        normalized: []
      };
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      return {
        valid: false,
        error: `Duplicate employee name "${trimmed}". Every employee must have a unique name.`,
        normalized: []
      };
    }
    seen.add(key);
    normalized.push(trimmed);
  }

  return { valid: true, error: "", normalized };
}

export function allocateRoundRobin(shortlist, names) {
  const validation = validateEmployeeNames(names);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const employees = validation.normalized.map((name) => ({
    name,
    customers: [],
    counts: { P1: 0, P2: 0, P3: 0, P4: 0 },
    expectedSubscriptions: 0
  }));

  shortlist.forEach((customer, index) => {
    const target = employees[index % employees.length];
    target.customers.push(customer);
    if (BANDS.includes(customer.priority_band)) {
      target.counts[customer.priority_band] += 1;
    }
    target.expectedSubscriptions += probabilityOf(customer);
  });

  return employees;
}

export function buildCsvRowsForEmployee(employee) {
  return employee.customers.map((customer) => [
    employee.name,
    customer.rank,
    customer.customer_id || "",
    customer.record_id || "",
    probabilityOf(customer),
    customer.priority_band || ""
  ]);
}

export function buildCsvString(rows) {
  return [CSV_HEADERS, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");
}

function triggerCsvDownload(filename, csvString) {
  const blob = new Blob(["\uFEFF", csvString], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function downloadEmployeeCsv(employee) {
  const safeName = employee.name.trim().replace(/[^a-z0-9-_]+/gi, "_") || "employee";
  const csv = buildCsvString(buildCsvRowsForEmployee(employee));
  triggerCsvDownload(`${safeName}_customers.csv`, csv);
  showToast(`CSV exported for ${employee.name} (${formatNumber(employee.customers.length)} customers).`);
}

function downloadAllAllocationsCsv() {
  if (!state.employeeAssignments.length) {
    showToast("Allocate customers to employees before exporting.");
    return;
  }
  const allRows = state.employeeAssignments.flatMap((employee) => buildCsvRowsForEmployee(employee));
  const csv = buildCsvString(allRows);
  const campaign = getActiveCampaign();
  const baseName = campaignDisplayName(campaign).replace(/[^a-z0-9-_]+/gi, "_").toLowerCase();
  triggerCsvDownload(`${baseName}_all_employee_allocations.csv`, csv);
  showToast(`Complete allocation CSV exported (${formatNumber(allRows.length)} customers).`);
}

function nextDefaultEmployeeName(existingNames) {
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  let num = existingNames.length + 1;
  while (used.has(`employee ${num}`)) {
    num += 1;
  }
  return `Employee ${num}`;
}

function setValidationMessage(message) {
  const el = byId("employee-validation");
  if (!el) return;
  el.textContent = message || "";
  el.hidden = !message;
}

function renderEmployeeRoster() {
  const list = byId("employee-list");
  const countInput = byId("employee-count");
  const employees = Array.isArray(state.employees) ? state.employees : [];
  if (countInput) countInput.value = String(employees.length);

  if (!employees.length) {
    const emptyPrompt = document.createElement("p");
    emptyPrompt.className = "review-compact-muted";
    emptyPrompt.id = "employee-roster-empty";
    emptyPrompt.textContent = "No employees added yet. Enter an employee name above and click Add.";
    list.replaceChildren(emptyPrompt);
    return;
  }

  const items = employees.map((employee, index) => {
    const row = document.createElement("div");
    row.className = "employee-roster-row";
    row.setAttribute("role", "listitem");

    const indexTag = document.createElement("span");
    indexTag.className = "employee-roster-index";
    indexTag.textContent = String(index + 1);

    const input = document.createElement("input");
    input.type = "text";
    input.className = "field-control employee-name-input";
    input.value = employee.name;
    input.placeholder = `Employee ${index + 1}`;
    input.setAttribute("aria-label", `Employee ${index + 1} name`);
    input.addEventListener("change", () => {
      handleRenameEmployee(employee, input);
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "quiet-button employee-remove-btn";
    removeBtn.textContent = "Remove";
    removeBtn.setAttribute("aria-label", `Remove ${employee.name || `Employee ${index + 1}`}`);
    removeBtn.addEventListener("click", () => {
      handleRemoveEmployee(employee);
    });

    row.append(indexTag, input, removeBtn);
    return row;
  });

  list.replaceChildren(...items);
}

async function handleRenameEmployee(employee, input) {
  const campaign = getActiveCampaign();
  if (!campaign) return;

  const trimmed = input.value.trim();
  if (trimmed === employee.name) return;

  const otherNames = state.employees
    .filter((item) => item.id !== employee.id)
    .map((item) => item.name);
  const check = validateEmployeeNames([...otherNames, trimmed]);
  if (!check.valid) {
    setValidationMessage(check.error);
    input.value = employee.name;
    return;
  }

  setValidationMessage("");
  input.disabled = true;
  try {
    const workspace = await api.renameEmployee(campaign.id, employee.id, trimmed);
    applyWorkspaceData(campaign.id, workspace);
    renderEmployeeRoster();
    if (state.employeeAssignments.length) {
      renderDistributionOverview();
      renderEmployeeAssignments();
      renderSelectedWorklist();
    }
    showToast(`Renamed employee to ${trimmed}.`);
  } catch (error) {
    setValidationMessage(error.message);
    input.value = employee.name;
  } finally {
    input.disabled = false;
  }
}

async function handleRemoveEmployee(employee) {
  const campaign = getActiveCampaign();
  if (!campaign) return;

  setValidationMessage("");
  try {
    const result = await api.deleteEmployee(campaign.id, employee.id);
    applyWorkspaceData(campaign.id, result.workspace);
    renderEmployeeRoster();
    refreshDistributionView();
    if (state.plannedCustomers.length && state.employees.length && state.employeeAssignments.length) {
      showToast(`Removed ${employee.name}. Click Allocate to redistribute unassigned customers.`);
    } else {
      showToast(`Removed ${employee.name}.`);
    }
  } catch (error) {
    setValidationMessage(error.message);
    showToast(`Could not remove employee: ${error.message}`);
  }
}

async function handleEmployeeCountChange() {
  const campaign = getActiveCampaign();
  const countInput = byId("employee-count");
  if (!campaign) {
    setValidationMessage("Select a campaign before editing employees.");
    return;
  }

  const raw = Number(countInput.value);
  if (!Number.isInteger(raw) || raw < 0 || raw > 100) {
    setValidationMessage("Enter an employee count between 0 and 100.");
    return;
  }

  setValidationMessage("");
  countInput.disabled = true;
  try {
    if (raw > state.employees.length) {
      while (state.employees.length < raw) {
        const candidate = nextDefaultEmployeeName(state.employees.map((e) => e.name));
        const created = await api.addEmployee(campaign.id, candidate);
        state.employees = [...state.employees, created];
      }
      renderEmployeeRoster();
    } else if (raw < state.employees.length) {
      let latestWorkspace = null;
      while (state.employees.length > raw) {
        const last = state.employees[state.employees.length - 1];
        const result = await api.deleteEmployee(campaign.id, last.id);
        latestWorkspace = result.workspace;
        state.employees = Array.isArray(latestWorkspace?.employees) ? latestWorkspace.employees : [];
      }
      if (latestWorkspace) {
        applyWorkspaceData(campaign.id, latestWorkspace);
      }
      renderEmployeeRoster();
      refreshDistributionView();
    }
  } catch (error) {
    setValidationMessage(error.message);
    showToast(`Could not update employee count: ${error.message}`);
    renderEmployeeRoster();
  } finally {
    countInput.disabled = false;
  }
}

async function handleAddEmployee() {
  const campaign = getActiveCampaign();
  if (!campaign) {
    setValidationMessage("Select a campaign before adding employees.");
    return;
  }
  if (state.employees.length >= 100) {
    setValidationMessage("Maximum of 100 employees supported.");
    return;
  }

  const input = byId("new-employee-name");
  const candidate = input.value.trim();
  if (!candidate) {
    setValidationMessage("Enter an employee name before clicking Add.");
    input.focus();
    return;
  }

  const existingNames = state.employees.map((item) => item.name);
  const check = validateEmployeeNames([...existingNames, candidate]);
  if (!check.valid) {
    setValidationMessage(check.error);
    return;
  }

  const addBtn = byId("add-employee-btn");
  addBtn.disabled = true;
  setValidationMessage("");
  try {
    const created = await api.addEmployee(campaign.id, candidate);
    state.employees = [...state.employees, created];
    input.value = "";
    renderEmployeeRoster();
    showToast(`Added ${created.name} to team roster.`);
  } catch (error) {
    setValidationMessage(error.message);
    showToast(`Could not add employee: ${error.message}`);
  } finally {
    addBtn.disabled = false;
  }
}

function renderSelectedWorklist() {
  const panel = byId("employee-worklist-panel");
  const assignments = state.employeeAssignments;

  if (!assignments.length) {
    panel.hidden = true;
    return;
  }

  if (selectedEmployeeIndex < 0 || selectedEmployeeIndex >= assignments.length) {
    selectedEmployeeIndex = 0;
  }

  const employee = assignments[selectedEmployeeIndex];
  panel.hidden = false;

  const empSelect = byId("worklist-employee-select");
  if (empSelect) {
    const options = assignments.map((emp, idx) => {
      const opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = `${emp.name} (${formatNumber(emp.customers.length)})`;
      return opt;
    });
    empSelect.replaceChildren(...options);
    empSelect.value = String(selectedEmployeeIndex);
  }

  const limitSelect = byId("worklist-limit-select");
  if (limitSelect) {
    const allOption = limitSelect.querySelector('option[value="all"]');
    if (allOption) {
      allOption.textContent = `View all (${formatNumber(employee.customers.length)})`;
    }
    limitSelect.value = worklistLimit;
  }

  byId("worklist-employee-name").textContent = `${employee.name} — Assigned worklist`;
  const bandSummary = BANDS.map((band) => `${band}: ${formatNumber(employee.counts[band] || 0)}`).join(" · ");
  byId("worklist-employee-meta").textContent =
    `${formatNumber(employee.customers.length)} customers · ${bandSummary} · Expected subscriptions: ${employee.expectedSubscriptions.toFixed(2)}`;

  const exportBtn = byId("worklist-export-btn");
  exportBtn.onclick = () => downloadEmployeeCsv(employee);

  const tbody = byId("employee-worklist-body");
  const footnote = byId("worklist-footnote");
  if (!employee.customers.length) {
    renderTableMessage(tbody, 4, "No customers assigned to this employee.");
    if (footnote) footnote.hidden = true;
    return;
  }

  const visibleCustomers =
    worklistLimit === "all" ? employee.customers : employee.customers.slice(0, 5);

  const rows = visibleCustomers.map((customer) => {
    const row = document.createElement("tr");

    const rankCell = document.createElement("td");
    rankCell.className = "col-num";
    rankCell.textContent = `#${formatNumber(customer.rank)}`;

    const idCell = document.createElement("td");
    idCell.textContent = customer.customer_id || customer.record_id || "—";

    const probCell = document.createElement("td");
    probCell.className = "col-num";
    probCell.textContent = `${(probabilityOf(customer) * 100).toFixed(2)}%`;

    const bandCell = document.createElement("td");
    const pill = document.createElement("span");
    const band = customer.priority_band || "—";
    pill.className = `priority-pill ${band.toLowerCase()}`;
    pill.textContent = band;
    bandCell.append(pill);

    row.append(rankCell, idCell, probCell, bandCell);
    return row;
  });

  tbody.replaceChildren(...rows);

  if (footnote) {
    if (employee.customers.length > visibleCustomers.length) {
      footnote.hidden = false;
      footnote.textContent =
        `Showing first ${formatNumber(visibleCustomers.length)} of ${formatNumber(employee.customers.length)} assigned customers. Select "View all" in the Rows dropdown to inspect the full list.`;
    } else {
      footnote.hidden = true;
    }
  }
}

function renderDistributionOverview() {
  const assignments = state.employeeAssignments;
  const totalCustomers = state.plannedCustomers.length;
  const totalAssigned = assignments.reduce((sum, e) => sum + e.customers.length, 0);
  const totalEmployees = assignments.length;

  const counts = assignments.map((e) => e.customers.length);
  const minCount = counts.length ? Math.min(...counts) : 0;
  const maxCount = counts.length ? Math.max(...counts) : 0;
  const totalExpected = assignments.reduce((sum, e) => sum + e.expectedSubscriptions, 0);

  byId("dist-kpi-customers").textContent = formatNumber(totalAssigned);
  byId("dist-kpi-employees").textContent = formatNumber(totalEmployees);
  byId("dist-kpi-workload").textContent =
    minCount === maxCount
      ? `${formatNumber(minCount)} each`
      : `${formatNumber(minCount)}–${formatNumber(maxCount)}`;
  byId("dist-kpi-expected").textContent = totalExpected.toFixed(1);

  byId("distribution-result-title").textContent = `${formatNumber(totalEmployees)} employee worklists`;
  byId("distribution-total-label").textContent = totalAssigned < totalCustomers
    ? `${formatNumber(totalAssigned)} / ${formatNumber(totalCustomers)} assigned · ${formatNumber(totalEmployees)} employees`
    : `${formatNumber(totalCustomers)} customers · ${formatNumber(totalEmployees)} employees`;
}

function renderEmployeeAssignments() {
  const grid = byId("employee-grid");
  const assignments = state.employeeAssignments;
  const maxCount = Math.max(1, ...assignments.map((e) => e.customers.length));
  const totalAssigned = assignments.reduce((sum, e) => sum + e.customers.length, 0);

  const cards = assignments.map((employee, index) => {
    const card = document.createElement("article");
    card.className = "employee-card";
    if (index === selectedEmployeeIndex) {
      card.classList.add("is-selected");
    }

    const header = document.createElement("div");
    header.className = "employee-card-header";

    const title = document.createElement("h4");
    title.textContent = employee.name;

    const share = totalAssigned > 0 ? ((employee.customers.length / totalAssigned) * 100).toFixed(1) : "0.0";
    const shareBadge = document.createElement("span");
    shareBadge.className = "employee-share";
    shareBadge.textContent = `${share}%`;
    header.append(title, shareBadge);

    const count = document.createElement("strong");
    count.textContent = formatNumber(employee.customers.length);

    const countLabel = document.createElement("span");
    countLabel.textContent = employee.customers.length === 1 ? "Assigned customer" : "Assigned customers";

    const barTrack = document.createElement("div");
    barTrack.className = "employee-workload-track";
    const barFill = document.createElement("div");
    barFill.className = "employee-workload-fill";
    barFill.style.width = `${(employee.customers.length / maxCount) * 100}%`;
    barTrack.append(barFill);

    const breakdown = document.createElement("p");
    breakdown.textContent = BANDS
      .map((band) => `${band}: ${formatNumber(employee.counts[band] || 0)}`)
      .join(" · ");

    const actions = document.createElement("div");
    actions.className = "employee-card-actions";

    const viewBtn = document.createElement("button");
    viewBtn.type = "button";
    viewBtn.className = index === selectedEmployeeIndex ? "primary-button employee-view-btn" : "quiet-button employee-view-btn";
    viewBtn.textContent = index === selectedEmployeeIndex ? "Viewing worklist" : "View worklist";
    viewBtn.addEventListener("click", () => {
      selectedEmployeeIndex = index;
      worklistLimit = "5";
      renderEmployeeAssignments();
      renderSelectedWorklist();
    });

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "quiet-button employee-download";
    downloadBtn.textContent = "Export CSV";
    downloadBtn.addEventListener("click", () => downloadEmployeeCsv(employee));

    actions.append(viewBtn, downloadBtn);
    card.append(header, count, countLabel, barTrack, breakdown, actions);
    return card;
  });

  grid.replaceChildren(...cards);
}

async function allocateEmployees() {
  const campaign = getActiveCampaign();
  if (!campaign || !state.plannedCustomers.length) {
    showToast("Create a contact shortlist on the Plan or Customers tab first.");
    return;
  }

  if (!state.employees.length) {
    const msg = "Add at least one employee before allocating customers.";
    setValidationMessage(msg);
    showToast(msg);
    byId("new-employee-name").focus();
    return;
  }

  const validation = validateEmployeeNames(state.employees.map((e) => e.name));
  if (!validation.valid) {
    setValidationMessage(validation.error);
    showToast(validation.error);
    return;
  }

  const allocateBtn = byId("allocate-employees");
  const allocateLabel = allocateBtn.querySelector("span:first-child");
  allocateBtn.disabled = true;
  if (allocateLabel) allocateLabel.textContent = "Allocating & saving…";
  setValidationMessage("");

  try {
    const workspace = await api.allocateDistribution(campaign.id);
    applyWorkspaceData(campaign.id, workspace);
    selectedEmployeeIndex = 0;
    worklistLimit = "5";

    renderEmployeeRoster();
    byId("distribution-results").hidden = false;
    renderDistributionOverview();
    renderEmployeeAssignments();
    renderSelectedWorklist();

    byId("distribution-status").textContent =
      `Allocated and saved ${formatNumber(state.plannedCustomers.length)} customers across ${formatNumber(state.employees.length)} employees using round-robin assignment.`;
    showToast(`Distribution saved — ${formatNumber(state.plannedCustomers.length)} customers assigned.`);
  } catch (error) {
    setValidationMessage(error.message);
    showToast(`Could not allocate customers: ${error.message}`);
  } finally {
    allocateBtn.disabled = false;
    if (allocateLabel) allocateLabel.textContent = "Allocate planned customers";
  }
}

export function refreshDistributionView() {
  const campaign = getActiveCampaign();
  byId("distribution-campaign-label").textContent = campaignDisplayName(campaign);
  renderEmployeeRoster();

  const shortlistCount = state.plannedCustomers.length;
  byId("distribution-empty-callout").hidden = shortlistCount > 0;
  byId("distribution-shortlist-summary").textContent =
    shortlistCount > 0 ? `${formatNumber(shortlistCount)} customers` : "No shortlist selected";

  if (!shortlistCount) {
    byId("distribution-results").hidden = true;
    byId("employee-worklist-panel").hidden = true;
    byId("distribution-status").textContent =
      "Calculate a contact plan on the Plan tab (or select customers on the Customers tab) first.";
    return;
  }

  if (state.employeeAssignments.length) {
    byId("distribution-results").hidden = false;
    renderDistributionOverview();
    renderEmployeeAssignments();
    renderSelectedWorklist();

    const totalAssigned = state.employeeAssignments.reduce((sum, emp) => sum + emp.customers.length, 0);
    if (totalAssigned < shortlistCount) {
      byId("distribution-status").textContent =
        `${formatNumber(totalAssigned)} of ${formatNumber(shortlistCount)} shortlisted customers assigned (${formatNumber(shortlistCount - totalAssigned)} unassigned). Click Allocate planned customers to redistribute evenly.`;
    } else {
      byId("distribution-status").textContent =
        `Showing saved round-robin allocation: ${formatNumber(totalAssigned)} customers across ${formatNumber(state.employeeAssignments.length)} employees.`;
    }
  } else {
    byId("distribution-results").hidden = true;
    byId("employee-worklist-panel").hidden = true;
    byId("distribution-status").textContent = state.employees.length
      ? `${formatNumber(shortlistCount)} customers ready in the shortlist across ${formatNumber(state.employees.length)} employee(s). Click Allocate planned customers to save assignments.`
      : `${formatNumber(shortlistCount)} customers ready in the shortlist. Add employees above before allocating.`;
  }
}

export function initDistribution({ onNavigate } = {}) {
  if (typeof onNavigate === "function") onNavigateCallback = onNavigate;
  renderEmployeeRoster();
  byId("distribution-plan-again").addEventListener("click", () => onNavigateCallback("customers"));
  byId("employee-count").addEventListener("change", handleEmployeeCountChange);
  byId("add-employee-btn").addEventListener("click", handleAddEmployee);
  byId("new-employee-name").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleAddEmployee();
    }
  });
  byId("allocate-employees").addEventListener("click", allocateEmployees);
  byId("export-all-csv").addEventListener("click", downloadAllAllocationsCsv);
  byId("worklist-employee-select").addEventListener("change", (event) => {
    selectedEmployeeIndex = Number(event.target.value) || 0;
    worklistLimit = "5";
    renderEmployeeAssignments();
    renderSelectedWorklist();
  });
  byId("worklist-limit-select").addEventListener("change", (event) => {
    worklistLimit = event.target.value === "all" ? "all" : "5";
    renderSelectedWorklist();
  });
}
