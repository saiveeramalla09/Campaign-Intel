/**
 * review.js - Campaign overview, target progress, analytics charts, history, and model audit details (Review view).
 */
import { api } from "./api.js?v=22";
import { state, getActiveCampaign, resetDerivedCampaignData, loadAllCampaignCustomers } from "./state.js?v=22";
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
import {
  calculateCampaignSummary,
  createCumulativeChart,
  createEmployeeWorkloadChart,
  createPriorityChart,
  destroyAllReviewCharts,
  destroyChart
} from "./reviewCharts.js?v=22";

const BANDS = ["P1", "P2", "P3", "P4"];
let onCampaignSelectCallback = () => {};

export function summarizeCampaignPriority(customers) {
  const counts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  const rows = Array.isArray(customers) ? customers : [];
  rows.forEach((customer) => {
    if (BANDS.includes(customer.priority_band)) {
      counts[customer.priority_band] += 1;
    }
  });
  const total = rows.length;
  const percentages = {};
  BANDS.forEach((band) => {
    percentages[band] = total > 0 ? (counts[band] / total) * 100 : 0;
  });
  return { total, counts, percentages };
}

export function summarizeShortlistExpected(plannedCustomers) {
  const rows = Array.isArray(plannedCustomers) ? plannedCustomers : [];
  const expected = rows.reduce((sum, customer) => sum + probabilityOf(customer), 0);
  return { count: rows.length, expected };
}

export function summarizeAllocationState(assignments) {
  const list = Array.isArray(assignments) ? assignments : [];
  if (!list.length) {
    return {
      hasAllocation: false,
      employeeCount: 0,
      rangeLabel: "Not distributed",
      detailLabel: "No saved allocation yet"
    };
  }
  const counts = list.map((emp) => (Array.isArray(emp.customers) ? emp.customers.length : 0));
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  const rangeLabel = min === max ? `${formatNumber(min)} each` : `${formatNumber(min)}–${formatNumber(max)}`;
  const preview = list.slice(0, 4).map((emp) => `${emp.name}: ${formatNumber(emp.customers.length)}`).join(" · ");
  const detailLabel = list.length > 4 ? `${preview} · +${list.length - 4} more` : preview;
  return {
    hasAllocation: true,
    employeeCount: list.length,
    rangeLabel,
    detailLabel
  };
}

export function formatMetricValue(label, value) {
  if (value === undefined || value === null || value === "" || !Number.isFinite(Number(value))) {
    return "—";
  }
  if (label === "Test set size") return formatNumber(value);
  if (label === "Brier score") return Number(value).toFixed(4);
  return `${(Number(value) * 100).toFixed(2)}%`;
}

export function buildModelMetricsList(metrics = {}) {
  const safe = metrics || {};
  return [
    ["Accuracy", safe.accuracy, "Overall share of correct classifications."],
    ["Precision", safe.precision, "Among predicted positives, the share that were positive."],
    ["Recall", safe.recall, "Among actual positives, the share the model identified."],
    ["F1 score", safe.f1_score, "Harmonic mean of precision and recall."],
    ["ROC-AUC", safe.roc_auc, "Ranking discrimination across thresholds."],
    ["PR-AUC", safe.pr_auc, "Area under the precision–recall curve."],
    ["Brier score", safe.brier_score, "Probability calibration error; lower is better."],
    ["Test set size", safe.test_set_size, "Held-out observations used for evaluation."]
  ];
}

function setPriorityDisplayEmpty(statusText = "—") {
  byId("review-priority-status").textContent = statusText;
  BANDS.forEach((band) => {
    const lower = band.toLowerCase();
    byId(`review-band-${lower}`).textContent = "—";
    const seg = byId(`review-bar-${lower}`);
    if (seg) seg.style.width = "0%";
  });
}

