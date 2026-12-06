/**
 * customers.js - Paginated customer ranking table, filters, bulk selection, and manual shortlists (Customers view).
 */
import { api } from "./api.js?v=22";
import {
  state,
  CUSTOMER_PAGE_SIZE,
  getActiveCampaign,
  loadAllCampaignCustomers,
  applyWorkspaceData
} from "./state.js?v=22";
import {
  byId,
  showToast,
  formatNumber,
  probabilityOf,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js?v=22";

let onNavigateCallback = () => {};
let activeBulkRatio = null;

function customerKey(customer) {
  return customer.record_id || `rank-${customer.rank}`;
}

function displayedProbabilityPct(customer) {
  const pct = Number(customer.subscription_probability_pct);
  return Number.isFinite(pct) ? pct : probabilityOf(customer) * 100;
}

export function filterAndSortCustomers(rows, { query = "", priority = "all", probRange = "all", sortBy = "rank-asc" } = {}) {
  const cleanQuery = query.trim().toLowerCase();

  const filtered = rows.filter((customer) => {
    const id = String(customer.customer_id || customer.record_id || "").toLowerCase();
    const rank = String(customer.rank ?? "");
    const matchesSearch = !cleanQuery || id.includes(cleanQuery) || rank.includes(cleanQuery);
    const matchesPriority = priority === "all" || customer.priority_band === priority;

    const pct = displayedProbabilityPct(customer);
    let matchesProb = true;
    if (probRange === "above-20") matchesProb = pct > 20;
    else if (probRange === "10-20") matchesProb = pct >= 10 && pct <= 20;
    else if (probRange === "under-10") matchesProb = pct < 10;

    return matchesSearch && matchesPriority && matchesProb;
  });

  const sorted = [...filtered];
  if (sortBy === "rank-desc") {
    sorted.sort((a, b) => Number(b.rank) - Number(a.rank));
  } else if (sortBy === "prob-desc") {
    sorted.sort((a, b) => probabilityOf(b) - probabilityOf(a) || Number(a.rank) - Number(b.rank));
  } else if (sortBy === "prob-asc") {
    sorted.sort((a, b) => probabilityOf(a) - probabilityOf(b) || Number(a.rank) - Number(b.rank));
  } else {
    sorted.sort((a, b) => Number(a.rank) - Number(b.rank));
  }

  return sorted;
}

export function summarizeSelection(selectedMap) {
  const items = Array.from(selectedMap.values());
  const count = items.length;
  const expectedSubs = items.reduce((sum, customer) => sum + probabilityOf(customer), 0);
  const avgProbPct = count > 0 ? (expectedSubs / count) * 100 : null;
  return { count, expectedSubs, avgProbPct, items };
}

function renderSelectionSummary() {
  const { count, expectedSubs, avgProbPct } = summarizeSelection(state.selectedCustomers);
  byId("customer-selected-count").textContent = formatNumber(count);
  byId("customer-selected-subs").textContent = formatNumber(expectedSubs, 2);
  byId("customer-selected-avg").textContent = avgProbPct === null ? "—" : `${avgProbPct.toFixed(2)}%`;
  byId("clear-selected-customers").disabled = count === 0;
  byId("apply-customer-shortlist").disabled = count === 0;
}

function renderPriorityIntelligence(customers) {
  const bands = ["P1", "P2", "P3", "P4"];
  const total = customers.length;

  bands.forEach((band) => {
    const countEl = byId(`cust-band-${band.toLowerCase()}`);
    const pctEl = byId(`cust-band-${band.toLowerCase()}-pct`);
    if (!total) {
      countEl.textContent = "—";
      pctEl.textContent = "No campaign data";
      return;
    }
    const count = customers.filter((customer) => customer.priority_band === band).length;
    const share = (count / total) * 100;
    countEl.textContent = formatNumber(count);
    pctEl.textContent = `${share.toFixed(1)}% of campaign`;
  });
}

function renderBulkSelectDropdown(totalCount) {
  const select = byId("customer-bulk-select");
  if (!select) return;

  const total = Number(totalCount) || 0;
  if (!total) {
    select.replaceChildren(new Option("Select range...", ""));
    select.value = "";
    select.disabled = true;
    return;
  }

  const defaultLabel = activeBulkRatio === null && state.selectedCustomers.size > 0
    ? `Selected (${formatNumber(state.selectedCustomers.size)})`
    : "Select range...";

  const ratios = [0.25, 0.5, 0.75, 1];
  const options = [new Option(defaultLabel, "")];

  ratios.forEach((ratio) => {
    const targetCount = ratio === 1
      ? total
      : Math.min(total, Math.max(1, Math.round(total * ratio)));
    const pct = Math.round(ratio * 100);
    const label = ratio === 1
      ? `All (${formatNumber(total)}) (${pct}%)`
      : `Top ${formatNumber(targetCount)} (${pct}%)`;
    options.push(new Option(label, String(ratio)));
  });

  select.replaceChildren(...options);
  select.value = activeBulkRatio !== null ? String(activeBulkRatio) : "";
  select.disabled = false;
}

async function handleBulkSelect(ratio) {
  const campaign = getActiveCampaign();
  const select = byId("customer-bulk-select");
  if (!campaign || !select) return;

  select.disabled = true;
  let dropdownTotal = state.customerTotal;

  try {
    const allCustomers = await loadAllCampaignCustomers(campaign.id);
    if (String(getActiveCampaign()?.id) !== String(campaign.id)) return;

    const filters = getActiveFilterState();
    const pool = isCampaignWideMode(filters)
      ? filterAndSortCustomers(allCustomers, filters)
      : allCustomers;

    dropdownTotal = pool.length;
    const targetCount = ratio === 1
      ? dropdownTotal
      : Math.min(dropdownTotal, Math.max(1, Math.round(dropdownTotal * ratio)));

    state.selectedCustomers.clear();
    pool.slice(0, targetCount).forEach((customer) => {
      state.selectedCustomers.set(customerKey(customer), customer);
    });

    activeBulkRatio = ratio;
    renderCustomerRows();
  } catch (error) {
    showToast(`Could not select customers: ${error.message}`);
  } finally {
    renderBulkSelectDropdown(dropdownTotal);
  }
}

function getActiveFilterState() {
  return {
    query: byId("customer-search").value,
    priority: byId("priority-filter").value,
    sortBy: byId("customer-sort").value
  };
}

function isCampaignWideMode({ query, priority, sortBy }) {
  return query.trim() !== "" || priority !== "all" || sortBy !== "rank-asc";
}

function getVisibleRowsAndTotal() {
  const filters = getActiveFilterState();
  const campaign = getActiveCampaign();
  const hasAll =
    campaign &&
    String(state.planCampaignId) === String(campaign.id) &&
    state.planCustomers.length > 0;

  if (isCampaignWideMode(filters) && hasAll) {
    const allMatching = filterAndSortCustomers(state.planCustomers, filters);
    const total = allMatching.length;
    const maxPage = total > 0 ? Math.ceil(total / CUSTOMER_PAGE_SIZE) - 1 : 0;
    if (state.customerPage > maxPage) state.customerPage = 0;
    const start = state.customerPage * CUSTOMER_PAGE_SIZE;
    return {
      rows: allMatching.slice(start, start + CUSTOMER_PAGE_SIZE),
      total,
      isFilteredView: true
    };
  }

  const rows = filterAndSortCustomers(state.customerRows, filters);
  return {
    rows,
    total: state.customerTotal,
    isFilteredView: false
  };
}

function getFilteredPageRows() {
  return getVisibleRowsAndTotal().rows;
}

export function renderCustomerRows() {
  const body = byId("customers-table-body");
  const { rows: filtered, total, isFilteredView } = getVisibleRowsAndTotal();

  if (!filtered.length) {
    const message = state.customerTotal
      ? "No customers in this campaign match these filters."
      : "No customer records found for this campaign.";
    renderTableMessage(body, 5, message);
  } else {
    const rows = filtered.map((customer) => {
      const row = document.createElement("tr");
      const key = customerKey(customer);

      const checkCell = document.createElement("td");
      checkCell.className = "col-check";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = state.selectedCustomers.has(key);
      checkbox.setAttribute("aria-label", `Select customer ${customer.customer_id || customer.record_id || customer.rank}`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) {
          state.selectedCustomers.set(key, customer);
        } else {
          state.selectedCustomers.delete(key);
        }
        activeBulkRatio = null;
        renderBulkSelectDropdown(state.customerTotal);
        renderSelectionSummary();
      });
      checkCell.append(checkbox);

      const rankCell = document.createElement("td");
      rankCell.className = "col-num";
      rankCell.textContent = `#${formatNumber(customer.rank)}`;

      const idCell = document.createElement("td");
      idCell.textContent = customer.customer_id || customer.record_id || "—";

      const probCell = document.createElement("td");
      probCell.className = "col-num";
      probCell.textContent = `${Number(customer.subscription_probability_pct).toFixed(2)}%`;

      const priorityCell = document.createElement("td");
      const pill = document.createElement("span");
      const band = customer.priority_band || "—";
      pill.className = `priority-pill ${band.toLowerCase()}`;
      pill.textContent = band;
      priorityCell.append(pill);

      row.append(checkCell, rankCell, idCell, probCell, priorityCell);
      return row;
    });
    body.replaceChildren(...rows);
  }

  const first = total ? state.customerPage * CUSTOMER_PAGE_SIZE + 1 : 0;
  const last = Math.min((state.customerPage + 1) * CUSTOMER_PAGE_SIZE, total);
  const { query, priority, sortBy } = getActiveFilterState();
  const hasActiveFilter = query.trim() !== "" || priority !== "all" || sortBy !== "rank-asc";

  byId("customer-total").textContent = formatNumber(state.customerTotal);
  byId("customer-showing").textContent = `${formatNumber(filtered.length)} / ${formatNumber(isFilteredView ? total : state.customerRows.length)}`;
  byId("customer-page-stat").textContent = total
    ? `${state.customerPage + 1} / ${Math.ceil(total / CUSTOMER_PAGE_SIZE)}`
    : "—";

  if (!state.customerTotal) {
    byId("customer-page-label").textContent = "No customer data loaded";
  } else if (hasActiveFilter) {
    const unit = total === 1 ? "customer" : "customers";
    byId("customer-page-label").textContent = total
      ? `Showing ${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(total)} matching ${unit}`
      : `0 matching customers out of ${formatNumber(state.customerTotal)}`;
  } else {
    byId("customer-page-label").textContent =
      `Showing ${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(state.customerTotal)} customers`;
  }

  byId("customers-prev").disabled = state.customerLoading || state.customerPage === 0;
  byId("customers-next").disabled = state.customerLoading || last >= total;
  renderBulkSelectDropdown(total);
  renderSelectionSummary();
}

