import { state, getActiveCampaign, loadAllCampaignCustomers } from "./state.js";
import {
  byId,
  showToast,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js";

const SHORTLIST_PREVIEW_LIMIT = 50;

function resetPlanButton() {
  const button = byId("calculate-plan");
  button.classList.remove("is-complete");
  button.querySelector("span:first-child").textContent = "Calculate contact plan";
}

function deduplicateByRecordId(customers) {
  const seen = new Set();
  return customers.filter((customer) => {
    const key = customer.record_id || `${customer.rank}-${customer.customer_id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function computeContactPlan(customers, target, capacity) {
  let cumulative = 0;
  let requiredContacts = null;

  for (let i = 0; i < customers.length; i += 1) {
    cumulative += probabilityOf(customers[i]);
    if (cumulative >= target) {
      requiredContacts = i + 1;
      break;
    }
  }

  const availableRows = Math.min(capacity, customers.length);
  const atCapacity = customers
    .slice(0, availableRows)
    .reduce((sum, customer) => sum + probabilityOf(customer), 0);

  const contactsForRate = requiredContacts === null ? customers.length : requiredContacts;
  const expectedAtRequired = requiredContacts === null
    ? customers.reduce((sum, customer) => sum + probabilityOf(customer), 0)
    : customers
        .slice(0, requiredContacts)
        .reduce((sum, customer) => sum + probabilityOf(customer), 0);

  const expectedRate = contactsForRate > 0 ? (expectedAtRequired / contactsForRate) * 100 : 0;
  const capacityGap = requiredContacts === null ? null : capacity - requiredContacts;
  const feasible = requiredContacts !== null && capacity >= requiredContacts;
  const utilisation = requiredContacts === null ? 100 : Math.min(100, (requiredContacts / capacity) * 100);

  const plannedCount = requiredContacts === null
    ? availableRows
    : Math.min(requiredContacts, capacity, customers.length);
  const plannedCustomers = deduplicateByRecordId(customers.slice(0, plannedCount));

  return {
    requiredContacts,
    expectedAtRequired,
    expectedRate,
    availableRows,
    atCapacity,
    capacityGap,
    feasible,
    utilisation,
    plannedCount,
    plannedCustomers
  };
}

export function computeScenarios(customers) {
  const total = customers.length;
  if (!total) return [];

  const percentages = [0.25, 0.5, 0.75, 1];
  const volumes = [
    ...new Set(
      percentages.map((pct) => Math.max(1, Math.min(total, Math.round(total * pct))))
    )
  ].sort((a, b) => a - b);

  let previousExpected = null;
  return volumes.map((contacts) => {
    const expectedSubs = customers
      .slice(0, contacts)
      .reduce((sum, customer) => sum + probabilityOf(customer), 0);
    const expectedRate = (expectedSubs / contacts) * 100;
    const incrementalSubs = previousExpected === null ? null : expectedSubs - previousExpected;
    previousExpected = expectedSubs;
    return { contacts, expectedSubs, expectedRate, incrementalSubs };
  });
}

function renderScenarios(customers) {
  const body = byId("plan-scenarios-body");
  const scenarios = computeScenarios(customers);

  if (!scenarios.length) {
    renderTableMessage(body, 4, "No ranked customers available to compare.");
    return;
  }

  const rows = scenarios.map((scenario) => {
    const row = document.createElement("tr");

    const contactsCell = document.createElement("td");
    contactsCell.className = "col-num";
    contactsCell.textContent = formatNumber(scenario.contacts);

    const subsCell = document.createElement("td");
    subsCell.className = "col-num";
    subsCell.textContent = formatNumber(scenario.expectedSubs, 2);

    const rateCell = document.createElement("td");
    rateCell.className = "col-num";
    rateCell.textContent = `${scenario.expectedRate.toFixed(2)}%`;

    const deltaCell = document.createElement("td");
    deltaCell.className = "col-num";
    deltaCell.textContent = scenario.incrementalSubs === null
      ? "—"
      : `+${formatNumber(scenario.incrementalSubs, 2)}`;

    row.append(contactsCell, subsCell, rateCell, deltaCell);
    return row;
  });

  body.replaceChildren(...rows);
}

function renderShortlist(shortlist) {
  const body = byId("plan-shortlist-body");
  byId("plan-shortlist-count").textContent = `${formatNumber(shortlist.length)} selected`;

  if (!shortlist.length) {
    byId("plan-shortlist-note").textContent = "No customers selected in the current plan.";
    renderTableMessage(body, 4, "No customers selected.");
    return;
  }

  const preview = shortlist.slice(0, SHORTLIST_PREVIEW_LIMIT);
  byId("plan-shortlist-note").textContent = shortlist.length > SHORTLIST_PREVIEW_LIMIT
    ? `Showing top ${SHORTLIST_PREVIEW_LIMIT} of ${formatNumber(shortlist.length)} shortlisted customers. Full list is available in Customers and Distribution.`
    : `All ${formatNumber(shortlist.length)} highest-ranked customers selected for contact.`;

  const rows = preview.map((customer) => {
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

  body.replaceChildren(...rows);
}

export function calculatePlan({ notify = false } = {}) {
  const button = byId("calculate-plan");
  const targetRaw = byId("subscription-target").value.trim();
  const capacityRaw = byId("calling-capacity").value.trim();
  const target = Number(targetRaw);
  const capacity = Number(capacityRaw);
  const resultPanel = byId("plan-results");

  if (!state.planCustomers.length) {
    resultPanel.hidden = true;
    state.plannedCustomers = [];
    if (!state.planLoading) {
      byId("plan-data-status").textContent = "No ranked customer probabilities are available for this campaign.";
    }
    if (notify) showToast("Select a campaign with ranked customers before calculating.");
    return false;
  }

  if (!targetRaw || !capacityRaw || !Number.isInteger(target) || target < 1 || !Number.isInteger(capacity) || capacity < 1) {
    resultPanel.hidden = true;
    state.plannedCustomers = [];
    byId("plan-data-status").textContent =
      "Enter whole numbers greater than zero for both the subscription target and calling capacity.";
    if (notify) showToast("Check the target and capacity values. Both must be whole numbers above zero.");
    return false;
  }

  const plan = computeContactPlan(state.planCustomers, target, capacity);

  byId("plan-result-title").textContent = `Target: ${formatNumber(target)} expected subscriptions`;
  byId("plan-feasibility").textContent = plan.requiredContacts === null
    ? "Target exceeds campaign potential"
    : plan.feasible ? "Within capacity" : "Capacity shortfall";
  byId("plan-feasibility").className = `plan-feasibility ${plan.requiredContacts === null || !plan.feasible ? "is-warning" : "is-good"}`;

  byId("plan-required-contacts").textContent = plan.requiredContacts === null
    ? "Not reached"
    : formatNumber(plan.requiredContacts);
  byId("plan-expected-subs").textContent = formatNumber(plan.expectedAtRequired, 2);
  byId("plan-expected-subs-note").textContent = plan.requiredContacts === null
    ? `Maximum expected value across ${formatNumber(state.planCustomers.length)} customers`
    : `At ${formatNumber(plan.requiredContacts)} highest-ranked contacts`;

  byId("plan-expected-rate").textContent = `${plan.expectedRate.toFixed(2)}%`;
  byId("plan-expected-rate-note").textContent = plan.requiredContacts === null
    ? "Average probability across entire campaign"
    : `Average probability across ${formatNumber(plan.requiredContacts)} contacts`;

  byId("plan-capacity-value").textContent = formatNumber(capacity);
  byId("plan-capacity-gap").textContent = plan.capacityGap === null
    ? "—"
    : `${plan.capacityGap >= 0 ? "+" : "−"}${formatNumber(Math.abs(plan.capacityGap))}`;
  byId("plan-capacity-gap-note").textContent = plan.capacityGap === null
    ? "The target cannot be reached within this campaign"
    : plan.capacityGap >= 0 ? "Additional capacity beyond the estimate" : "Additional contacts needed beyond capacity";

  byId("plan-capacity-percent").textContent = plan.requiredContacts === null ? "—" : `${plan.utilisation.toFixed(1)}%`;
  byId("plan-progress-fill").style.width = `${plan.utilisation}%`;
  byId("plan-summary-note").textContent = plan.requiredContacts === null
    ? `Even contacting all ${formatNumber(state.planCustomers.length)} ranked customers gives an estimated ${formatNumber(plan.expectedAtRequired, 2)} subscriptions, below the target of ${formatNumber(target)}.`
    : plan.feasible
      ? `The estimated ${formatNumber(plan.requiredContacts)} contacts fit within the available capacity of ${formatNumber(capacity)}.`
      : `The team has capacity for ${formatNumber(capacity)} contacts, but approximately ${formatNumber(plan.requiredContacts)} are needed. The estimated shortfall is ${formatNumber(plan.requiredContacts - capacity)} contacts.`;

  byId("capacity-expected-subs").textContent = formatNumber(plan.atCapacity, 2);
  byId("plan-data-status").textContent =
    `Calculated using ${formatNumber(state.planCustomers.length)} customers. ${formatNumber(plan.availableRows)} customers fit within the stated capacity.`;
  resultPanel.hidden = false;

  state.plannedCustomers = plan.plannedCustomers;
  state.shortlistSource = plan.plannedCustomers.length ? "plan" : null;
  state.employeeAssignments = [];

  renderScenarios(state.planCustomers);
  renderShortlist(state.plannedCustomers);

  byId("distribution-results").hidden = true;
  byId("distribution-empty-callout").hidden = state.plannedCustomers.length > 0;
  byId("distribution-status").textContent =
    `${formatNumber(state.plannedCustomers.length)} customers are in the current planned shortlist. You can now distribute them across employees.`;

  if (notify) {
    button.classList.add("is-complete");
    button.querySelector("span:first-child").textContent = "Plan calculated";
    showToast(`Contact plan calculated — ${formatNumber(state.plannedCustomers.length)} customers shortlisted.`);
  }
  return true;
}

export async function loadPlanData() {
  const campaign = getActiveCampaign();
  const status = byId("plan-data-status");
  const emptyCallout = byId("plan-empty-callout");
  byId("plan-results").hidden = true;

  if (!campaign) {
    state.planCustomers = [];
    state.planCampaignId = null;
    emptyCallout.hidden = false;
    byId("plan-campaign-label").textContent = "No campaign selected";
    status.textContent = "Select or upload a campaign before creating a contact plan.";
    return;
  }

  emptyCallout.hidden = true;
  byId("plan-campaign-label").textContent = campaignDisplayName(campaign);

  if (state.planCampaignId === campaign.id && state.planCustomers.length) {
    status.textContent = `${formatNumber(state.planCustomers.length)} ranked customer probabilities are ready.`;
    calculatePlan();
    return;
  }

  state.planLoading = true;
  status.textContent = "Loading all ranked customer probabilities for planning…";
  byId("calculate-plan").disabled = true;

  try {
    await loadAllCampaignCustomers(campaign.id);
    status.textContent =
      `${formatNumber(state.planCustomers.length)} ranked customers loaded. Planning uses the complete campaign, not just the current Customers page.`;
    calculatePlan();
  } catch (error) {
    state.planCustomers = [];
    state.planCampaignId = null;
    status.textContent = `Could not load campaign probabilities: ${error.message}`;
  } finally {
    state.planLoading = false;
    byId("calculate-plan").disabled = false;
  }
}

export function initPlanner() {
  byId("calculate-plan").addEventListener("click", () => calculatePlan({ notify: true }));
  ["subscription-target", "calling-capacity"].forEach((id) => {
    byId(id).addEventListener("input", () => {
      resetPlanButton();
      calculatePlan();
    });
  });
}