function renderCampaignOverviewKPIs(campaign) {
  const targetSubs = state.campaignPlan?.target_subscriptions;
  const capacity = state.campaignPlan?.calling_capacity;
  const progressFill = byId("review-target-progress-fill");
  const progressBadge = byId("review-progress-badge");
  const progressSummary = byId("review-progress-summary");

  if (!campaign) {
    byId("review-analytics-badge").textContent = "No campaign";
    byId("review-kpi-target").textContent = "—";
    byId("review-kpi-target-note").textContent = "Campaign goal";
    byId("review-kpi-expected").textContent = "—";
    byId("review-kpi-expected-note").textContent = "Probability-based estimate";
    byId("review-kpi-selected").textContent = "—";
    byId("review-kpi-selected-note").textContent = "No campaign selected";
    byId("review-kpi-capacity").textContent = "—";
    byId("review-kpi-capacity-note").textContent = "Team call budget";
    if (progressFill) progressFill.style.width = "0%";
    if (progressBadge) progressBadge.textContent = "—";
    if (progressSummary) progressSummary.textContent = "Select a campaign to review plan progress.";
    return;
  }

  const summary = calculateCampaignSummary(campaign.total_customers, state.plannedCustomers);
  byId("review-analytics-badge").textContent = `Campaign #${campaign.id}`;

  byId("review-kpi-target").textContent = targetSubs ? formatNumber(targetSubs) : "Not set";
  byId("review-kpi-target-note").textContent = targetSubs
    ? "Subscription goal"
    : "Set target on Plan";

  byId("review-kpi-expected").textContent = summary.selectedForContact > 0
    ? summary.expectedSubscriptions.toFixed(2)
    : "0.00";
  byId("review-kpi-expected-note").textContent = summary.selectedForContact > 0
    ? `${summary.expectedSubscriptionRate.toFixed(1)}% estimated rate`
    : "Probability-based estimate";

  byId("review-kpi-selected").textContent = formatNumber(summary.selectedForContact);
  byId("review-kpi-selected-note").textContent = summary.selectedForContact > 0
    ? `${state.shortlistSource === "manual" ? "Manual" : "Ranked"} shortlist (${formatNumber(summary.totalUploaded)} total)`
    : `0 of ${formatNumber(summary.totalUploaded)} uploaded`;

  byId("review-kpi-capacity").textContent = capacity ? formatNumber(capacity) : "Not set";
  byId("review-kpi-capacity-note").textContent = capacity && summary.selectedForContact > 0
    ? `${formatNumber(summary.selectedForContact)} / ${formatNumber(capacity)} planned`
    : "Team call budget";

  if (progressFill && progressBadge && progressSummary) {
    if (targetSubs && targetSubs > 0) {
      const ratio = (summary.expectedSubscriptions / targetSubs) * 100;
      progressFill.style.width = `${Math.min(100, Math.max(0, ratio)).toFixed(1)}%`;
      progressBadge.textContent = summary.expectedSubscriptions >= targetSubs
        ? `${ratio.toFixed(0)}% of target`
        : `${ratio.toFixed(0)}% of target`;
      progressSummary.textContent =
        `Estimated ${summary.expectedSubscriptions.toFixed(2)} subscriptions against target of ${formatNumber(targetSubs)} across ${formatNumber(summary.selectedForContact)} planned contacts.`;
    } else if (summary.selectedForContact > 0) {
      progressFill.style.width = "0%";
      progressBadge.textContent = "No target set";
      progressSummary.textContent =
        `Estimated ${summary.expectedSubscriptions.toFixed(2)} subscriptions from ${formatNumber(summary.selectedForContact)} selected customers. Set a target on Plan to compare.`;
    } else {
      progressFill.style.width = "0%";
      progressBadge.textContent = "Not planned";
      progressSummary.textContent = "Create a contact plan on Plan or select customers on Customers to compare progress.";
    }
  }

  if (summary.selectedForContact > 0 && state.shortlistSource === "manual") {
    byId("review-cumulative-subtitle").textContent =
      `Rank-ordered cumulative curve (marker at ${formatNumber(summary.selectedForContact)} customers; active shortlist was manually customized).`;
  } else if (summary.selectedForContact > 0) {
    byId("review-cumulative-subtitle").textContent =
      `Expected subscriptions as top-ranked customers are added (marked at ${formatNumber(summary.selectedForContact)} shortlisted contacts).`;
  } else {
    byId("review-cumulative-subtitle").textContent =
      "Expected subscriptions as ranked customers are added from rank #1 onward.";
  }
}

function renderEmployeeWorkloadSection(campaign) {
  const emptyBox = byId("review-employee-empty");
  const canvasWrap = byId("review-employee-canvas-wrap");
  const hasAllocations = Boolean(campaign) && state.employeeAssignments.length > 0;

  if (!hasAllocations) {
    destroyChart("employee");
    emptyBox.hidden = false;
    canvasWrap.hidden = true;
    byId("review-employee-subtitle").textContent = "Assigned customers and P1–P4 breakdown per employee.";
    return;
  }

  emptyBox.hidden = true;
  canvasWrap.hidden = false;
  byId("review-employee-subtitle").textContent =
    `Showing ${formatNumber(state.employeeAssignments.length)} employees saved for this campaign.`;
  createEmployeeWorkloadChart(byId("review-employee-chart"), state.employeeAssignments);
}

