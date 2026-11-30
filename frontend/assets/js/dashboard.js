import {
  state,
  getActiveCampaign,
  loadAllCampaignCustomers,
  resetDerivedCampaignData
} from "./state.js?v=14";
import { selectCampaign } from "./campaigns.js?v=14";
import {
  byId,
  showToast,
  formatDate,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js?v=14";

const PRIORITY_DEFINITIONS = [
  { band: "P1", label: "Top 10% highest propensity" },
  { band: "P2", label: "Next 20% high propensity" },
  { band: "P3", label: "Next 30% moderate propensity" },
  { band: "P4", label: "Remaining 40% lower propensity" }
];

let onNavigateCallback = () => {};
let onCampaignSelectCallback = () => {};

function renderOverviewAndIntelligence(campaign) {
  const hasCampaign = Boolean(campaign);
  const shortlist = state.plannedCustomers;
  const hasPlan = shortlist.length > 0;

  byId("dash-campaign-name").textContent = hasCampaign
    ? campaignDisplayName(campaign)
    : "No active campaign";
  byId("dash-campaign-meta").textContent = hasCampaign
    ? `Uploaded ${formatDate(campaign.uploaded_at)} · Model ${campaign.model_version || "—"}`
    : "Upload a customer CSV or select a saved campaign to begin.";

  byId("dash-total-customers").textContent = hasCampaign
    ? formatNumber(campaign.total_customers)
    : "—";

  if (hasPlan) {
    const expectedSubs = shortlist.reduce((sum, customer) => sum + probabilityOf(customer), 0);
    const expectedRate = (expectedSubs / shortlist.length) * 100;

    byId("dash-shortlist-size").textContent = formatNumber(shortlist.length);
    byId("dash-expected-subs").textContent = formatNumber(expectedSubs, 2);
    byId("dash-expected-rate").textContent = `${expectedRate.toFixed(2)}%`;
    const shortlistLabel = state.shortlistSource === "manual"
      ? `${formatNumber(shortlist.length)} manually selected customers are in the active shortlist`
      : `${formatNumber(shortlist.length)} highest-ranked customers are selected by rank for contact`;
    byId("dash-intelligence-summary").textContent =
      `${shortlistLabel}, yielding ${formatNumber(expectedSubs, 2)} expected subscriptions (${expectedRate.toFixed(2)}% expected rate).`;
  } else {
    byId("dash-shortlist-size").textContent = hasCampaign ? "Not planned" : "—";
    byId("dash-expected-subs").textContent = "—";
    byId("dash-expected-rate").textContent = "—";
    byId("dash-intelligence-summary").textContent = hasCampaign
      ? "No contact plan calculated yet. Open Plan to set a subscription goal and calling capacity."
      : "Upload a customer CSV on Campaigns to score term-deposit subscription probabilities.";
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
    review: hasCampaign
  };

  document.querySelectorAll("[data-workflow-step]").forEach((element) => {
    const key = element.dataset.workflowStep;
    element.classList.toggle("is-done", Boolean(stepStates[key]));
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
    renderTableMessage(body, 4, "Select or upload a campaign to view P1–P4 priority counts.");
    return;
  }

  const counts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  customers.forEach((customer) => {
    if (counts[customer.priority_band] !== undefined) {
      counts[customer.priority_band] += 1;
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

    const shareCell = document.createElement("td");
    shareCell.className = "col-num";
    shareCell.textContent = `${share.toFixed(1)}%`;

    row.append(bandCell, defCell, countCell, shareCell);
    return row;
  });

  bar.setAttribute("aria-label", `Priority distribution across ${formatNumber(total)} customers`);
  body.replaceChildren(...rows);
}

function renderRecentCampaigns() {
  const body = byId("dash-recent-body");
  if (!state.campaigns.length) {
    renderTableMessage(body, 6, "No saved campaigns yet. Upload a CSV on Campaigns to get started.");
    return;
  }

  const rows = state.campaigns.slice(0, 5).map((campaign) => {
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

    actionCell.append(button);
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

  renderTableMessage(byId("dash-priority-body"), 4, "Loading priority distribution…");

  try {
    const customers = await loadAllCampaignCustomers(campaign.id);
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;
    renderPriorityDistribution(customers);
    renderWorkflowProgress(campaign);
  } catch (error) {
    renderTableMessage(
      byId("dash-priority-body"),
      4,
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

  document.querySelectorAll("[data-dash-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      onNavigateCallback(button.dataset.dashNav);
    });
  });
}
