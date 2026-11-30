import { api } from "./api.js";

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
  plannedCustomers: [],
  shortlistSource: null,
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
  state.plannedCustomers = [];
  state.shortlistSource = null;
  state.employeeAssignments = [];
  state.selectedCustomers.clear();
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

  state.planCustomers = rows.sort((a, b) => Number(a.rank) - Number(b.rank));
  state.planCampaignId = campaignId;
  return state.planCustomers;
}