export async function loadCustomers(resetPage = false) {
  const campaign = getActiveCampaign();
  const body = byId("customers-table-body");
  const emptyCallout = byId("customers-empty-callout");

  if (!campaign) {
    state.customerRows = [];
    state.customerTotal = 0;
    activeBulkRatio = null;
    emptyCallout.hidden = false;
    byId("customers-campaign-label").textContent = "No campaign selected";
    renderPriorityIntelligence([]);
    renderCustomerRows();
    renderTableMessage(body, 5, "Select or upload a campaign before viewing its customers.");
    return;
  }

  emptyCallout.hidden = true;
  if (resetPage) state.customerPage = 0;
  state.customerLoading = true;
  byId("customers-campaign-label").textContent = campaignDisplayName(campaign);
  renderTableMessage(body, 5, "Loading ranked customers…");

  try {
    const [pageOutcome, allOutcome] = await Promise.allSettled([
      api.customers(campaign.id, CUSTOMER_PAGE_SIZE, state.customerPage * CUSTOMER_PAGE_SIZE),
      loadAllCampaignCustomers(campaign.id)
    ]);

    if (allOutcome.status === "fulfilled") {
      renderPriorityIntelligence(allOutcome.value);
    } else {
      renderPriorityIntelligence([]);
    }

    if (pageOutcome.status !== "fulfilled") {
      throw pageOutcome.reason;
    }

    const pageResult = pageOutcome.value;
    state.customerRows = Array.isArray(pageResult.customers) ? pageResult.customers : [];
    state.customerTotal = Number(pageResult.total_customers) || 0;
    const scopeEl = byId("customer-scope-note");
    if (scopeEl) {
      scopeEl.textContent = `Search, priority filter, and sorting apply across all ${formatNumber(state.customerTotal)} customers in this campaign.`;
    }
  } catch (error) {
    state.customerRows = [];
    state.customerTotal = 0;
    renderCustomerRows();
    renderTableMessage(body, 5, `Could not load customers: ${error.message}`);
    return;
  } finally {
    state.customerLoading = false;
  }

  renderCustomerRows();
  byId("customers-go-distribution").hidden = !(state.shortlistSource === "manual" && state.plannedCustomers.length > 0);
}

