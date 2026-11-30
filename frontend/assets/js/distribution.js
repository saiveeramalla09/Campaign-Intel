import { state, getActiveCampaign } from "./state.js";
import {
  byId,
  showToast,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js";

const BANDS = ["P1", "P2", "P3", "P4"];
const CSV_HEADERS = [
  "employee",
  "rank",
  "customer_id",
  "record_id",
  "subscription_probability",
  "priority_band"
];

let employeeNames = ["Employee 1", "Employee 2", "Employee 3", "Employee 4"];
let selectedEmployeeIndex = 0;
let worklistLimit = "5";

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
  if (countInput) countInput.value = String(employeeNames.length);

  const items = employeeNames.map((name, index) => {
    const row = document.createElement("div");
    row.className = "employee-roster-row";
    row.setAttribute("role", "listitem");

    const indexTag = document.createElement("span");
    indexTag.className = "employee-roster-index";
    indexTag.textContent = String(index + 1);

    const input = document.createElement("input");
    input.type = "text";
    input.className = "field-control employee-name-input";
    input.value = name;
    input.placeholder = `Employee ${index + 1}`;
    input.setAttribute("aria-label", `Employee ${index + 1} name`);
    input.addEventListener("input", () => {
      employeeNames[index] = input.value;
      const check = validateEmployeeNames(employeeNames);
      setValidationMessage(check.valid ? "" : check.error);
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "quiet-button employee-remove-btn";
    removeBtn.textContent = "Remove";
    removeBtn.disabled = employeeNames.length <= 1;
    removeBtn.setAttribute("aria-label", `Remove ${name || `Employee ${index + 1}`}`);
    removeBtn.addEventListener("click", () => {
      if (employeeNames.length <= 1) {
        setValidationMessage("At least 1 employee is required.");
        return;
      }
      employeeNames.splice(index, 1);
      setValidationMessage("");
      renderEmployeeRoster();
    });

    row.append(indexTag, input, removeBtn);
    return row;
  });

  list.replaceChildren(...items);
}

function handleEmployeeCountChange() {
  const raw = Number(byId("employee-count").value);
  if (!Number.isInteger(raw) || raw < 1 || raw > 100) {
    setValidationMessage("Enter an employee count between 1 and 100.");
    return;
  }

  if (raw > employeeNames.length) {
    while (employeeNames.length < raw) {
      employeeNames.push(nextDefaultEmployeeName(employeeNames));
    }
  } else if (raw < employeeNames.length) {
    employeeNames = employeeNames.slice(0, raw);
  }

  setValidationMessage("");
  renderEmployeeRoster();
}

function handleAddEmployee() {
  if (employeeNames.length >= 100) {
    setValidationMessage("Maximum of 100 employees supported.");
    return;
  }

  const input = byId("new-employee-name");
  const candidate = input.value.trim() || nextDefaultEmployeeName(employeeNames);
  const check = validateEmployeeNames([...employeeNames, candidate]);

  if (!check.valid) {
    setValidationMessage(check.error);
    return;
  }

  employeeNames.push(candidate);
  input.value = "";
  setValidationMessage("");
  renderEmployeeRoster();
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
  const totalEmployees = assignments.length;

  const counts = assignments.map((e) => e.customers.length);
  const minCount = counts.length ? Math.min(...counts) : 0;
  const maxCount = counts.length ? Math.max(...counts) : 0;
  const totalExpected = assignments.reduce((sum, e) => sum + e.expectedSubscriptions, 0);

  byId("dist-kpi-customers").textContent = formatNumber(totalCustomers);
  byId("dist-kpi-employees").textContent = formatNumber(totalEmployees);
  byId("dist-kpi-workload").textContent =
    minCount === maxCount
      ? `${formatNumber(minCount)} each`
      : `${formatNumber(minCount)}–${formatNumber(maxCount)}`;
  byId("dist-kpi-expected").textContent = totalExpected.toFixed(1);

  byId("distribution-result-title").textContent = `${formatNumber(totalEmployees)} employee worklists`;
  byId("distribution-total-label").textContent =
    `${formatNumber(totalCustomers)} customers · ${formatNumber(totalEmployees)} employees`;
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

function allocateEmployees() {
  if (!state.plannedCustomers.length) {
    showToast("Create a contact shortlist on the Plan or Customers tab first.");
    return;
  }

  const validation = validateEmployeeNames(employeeNames);
  if (!validation.valid) {
    setValidationMessage(validation.error);
    showToast(validation.error);
    return;
  }

  setValidationMessage("");
  employeeNames = validation.normalized;
  renderEmployeeRoster();

  state.employeeAssignments = allocateRoundRobin(state.plannedCustomers, employeeNames);
  selectedEmployeeIndex = 0;
  worklistLimit = "5";

  byId("distribution-results").hidden = false;
  renderDistributionOverview();
  renderEmployeeAssignments();
  renderSelectedWorklist();

  byId("distribution-status").textContent =
    `Allocated ${formatNumber(state.plannedCustomers.length)} ranked customers across ${formatNumber(employeeNames.length)} employees using round-robin assignment.`;
  showToast(`Distribution complete — ${formatNumber(state.plannedCustomers.length)} customers assigned.`);
}

export function refreshDistributionView() {
  const campaign = getActiveCampaign();
  byId("distribution-campaign-label").textContent = campaignDisplayName(campaign);

  const shortlistCount = state.plannedCustomers.length;
  byId("distribution-empty-callout").hidden = shortlistCount > 0;
  byId("distribution-shortlist-summary").textContent =
    shortlistCount > 0 ? `${formatNumber(shortlistCount)} customers` : "No shortlist selected";

  if (!shortlistCount) {
    state.employeeAssignments = [];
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
  } else {
    byId("distribution-results").hidden = true;
    byId("distribution-status").textContent =
      `${formatNumber(shortlistCount)} customers ready in the shortlist. Review your team roster and click Allocate.`;
  }
}

export function initDistribution() {
  renderEmployeeRoster();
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
