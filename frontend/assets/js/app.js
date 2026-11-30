import { API_BASE_URL } from "./api.js?v=10";
import { state, resetDerivedCampaignData } from "./state.js?v=10";
import { byId, showToast, campaignDisplayName, renderTableMessage } from "./ui.js?v=10";
import {
  initCampaigns,
  loadCampaigns,
  loadSystemStatus,
  selectCampaign,
  renderSelectedCampaignSummary
} from "./campaigns.js?v=10";
import { initDashboard, loadDashboard } from "./dashboard.js?v=10";
import { initCustomers, loadCustomers } from "./customers.js?v=10";
import { initPlanner, loadPlanData } from "./planner.js?v=10";
import { initDistribution, refreshDistributionView } from "./distribution.js?v=10";
import { initReview, loadReview, renderReviewCampaign, renderReviewHistory } from "./review.js?v=10";

const VIEW_META = {
  dashboard: {
    title: "Campaign command",
    description: "Monitor active campaign readiness, priority distribution, and next outreach actions."
  },
  campaigns: {
    title: "Campaign workspace",
    description: "Upload customer files, score term-deposit propensity, and prepare outreach plans."
  },
  plan: {
    title: "Campaign planning",
    description: "Set a subscription goal and test it against your team's available calling capacity."
  },
  customers: {
    title: "Customer intelligence",
    description: "Inspect the complete ranked customer list for the active campaign."
  },
  distribution: {
    title: "Workforce distribution",
    description: "Assign the planned contact shortlist across employees and prepare individual worklists."
  },
  review: {
    title: "Campaign review",
    description: "Inspect saved campaign history and evaluate the connected prediction model using its held-out test metrics."
  }
};

function showSection(section) {
  const target = VIEW_META[section] ? section : "dashboard";

  byId("dashboard-view").hidden = target !== "dashboard";
  byId("campaigns-view").hidden = target !== "campaigns";
  byId("plan-view").hidden = target !== "plan";
  byId("customers-view").hidden = target !== "customers";
  byId("distribution-view").hidden = target !== "distribution";
  byId("review-view").hidden = target !== "review";

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.classList.toggle("is-active", link.dataset.section === target);
  });

  byId("page-title").textContent = VIEW_META[target].title;
  byId("page-description").textContent = VIEW_META[target].description;

  if (target === "dashboard") loadDashboard();
  if (target === "customers") loadCustomers(true);
  if (target === "plan") loadPlanData();
  if (target === "distribution") refreshDistributionView();
  if (target === "review") loadReview();
}

function handleActiveCampaignChanged() {
  if (!byId("dashboard-view").hidden) loadDashboard();
  if (!byId("customers-view").hidden) loadCustomers(true);
  if (!byId("plan-view").hidden) loadPlanData();
  if (!byId("distribution-view").hidden) refreshDistributionView();
  if (!byId("review-view").hidden) {
    renderReviewCampaign();
    renderReviewHistory();
  }
}

function setupNavigation() {
  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const section = link.dataset.section;
      if (!VIEW_META[section]) {
        showToast(`${link.textContent.trim()} is not available.`);
        return;
      }
      showSection(section);
    });
  });

  byId("campaign-switcher").addEventListener("change", (event) => {
    const campaign = state.campaigns.find((item) => String(item.id) === event.target.value);
    if (!campaign) return;
    selectCampaign(campaign);
    resetDerivedCampaignData();
    handleActiveCampaignChanged();
    showToast(`Working campaign set to ${campaignDisplayName(campaign)}.`);
  });
}

async function init() {
  byId("today-label").textContent = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(new Date());
  byId("footer-api").textContent = `API: ${API_BASE_URL}`;

  setupNavigation();
  initDashboard({ onNavigate: showSection, onCampaignSelect: handleActiveCampaignChanged });
  initCampaigns({ onCampaignSelect: handleActiveCampaignChanged });
  initCustomers();
  initPlanner();
  initDistribution();
  initReview({ onCampaignSelect: handleActiveCampaignChanged });

  await loadSystemStatus();

  try {
    await loadCampaigns();
  } catch (error) {
    const switcher = byId("campaign-switcher");
    switcher.replaceChildren(new Option("Campaigns unavailable", ""));
    switcher.disabled = true;
    renderSelectedCampaignSummary(null);
    renderTableMessage(byId("saved-campaigns-body"), 5, error.message);
    showToast(error.message);
  }

  showSection("dashboard");
}

init();
