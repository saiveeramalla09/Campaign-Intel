import { api } from "./api.js";
import { state, getActiveCampaign, resetDerivedCampaignData, loadAllCampaignCustomers } from "./state.js";
import { selectCampaign, loadCampaigns } from "./campaigns.js";
import {
  byId,
  showToast,
  formatDate,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js";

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
      detailLabel: "No allocation in current session"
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
    byId(`review-band-${band.toLowerCase()}`).textContent = "—";
  });
}

async function loadReviewPriorityDistribution(campaign) {
  if (!campaign) {
    setPriorityDisplayEmpty("No campaign selected");
    return;
  }

  setPriorityDisplayEmpty("Loading distribution…");
  try {
    const customers = await loadAllCampaignCustomers(campaign.id);
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;

    const summary = summarizeCampaignPriority(customers);
    byId("review-priority-status").textContent = `${formatNumber(summary.total)} customers scored`;
    BANDS.forEach((band) => {
      const count = summary.counts[band];
      const pct = summary.percentages[band];
      byId(`review-band-${band.toLowerCase()}`).textContent =
        summary.total > 0 ? `${formatNumber(count)} (${pct.toFixed(1)}%)` : "0 (0.0%)";
    });
  } catch (error) {
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;
    setPriorityDisplayEmpty("Priority distribution unavailable");
  }
}

export function renderReviewCampaign() {
  const campaign = getActiveCampaign();
  byId("review-campaign-state").textContent = campaign ? `Campaign #${campaign.id}` : "No campaign";
  byId("review-campaign-name").textContent = campaign ? `${campaignDisplayName(campaign)} (#${campaign.id})` : "—";
  byId("review-campaign-count").textContent = campaign ? formatNumber(campaign.total_customers) : "—";
  byId("review-campaign-date").textContent = campaign ? formatDate(campaign.uploaded_at) : "—";
  byId("review-campaign-version").textContent = campaign?.model_version || "—";
  byId("review-no-campaign").hidden = Boolean(campaign);

  const shortlist = summarizeShortlistExpected(state.plannedCustomers);
  const shortlistPriority = summarizeCampaignPriority(state.plannedCustomers);
  if (campaign && shortlist.count > 0) {
    byId("review-shortlist-size").textContent = formatNumber(shortlist.count);
    byId("review-shortlist-source").textContent = state.shortlistSource === "manual"
      ? "Manually customized shortlist"
      : "Selected by rank on Plan";
    byId("review-campaign-expected").textContent = shortlist.expected.toFixed(2);
    byId("review-campaign-expected-note").textContent =
      `Predicted estimate from ${formatNumber(shortlist.count)} shortlisted customers`;
    byId("review-shortlist-priority").textContent = BANDS
      .map((band) => `${band}: ${formatNumber(shortlistPriority.counts[band])}`)
      .join(" · ");
  } else {
    byId("review-shortlist-size").textContent = campaign ? "Not finalized" : "—";
    byId("review-shortlist-source").textContent = campaign
      ? "Calculate on Plan or select on Customers"
      : "No campaign selected";
    byId("review-campaign-expected").textContent = "—";
    byId("review-campaign-expected-note").textContent = campaign
      ? "No shortlist selected yet"
      : "Select a campaign first";
    byId("review-shortlist-priority").textContent = campaign
      ? "No shortlist finalized in current session"
      : "—";
  }

  const allocation = summarizeAllocationState(state.employeeAssignments);
  if (campaign && allocation.hasAllocation) {
    byId("review-employees-count").textContent = formatNumber(allocation.employeeCount);
    byId("review-employees-note").textContent = "In-memory session allocation";
    byId("review-allocation-summary").textContent = allocation.rangeLabel;
    byId("review-allocation-note").textContent = allocation.detailLabel;
    byId("review-session-note").textContent =
      "Employee allocations shown above are held in browser memory only for this session and are not persisted to the backend.";
  } else {
    byId("review-employees-count").textContent = campaign ? "Not distributed" : "—";
    byId("review-employees-note").textContent = "Session memory only";
    byId("review-allocation-summary").textContent = "—";
    byId("review-allocation-note").textContent = campaign
      ? "Distribute shortlist on Distribution tab"
      : "No campaign selected";
    byId("review-session-note").textContent =
      "No employee allocation exists in the current browser session. Allocations are held in memory only and are not persisted.";
  }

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
    button.addEventListener("click", () => {
      selectCampaign(campaign);
      resetDerivedCampaignData();
      onCampaignSelectCallback(campaign);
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

function renderReviewMetrics(model) {
  const grid = byId("review-metrics-grid");
  const metrics = model?.test_metrics || {};
  const metricCards = buildModelMetricsList(metrics);

  grid.replaceChildren(
    ...metricCards.map(([label, value, note]) => {
      const card = document.createElement("article");
      card.className = "stat-card review-metric";
      const heading = document.createElement("span");
      heading.textContent = label;
      const number = document.createElement("strong");
      number.textContent = formatMetricValue(label, value);
      const detail = document.createElement("small");
      detail.textContent = note;
      card.append(heading, number, detail);
      return card;
    })
  );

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