async function loadReviewPriorityDistribution(campaign) {
  const emptyNotice = byId("review-analytics-empty");
  const chartsStack = byId("review-charts-stack");

  if (!campaign) {
    setPriorityDisplayEmpty("No campaign selected");
    destroyAllReviewCharts();
    emptyNotice.hidden = false;
    chartsStack.hidden = true;
    return;
  }

  setPriorityDisplayEmpty("Loading distribution…");
  emptyNotice.hidden = true;
  chartsStack.hidden = false;

  try {
    const customers = await loadAllCampaignCustomers(campaign.id);
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;

    const summary = summarizeCampaignPriority(customers);
    byId("review-priority-status").textContent = `${formatNumber(summary.total)} customers scored`;
    BANDS.forEach((band) => {
      const lower = band.toLowerCase();
      const count = summary.counts[band];
      const pct = summary.percentages[band];
      byId(`review-band-${lower}`).textContent =
        summary.total > 0 ? `${formatNumber(count)} (${pct.toFixed(1)}%)` : "0 (0.0%)";
      const seg = byId(`review-bar-${lower}`);
      if (seg) {
        seg.style.width = summary.total > 0 ? `${pct.toFixed(2)}%` : "0%";
        seg.title = `${band}: ${formatNumber(count)} (${pct.toFixed(1)}%)`;
      }
    });

    if (customers.length > 0) {
      createCumulativeChart(byId("review-cumulative-chart"), customers, state.plannedCustomers.length);
      createPriorityChart(byId("review-priority-chart"), customers);
      renderEmployeeWorkloadSection(campaign);
    } else {
      destroyAllReviewCharts();
      emptyNotice.hidden = false;
      chartsStack.hidden = true;
    }
  } catch (error) {
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;
    setPriorityDisplayEmpty("Priority distribution unavailable");
    destroyAllReviewCharts();
    emptyNotice.hidden = false;
    emptyNotice.textContent = "Could not load campaign predictions for analytics charts.";
    chartsStack.hidden = true;
  }
}

export function renderReviewCampaign() {
  const campaign = getActiveCampaign();
  byId("review-campaign-state").textContent = campaign ? `Campaign #${campaign.id}` : "No campaign";
  byId("review-campaign-name").textContent = campaign ? campaignDisplayName(campaign) : "No campaign selected";
  byId("review-campaign-date").textContent = campaign ? formatDate(campaign.uploaded_at) : "—";
  byId("review-no-campaign").hidden = Boolean(campaign);

  const shortlist = summarizeShortlistExpected(state.plannedCustomers);
  const shortlistPriority = summarizeCampaignPriority(state.plannedCustomers);
  if (campaign && shortlist.count > 0) {
    byId("review-shortlist-priority").textContent = BANDS
      .map((band) => `${band}: ${formatNumber(shortlistPriority.counts[band])}`)
      .join(" · ");
  } else {
    byId("review-shortlist-priority").textContent = campaign
      ? "No shortlist finalized yet."
      : "No campaign selected.";
  }

  const allocation = summarizeAllocationState(state.employeeAssignments);
  const pillsContainer = byId("review-allocation-pills");
  if (pillsContainer) {
    if (campaign && allocation.hasAllocation) {
      const pills = state.employeeAssignments.map((emp) => {
        const pill = document.createElement("span");
        pill.className = "allocation-pill";
        pill.textContent = `${emp.name} · ${formatNumber(emp.customers.length)}`;
        return pill;
      });
      pillsContainer.replaceChildren(...pills);
    } else {
      const emptyMsg = document.createElement("span");
      emptyMsg.className = "review-compact-muted";
      emptyMsg.textContent = campaign
        ? "Not distributed yet — use the Distribution tab."
        : "No campaign selected.";
      pillsContainer.replaceChildren(emptyMsg);
    }
  }

  renderCampaignOverviewKPIs(campaign);
  renderEmployeeWorkloadSection(campaign);
  loadReviewPriorityDistribution(campaign);
}

export function renderReviewHistory() {
  const body = byId("review-history-body");
  byId("review-history-count").textContent = `${formatNumber(state.campaigns.length)} campaigns`;

  if (!state.campaigns.length) {
    renderTableMessage(body, 6, "No saved campaigns yet. Upload a CSV to create the first campaign.");
    return;
  }

  const rows = state.campaigns.map((campaign) => {
    const row = document.createElement("tr");
    const isActive = String(campaign.id) === String(state.selectedCampaignId);
    row.classList.toggle("is-active-row", isActive);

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
    const button = document.createElement("button");
    button.type = "button";
    button.className = "table-action";
    button.textContent = isActive ? "Active" : "Inspect";
    button.disabled = isActive;
    button.addEventListener("click", async () => {
      selectCampaign(campaign);
      resetDerivedCampaignData();
      await onCampaignSelectCallback(campaign);
      renderReviewCampaign();
      renderReviewHistory();
      showToast(`Working campaign set to ${campaignDisplayName(campaign)}.`);
    });

    actionCell.append(button);
    row.append(actionCell);
    return row;
  });

  body.replaceChildren(...rows);
}

