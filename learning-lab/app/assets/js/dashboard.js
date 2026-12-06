/**
 * dashboard.js - Active campaign overview, workflow progress, P1-P4 breakdown, and saved uploads (Dashboard view).
 */
import { api } from "./api.js?v=22";
import {
  state,
  getActiveCampaign,
  loadAllCampaignCustomers,
  resetDerivedCampaignData
} from "./state.js?v=22";
import { selectCampaign, loadCampaigns } from "./campaigns.js?v=22";
import {
  byId,
  showToast,
  formatDate,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js?v=22";

const PRIORITY_DEFINITIONS = [
  { band: "P1", label: "Highest propensity tier" },
  { band: "P2", label: "High propensity tier" },
  { band: "P3", label: "Moderate propensity tier" },
  { band: "P4", label: "Lower propensity tier" }
];

let onNavigateCallback = () => {};
let onCampaignSelectCallback = () => {};
let manageMode = false;
let pendingDeleteCampaign = null;

function renderOverviewAndIntelligence(campaign) {
  const hasCampaign = Boolean(campaign);
  const shortlist = state.plannedCustomers;
  const hasPlan = shortlist.length > 0;
  const assignments = state.employeeAssignments;
  const assignedCount = assignments.reduce((sum, emp) => sum + (emp.customers?.length || 0), 0);
  const readinessBadge = byId("dash-readiness-badge");
  const intelActionBtn = byId("dash-intel-action");

  byId("dash-campaign-name").textContent = hasCampaign
    ? campaignDisplayName(campaign)
    : "No active campaign";
  byId("dash-campaign-meta").textContent = hasCampaign
    ? `Uploaded ${formatDate(campaign.uploaded_at)} · Model ${campaign.model_version || "—"}`
    : "Upload a customer CSV or select a saved campaign to begin.";

  byId("dash-total-customers").textContent = hasCampaign
    ? formatNumber(campaign.total_customers)
    : "—";

  if (!hasCampaign) {
    readinessBadge.textContent = "No campaign";
  } else if (!hasPlan) {
    readinessBadge.textContent = "Planning needed";
  } else if (!assignments.length) {
    readinessBadge.textContent = "Shortlist ready · Unassigned";
  } else if (assignedCount < shortlist.length) {
    readinessBadge.textContent = `${formatNumber(assignedCount)}/${formatNumber(shortlist.length)} assigned`;
  } else {
    const label = assignments.length === 1 ? "employee" : "employees";
    readinessBadge.textContent = `Ready · Assigned to ${formatNumber(assignments.length)} ${label}`;
  }

  if (hasPlan) {
    const expectedSubs = shortlist.reduce((sum, customer) => sum + probabilityOf(customer), 0);
    const expectedRate = (expectedSubs / shortlist.length) * 100;

    byId("dash-shortlist-size").textContent = formatNumber(shortlist.length);
    byId("dash-expected-subs").textContent = formatNumber(expectedSubs, 2);
    byId("dash-expected-rate").textContent = `${expectedRate.toFixed(2)}%`;

    const assignmentContext = !assignments.length
      ? "Not yet assigned to employees."
      : assignedCount < shortlist.length
        ? `${formatNumber(shortlist.length - assignedCount)} customers still need assignment.`
        : `Distributed across ${formatNumber(assignments.length)} ${assignments.length === 1 ? "employee" : "employees"}.`;

    if (state.shortlistSource === "manual") {
      byId("dash-intelligence-summary").textContent = `Manual shortlist active from Customers. ${assignmentContext}`;
    } else if (state.campaignPlan?.target_subscriptions) {
      const cap = state.campaignPlan.calling_capacity || shortlist.length;
      byId("dash-intelligence-summary").textContent =
        `Sized for target of ${formatNumber(state.campaignPlan.target_subscriptions)} subscriptions (capacity ${formatNumber(cap)}). ${assignmentContext}`;
    } else {
      byId("dash-intelligence-summary").textContent = `Ranked contact shortlist active. ${assignmentContext}`;
    }

    intelActionBtn.hidden = false;
    if (!assignments.length || assignedCount < shortlist.length) {
      intelActionBtn.textContent = "Assign worklists";
      intelActionBtn.onclick = () => onNavigateCallback("distribution");
    } else {
      intelActionBtn.textContent = "Open shortlist";
      intelActionBtn.onclick = () => onNavigateCallback("customers");
    }
  } else {
    byId("dash-shortlist-size").textContent = hasCampaign ? "Not planned" : "—";
    byId("dash-expected-subs").textContent = "—";
    byId("dash-expected-rate").textContent = "—";
    byId("dash-intelligence-summary").textContent = hasCampaign
      ? "No contact plan saved yet. Open Plan to set your subscription goal and calling capacity."
      : "Upload a customer CSV on Campaigns to score term-deposit subscription probabilities.";
    intelActionBtn.hidden = !hasCampaign;
    if (hasCampaign) {
      intelActionBtn.textContent = "Open Plan";
      intelActionBtn.onclick = () => onNavigateCallback("plan");
    }
  }
}

function renderWorkflowProgress(campaign) {
  const hasCampaign = Boolean(campaign);
  const hasRankings = hasCampaign && state.planCustomers.length > 0;
  const hasPlan = state.plannedCustomers.length > 0;
  const hasDistribution = state.employeeAssignments.length > 0;

  const stepStates = {
    predict: hasCampaign,
    prioritize: hasRankings,
    plan: hasPlan,
    distribute: hasDistribution,
    review: hasDistribution
  };

  let activeStep = "predict";
  if (hasCampaign && !hasPlan) activeStep = "plan";
  else if (hasPlan && !hasDistribution) activeStep = "distribute";
  else if (hasDistribution) activeStep = "review";

  const stepNumbers = { predict: "1", prioritize: "2", plan: "3", distribute: "4", review: "5" };

  document.querySelectorAll("[data-workflow-step]").forEach((element) => {
    const key = element.dataset.workflowStep;
    const isDone = Boolean(stepStates[key]) && key !== activeStep;
    const isCurrent = key === activeStep;
    element.classList.toggle("is-done", isDone);
    element.classList.toggle("is-current", isCurrent);
    const marker = element.querySelector(".progress-marker");
    if (marker) {
      marker.textContent = isDone ? "✓" : (stepNumbers[key] || "");
    }
  });

  let nextAction = {
    section: "campaigns",
    label: "Upload customer CSV",
    hint: "Start by scoring a customer file on Campaigns."
  };

  if (hasCampaign && !hasPlan) {
    nextAction = {
      section: "plan",
      label: "Calculate contact plan",
      hint: "Set your subscription goal and calling capacity on Plan."
    };
  } else if (hasPlan && !hasDistribution) {
    nextAction = {
      section: "distribution",
      label: "Distribute shortlist",
      hint: "Assign the planned shortlist across employees on Distribution."
    };
  } else if (hasDistribution) {
    nextAction = {
      section: "review",
      label: "Review campaign & model",
      hint: "Worklists are ready. Inspect campaign history and model metrics on Review."
    };
  }

  const button = byId("dash-next-action-btn");
  button.dataset.targetSection = nextAction.section;
  button.querySelector("span:first-child").textContent = nextAction.label;
  byId("dash-next-action-hint").textContent = nextAction.hint;
}

function renderPriorityDistribution(customers) {
  const body = byId("dash-priority-body");
  const bar = byId("dash-priority-bar");
  const total = customers.length;

  if (!total) {
    PRIORITY_DEFINITIONS.forEach(({ band }) => {
      const seg = byId(`dash-bar-${band.toLowerCase()}`);
      if (seg) seg.style.width = "0%";
    });
    bar.setAttribute("aria-label", "No priority data available");
    renderTableMessage(body, 5, "Select or upload a campaign to view P1–P4 priority counts.");
    return;
  }

  const counts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  customers.forEach((customer) => {
    if (counts[customer.priority_band] !== undefined) {
      counts[customer.priority_band] += 1;
    }
  });

  const shortlistCounts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  const hasShortlist = state.plannedCustomers.length > 0;
  state.plannedCustomers.forEach((customer) => {
    if (shortlistCounts[customer.priority_band] !== undefined) {
      shortlistCounts[customer.priority_band] += 1;
    }
  });

  const rows = PRIORITY_DEFINITIONS.map(({ band, label }) => {
    const count = counts[band];
    const share = (count / total) * 100;
    const seg = byId(`dash-bar-${band.toLowerCase()}`);
    if (seg) {
      seg.style.width = `${share.toFixed(2)}%`;
      seg.title = `${band}: ${formatNumber(count)} (${share.toFixed(1)}%)`;
    }

    const row = document.createElement("tr");

    const bandCell = document.createElement("td");
    const pill = document.createElement("span");
    pill.className = `priority-pill ${band.toLowerCase()}`;
    pill.textContent = band;
    bandCell.append(pill);

    const defCell = document.createElement("td");
    defCell.textContent = label;

    const countCell = document.createElement("td");
    countCell.className = "col-num";
    countCell.textContent = formatNumber(count);

    const shortlistCell = document.createElement("td");
    shortlistCell.className = "col-num";
    shortlistCell.textContent = hasShortlist ? formatNumber(shortlistCounts[band]) : "—";

    const shareCell = document.createElement("td");
    shareCell.className = "col-num";
    shareCell.textContent = `${share.toFixed(1)}%`;

    row.append(bandCell, defCell, countCell, shortlistCell, shareCell);
    return row;
  });

  bar.setAttribute("aria-label", `Priority distribution across ${formatNumber(total)} customers`);
  body.replaceChildren(...rows);
}

function openDeleteConfirm(campaign) {
  pendingDeleteCampaign = campaign;
  byId("confirm-dialog-title").textContent = `Remove "${campaignDisplayName(campaign)}" (#${campaign.id})?`;
  byId("confirm-dialog").hidden = false;
  byId("confirm-yes-btn").disabled = false;
}

function closeDeleteConfirm() {
  pendingDeleteCampaign = null;
  byId("confirm-dialog").hidden = true;
}

async function confirmDeleteCampaign() {
  const target = pendingDeleteCampaign;
  if (!target) return;

  const yesBtn = byId("confirm-yes-btn");
  yesBtn.disabled = true;

  try {
    const wasActive = String(target.id) === String(state.selectedCampaignId);
    await api.deleteCampaign(target.id);
    closeDeleteConfirm();

    await loadCampaigns();
    if (wasActive) {
      resetDerivedCampaignData();
      await onCampaignSelectCallback(getActiveCampaign());
    }
    await loadDashboard();
    showToast("Campaign removed.");
  } catch (error) {
    closeDeleteConfirm();
    showToast(`Could not remove campaign: ${error.message}`);
  } finally {
    yesBtn.disabled = false;
  }
}

function renderManageToggle() {
  const btn = byId("dash-manage-uploads");
  if (!btn) return;
  btn.textContent = manageMode ? "Done" : "Manage uploads";
  btn.classList.toggle("is-active", manageMode);
}

function renderRecentCampaigns() {
  const body = byId("dash-recent-body");
  renderManageToggle();

  if (!state.campaigns.length) {
    renderTableMessage(body, 6, "No saved campaigns yet. Upload a CSV on Campaigns to get started.");
    return;
  }

  const visibleCampaigns = manageMode ? state.campaigns : state.campaigns.slice(0, 5);
  const rows = visibleCampaigns.map((campaign) => {
    const row = document.createElement("tr");

    const idCell = document.createElement("td");
    idCell.className = "col-num";
    const idBadge = document.createElement("span");
    idBadge.className = "context-badge";
    idBadge.textContent = `#${campaign.id}`;
    idCell.append(idBadge);
    row.append(idCell);

    const cells = [
      { text: campaignDisplayName(campaign) },
      { text: formatDate(campaign.uploaded_at) },
      { text: formatNumber(campaign.total_customers), className: "col-num" },
      { text: campaign.model_version || "—" }
    ];

    cells.forEach(({ text, className }) => {
      const cell = document.createElement("td");
      if (className) cell.className = className;
      cell.textContent = text;
      row.append(cell);
    });

    const actionCell = document.createElement("td");
    actionCell.className = "col-action";
    const actionGroup = document.createElement("div");
    actionGroup.className = "table-action-group";

    const isActive = String(campaign.id) === String(state.selectedCampaignId);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "table-action";
    button.textContent = isActive ? "Active" : "Set active";
    button.disabled = isActive;
    button.addEventListener("click", async () => {
      selectCampaign(campaign);
      resetDerivedCampaignData();
      await onCampaignSelectCallback(campaign);
      loadDashboard();
      showToast(`Working campaign set to ${campaignDisplayName(campaign)}.`);
    });
    actionGroup.append(button);

    if (manageMode) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "table-action-danger";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", () => openDeleteConfirm(campaign));
      actionGroup.append(removeBtn);
    }

    actionCell.append(actionGroup);
    row.append(actionCell);
    return row;
  });

  body.replaceChildren(...rows);
}