async function handleFilterOrSortChange() {
  state.customerPage = 0;
  activeBulkRatio = null;
  const campaign = getActiveCampaign();
  const filters = getActiveFilterState();
  if (
    campaign &&
    isCampaignWideMode(filters) &&
    (String(state.planCampaignId) !== String(campaign.id) || !state.planCustomers.length)
  ) {
    await loadAllCampaignCustomers(campaign.id);
  }
  renderCustomerRows();
}

export function initCustomers({ onNavigate } = {}) {
  if (typeof onNavigate === "function") onNavigateCallback = onNavigate;
  byId("customer-search").addEventListener("input", handleFilterOrSortChange);
  byId("priority-filter").addEventListener("change", handleFilterOrSortChange);
  byId("customer-sort").addEventListener("change", handleFilterOrSortChange);
  byId("refresh-customers").addEventListener("click", () => loadCustomers(false));

  const bulkSelect = byId("customer-bulk-select");
  if (bulkSelect) {
    bulkSelect.addEventListener("change", (event) => {
      if (!event.target.value) return;
      handleBulkSelect(Number(event.target.value));
    });
  }

  byId("select-page-customers").addEventListener("click", () => {
    const visible = getFilteredPageRows();
    visible.forEach((customer) => state.selectedCustomers.set(customerKey(customer), customer));
    activeBulkRatio = null;
    renderCustomerRows();
  });

  byId("clear-selected-customers").addEventListener("click", () => {
    state.selectedCustomers.clear();
    activeBulkRatio = null;
    renderCustomerRows();
  });

  byId("apply-customer-shortlist").addEventListener("click", async () => {
    const campaign = getActiveCampaign();
    if (!campaign) return;
    const selected = Array.from(state.selectedCustomers.values())
      .sort((a, b) => Number(a.rank) - Number(b.rank));
    if (!selected.length) return;

    const button = byId("apply-customer-shortlist");
    button.disabled = true;

    try {
      const workspace = await api.savePlan(campaign.id, {
        target_subscriptions: state.campaignPlan?.target_subscriptions || null,
        calling_capacity: state.campaignPlan?.calling_capacity || null,
        shortlist_source: "manual",
        record_ids: selected.map((c) => c.record_id)
      });
      applyWorkspaceData(campaign.id, workspace);
      byId("distribution-results").hidden = true;
      byId("distribution-empty-callout").hidden = state.plannedCustomers.length > 0;
      byId("distribution-status").textContent =
        `${formatNumber(state.plannedCustomers.length)} manually selected customers are saved in the active shortlist. You can now distribute them across employees.`;
      byId("customers-go-distribution").hidden = false;
      showToast(
        `Shortlist updated — ${formatNumber(state.plannedCustomers.length)} customers added to Distribution.`,
        {
          actionLabel: "View in Distribution →",
          onAction: () => onNavigateCallback("distribution"),
          duration: 3500
        }
      );
    } catch (error) {
      showToast(`Could not save shortlist: ${error.message}`);
    } finally {
      button.disabled = state.selectedCustomers.size === 0;
    }
  });

  byId("customers-go-distribution").addEventListener("click", () => {
    onNavigateCallback("distribution");
  });

  byId("customers-prev").addEventListener("click", () => {
    if (state.customerPage > 0) {
      state.customerPage -= 1;
      if (isCampaignWideMode(getActiveFilterState())) {
        renderCustomerRows();
      } else {
        loadCustomers(false);
      }
    }
  });

  byId("customers-next").addEventListener("click", () => {
    const { total, isFilteredView } = getVisibleRowsAndTotal();
    if ((state.customerPage + 1) * CUSTOMER_PAGE_SIZE < total) {
      state.customerPage += 1;
      if (isFilteredView) {
        renderCustomerRows();
      } else {
        loadCustomers(false);
      }
    }
  });
}