function renderMetricCard([label, value, note]) {
  const card = document.createElement("article");
  card.className = "review-metric-card review-metric";
  const heading = document.createElement("span");
  heading.textContent = label;
  const number = document.createElement("strong");
  number.textContent = formatMetricValue(label, value);
  const detail = document.createElement("small");
  detail.textContent = note;
  card.append(heading, number, detail);
  return card;
}

function renderReviewMetrics(model) {
  const grid = byId("review-metrics-grid");
  const secondaryGrid = byId("review-secondary-metrics-grid");
  const metrics = model?.test_metrics || {};
  const allMetrics = buildModelMetricsList(metrics);

  const primaryOrder = ["ROC-AUC", "Precision", "Accuracy", "Brier score"];
  const primaryCards = [];
  const secondaryCards = [];

  primaryOrder.forEach((targetLabel) => {
    const found = allMetrics.find(([label]) => label === targetLabel);
    if (found) primaryCards.push(renderMetricCard(found));
  });

  allMetrics.forEach((entry) => {
    if (!primaryOrder.includes(entry[0])) {
      secondaryCards.push(renderMetricCard(entry));
    }
  });

  grid.replaceChildren(...primaryCards);
  if (secondaryGrid) {
    secondaryGrid.replaceChildren(...secondaryCards);
  }

  const positives = metrics.test_positives;
  const negatives = metrics.test_negatives;
  const setSize = metrics.test_set_size;
  const splitInfo = Number.isFinite(Number(positives)) && Number.isFinite(Number(negatives))
    ? ` Test set composition: ${formatNumber(positives)} positive and ${formatNumber(negatives)} negative examples.`
    : "";

  byId("review-testset-note").textContent =
    `These are offline evaluation metrics for the held-out test set${setSize ? ` of ${formatNumber(setSize)} records` : ""}.${splitInfo} They are not measurements of the selected campaign's actual outcomes.`;
}

function renderModelTransparency(model) {
  const features = Array.isArray(model?.model_features) ? model.model_features : [];
  byId("review-meta-name").textContent = model?.selected_model || "—";
  byId("review-meta-version").textContent = model?.model_version || "—";
  byId("review-meta-features").textContent = features.length ? formatNumber(features.length) : "—";
  byId("review-meta-target").textContent = model?.what_is_predicted || "—";
  byId("review-features-heading").textContent = features.length
    ? `${formatNumber(features.length)} features used for prediction`
    : "Features used for prediction";

  const featureList = byId("review-feature-list");
  if (features.length) {
    featureList.replaceChildren(
      ...features.map((feature) => {
        const chip = document.createElement("span");
        chip.className = "feature-chip";
        chip.textContent = feature;
        return chip;
      })
    );
  } else {
    const note = document.createElement("span");
    note.className = "feature-chip";
    note.textContent = "Feature list unavailable from API";
    featureList.replaceChildren(note);
  }
}

export async function loadReview() {
  renderReviewCampaign();
  renderReviewHistory();
  byId("review-model-description").textContent = "Retrieving evaluation metrics from the connected /model-info endpoint…";

  try {
    const model = await api.modelInfo();
    byId("review-model-version").textContent = `Model version ${model.model_version || "—"}`;
    byId("review-model-description").textContent =
      `${model.selected_model || "Prediction model"} · Predicts ${model.what_is_predicted || "subscription probability"}.`;
    renderReviewMetrics(model);
    renderModelTransparency(model);
  } catch (error) {
    byId("review-model-description").textContent = error.message;
    byId("review-model-version").textContent = "Model unavailable";
    const message = document.createElement("p");
    message.className = "review-load-error";
    message.textContent = "Model evaluation could not be loaded. Check the FastAPI service and refresh this page.";
    byId("review-metrics-grid").replaceChildren(message);
    renderModelTransparency(null);
  }
}

export function initReview({ onCampaignSelect } = {}) {
  if (typeof onCampaignSelect === "function") {
    onCampaignSelectCallback = onCampaignSelect;
  }

  byId("refresh-review").addEventListener("click", async () => {
    try {
      await loadCampaigns();
      await loadReview();
      showToast("Campaign history and model evaluation refreshed.");
    } catch (error) {
      showToast(error.message);
    }
  });
}