export async function loadDashboard() {
  const campaign = getActiveCampaign();

  renderOverviewAndIntelligence(campaign);
  renderWorkflowProgress(campaign);
  renderRecentCampaigns();

  if (!campaign) {
    renderPriorityDistribution([]);
    return;
  }

  if (state.planCampaignId === campaign.id && state.planCustomers.length) {
    renderPriorityDistribution(state.planCustomers);
    renderWorkflowProgress(campaign);
    return;
  }

  renderTableMessage(byId("dash-priority-body"), 5, "Loading priority distribution…");

  try {
    const customers = await loadAllCampaignCustomers(campaign.id);
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;
    renderPriorityDistribution(customers);
    renderWorkflowProgress(campaign);
  } catch (error) {
    renderTableMessage(
      byId("dash-priority-body"),
      5,
      `Could not load priority breakdown: ${error.message}`
    );
  }
}

export function initDashboard({ onNavigate, onCampaignSelect } = {}) {
  if (typeof onNavigate === "function") onNavigateCallback = onNavigate;
  if (typeof onCampaignSelect === "function") onCampaignSelectCallback = onCampaignSelect;

  byId("dash-next-action-btn").addEventListener("click", (event) => {
    const target = event.currentTarget.dataset.targetSection || "campaigns";
    onNavigateCallback(target);
  });

  byId("dash-manage-uploads").addEventListener("click", () => {
    manageMode = !manageMode;
    renderRecentCampaigns();
  });

  byId("confirm-no-btn").addEventListener("click", closeDeleteConfirm);
  byId("confirm-yes-btn").addEventListener("click", confirmDeleteCampaign);
  byId("confirm-dialog").addEventListener("click", (event) => {
    if (event.target === byId("confirm-dialog")) closeDeleteConfirm();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !byId("confirm-dialog").hidden) {
      closeDeleteConfirm();
    }
  });

  document.querySelectorAll("[data-dash-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      onNavigateCallback(button.dataset.dashNav);
    });
  });
}
