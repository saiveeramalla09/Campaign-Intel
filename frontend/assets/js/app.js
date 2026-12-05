import { API_BASE_URL } from "./api.js?v=22";
import { state, getActiveCampaign, resetDerivedCampaignData, loadCampaignWorkspace } from "./state.js?v=22";
import { byId, showToast, campaignDisplayName, renderTableMessage } from "./ui.js?v=22";
import {
  initCampaigns,
  loadCampaigns,
  loadSystemStatus,
  selectCampaign,
  renderSelectedCampaignSummary
} from "./campaigns.js?v=22";
import { initDashboard, loadDashboard } from "./dashboard.js?v=22";
import { initCustomers, loadCustomers } from "./customers.js?v=22";
import { initPlanner, loadPlanData } from "./planner.js?v=22";
import { initDistribution, refreshDistributionView } from "./distribution.js?v=22";
import { initReview, loadReview, renderReviewCampaign, renderReviewHistory } from "./review.js?v=22";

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

async function ensureActiveWorkspaceLoaded({ force = false } = {}) {
  const campaign = getActiveCampaign();
  if (!campaign) return;
  try {
    await loadCampaignWorkspace(campaign.id, { force });
  } catch (error) {
    showToast(`Could not load saved campaign workspace: ${error.message}`);
  }
}

async function showSection(section) {
  const target = VIEW_META[section] ? section : "dashboard";
  const viewIds = {
    dashboard: "dashboard-view",
    campaigns: "campaigns-view",
    plan: "plan-view",
    customers: "customers-view",
    distribution: "distribution-view",
    review: "review-view"
  };

  Object.entries(viewIds).forEach(([key, id]) => {
    const el = byId(id);
    const isActive = key === target;
    el.hidden = !isActive;
    el.classList.remove("view-entering");
    if (isActive) {
      // Trigger a clean 180ms fade-in whenever a tab becomes active
      void el.offsetWidth;
      el.classList.add("view-entering");
    }
  });

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.classList.toggle("is-active", link.dataset.section === target);
  });

  byId("dash-new-campaign-btn").hidden = target !== "dashboard";
  byId("plan-go-customers-btn").hidden = target !== "plan";
  byId("page-title").textContent = VIEW_META[target].title;
  byId("page-description").textContent = VIEW_META[target].description;

  window.scrollTo({ top: 0, behavior: "smooth" });
  await ensureActiveWorkspaceLoaded();

  if (target === "dashboard") loadDashboard();
  if (target === "customers") loadCustomers(true);
  if (target === "plan") loadPlanData();
  if (target === "distribution") refreshDistributionView();
  if (target === "review") loadReview();
}

async function handleActiveCampaignChanged() {
  await ensureActiveWorkspaceLoaded({ force: true });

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

  const dropdown = byId("campaign-dropdown");
  const switcher = byId("campaign-switcher");
  const menu = byId("campaign-switcher-menu");

  switcher.addEventListener("click", () => {
    if (switcher.disabled) return;
    const isOpen = !menu.hidden;
    menu.hidden = isOpen;
    switcher.setAttribute("aria-expanded", String(!isOpen));
  });

  document.addEventListener("click", (event) => {
    if (!dropdown.contains(event.target)) {
      menu.hidden = true;
      switcher.setAttribute("aria-expanded", "false");
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      menu.hidden = true;
      switcher.setAttribute("aria-expanded", "false");
    }
  });
}

async function init() {
  byId("today-label").textContent = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(new Date());

  setupNavigation();
  byId("dash-new-campaign-btn").addEventListener("click", () => showSection("campaigns"));
  byId("plan-go-customers-btn").addEventListener("click", () => showSection("customers"));
  initDashboard({ onNavigate: showSection, onCampaignSelect: handleActiveCampaignChanged });
  initCampaigns({ onCampaignSelect: handleActiveCampaignChanged, onNavigate: showSection });
  initCustomers({ onNavigate: showSection });
  initPlanner();
  initDistribution({ onNavigate: showSection });
  initReview({ onCampaignSelect: handleActiveCampaignChanged });

  await loadSystemStatus();

  try {
    await loadCampaigns();
    await ensureActiveWorkspaceLoaded({ force: true });
  } catch (error) {
    const switcher = byId("campaign-switcher");
    byId("campaign-switcher-name").textContent = "Campaigns unavailable";
    switcher.disabled = true;
    renderSelectedCampaignSummary(null);
    renderTableMessage(byId("dash-recent-body"), 6, error.message);
    showToast(error.message);
  }

  showSection("dashboard");
}

init();
