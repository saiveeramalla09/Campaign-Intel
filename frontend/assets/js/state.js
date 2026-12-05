import { api } from "./api.js?v=22";

/**
 * Shared frontend state for CampaignIntel.
 * Keeps campaign selection, customer pagination, contact planning,
 * and workforce distribution synchronized across views.
 */

export const STORAGE_KEY = "campaignintel.selectedCampaignId";
export const CUSTOMER_PAGE_SIZE = 50;

export const state = {
  campaigns: [],
  selectedCampaignId: localStorage.getItem(STORAGE_KEY) || "",
  customerPage: 0,
  customerRows: [],
  customerTotal: 0,
  customerLoading: false,
  planCustomers: [],
  planCampaignId: null,
  planLoading: false,
  workspaceCampaignId: null,
  campaignPlan: null,
  plannedCustomers: [],
  shortlistSource: null,
  employees: [],
  employeeAssignments: [],
  selectedCustomers: new Map()
};

export function getActiveCampaign() {
  return state.campaigns.find((campaign) => String(campaign.id) === String(state.selectedCampaignId)) || null;
}

export function setSelectedCampaignId(campaignId) {
  state.selectedCampaignId = campaignId ? String(campaignId) : "";
  if (state.selectedCampaignId) {
    localStorage.setItem(STORAGE_KEY, state.selectedCampaignId);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
}

export function resetDerivedCampaignData() {
  state.customerPage = 0;
  state.planCampaignId = null;
  state.planCustomers = [];
  state.workspaceCampaignId = null;
  state.campaignPlan = null;
  state.plannedCustomers = [];
  state.shortlistSource = null;
  state.employees = [];
  state.employeeAssignments = [];
  state.selectedCustomers.clear();
}

export function applyWorkspaceData(campaignId, workspace) {
  const data = workspace || {};
  state.workspaceCampaignId = campaignId;
  state.campaignPlan = data.plan || null;
  state.plannedCustomers = Array.isArray(data.shortlist_customers) ? data.shortlist_customers : [];
  state.shortlistSource = data.plan?.shortlist_source || (state.plannedCustomers.length ? "plan" : null);
  state.employees = Array.isArray(data.employees) ? data.employees : [];
  state.employeeAssignments = Array.isArray(data.assignments)
    ? data.assignments.map((item) => ({
      employee_id: item.employee_id,
      name: item.name,
      display_order: item.display_order,
      customers: Array.isArray(item.customers) ? item.customers : [],
      counts: item.counts || { P1: 0, P2: 0, P3: 0, P4: 0 },
      expectedSubscriptions: Number(item.expected_subscriptions) || 0
    }))
    : [];

  state.selectedCustomers.clear();
  if (state.shortlistSource === "manual") {
    state.plannedCustomers.forEach((customer) => {
      const key = customer.record_id || `rank-${customer.rank}`;
      state.selectedCustomers.set(key, customer);
    });
  }
}

export async function loadCampaignWorkspace(campaignId, { force = false } = {}) {
  if (!campaignId) return null;
  if (!force && String(state.workspaceCampaignId) === String(campaignId)) {
    return null;
  }
  const workspace = await api.workspace(campaignId);
  if (String(state.selectedCampaignId) === String(campaignId)) {
    applyWorkspaceData(campaignId, workspace);
  }
  return workspace;
}

/**
 * Fetch and cache all ranked customers for a campaign (used by Dashboard and Plan).
 */
export async function loadAllCampaignCustomers(campaignId) {
  if (state.planCampaignId === campaignId && state.planCustomers.length) {
    return state.planCustomers;
  }

  const pageSize = 1000;
  const first = await api.customers(campaignId, pageSize, 0);
  const total = Number(first.total_customers) || 0;
  const rows = Array.isArray(first.customers) ? [...first.customers] : [];
  const offsets = [];
  for (let offset = pageSize; offset < total; offset += pageSize) {
    offsets.push(offset);
  }

  for (let i = 0; i < offsets.length; i += 5) {
    const batch = offsets.slice(i, i + 5);
    const pages = await Promise.all(batch.map((offset) => api.customers(campaignId, pageSize, offset)));
    pages.forEach((page) => {
      if (Array.isArray(page.customers)) rows.push(...page.customers);
    });
  }

  if (String(state.selectedCampaignId) !== String(campaignId)) return [];

  state.planCustomers = rows.sort((a, b) => Number(a.rank) - Number(b.rank));
  state.planCampaignId = campaignId;
  return state.planCustomers;
}
