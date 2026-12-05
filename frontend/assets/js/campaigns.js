/**
 * campaigns.js - CSV upload, system status check, and campaign dropdown (Campaigns view & navbar).
 */
import { api } from "./api.js?v=22";
import { state, setSelectedCampaignId, resetDerivedCampaignData } from "./state.js?v=22";
import {
  byId,
  showToast,
  setStatus,
  formatDate,
  formatNumber,
  campaignDisplayName
} from "./ui.js?v=22";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
let onCampaignSelectCallback = () => {};
let onNavigateCallback = () => {};

export function renderSelectedCampaignSummary(campaign) {
  byId("selected-campaign-name").textContent = campaignDisplayName(campaign);
  byId("selected-campaign-count").textContent = campaign
    ? `${formatNumber(campaign.total_customers)} customers`
    : "— customers";
  byId("selected-campaign-id").textContent = campaign ? `#${campaign.id}` : "—";
  byId("selected-campaign-date").textContent = campaign ? formatDate(campaign.uploaded_at) : "—";
  byId("selected-campaign-model").textContent = campaign?.model_version || "—";
  byId("campaign-empty-note").hidden = Boolean(campaign);
}

function closeCampaignMenu() {
  const trigger = byId("campaign-switcher");
  const menu = byId("campaign-switcher-menu");
  if (trigger) trigger.setAttribute("aria-expanded", "false");
  if (menu) menu.hidden = true;
}

function renderCampaignDropdownMenu() {
  const menu = byId("campaign-switcher-menu");
  if (!menu) return;

  const items = state.campaigns.map((campaign) => {
    const isActive = String(campaign.id) === String(state.selectedCampaignId);
    const option = document.createElement("button");
    option.type = "button";
    option.role = "option";
    option.className = isActive ? "campaign-option is-active" : "campaign-option";
    option.setAttribute("aria-selected", String(isActive));

    const label = document.createElement("span");
    label.textContent = campaignDisplayName(campaign);
    option.append(label);

    if (isActive) {
      const check = document.createElement("span");
      check.className = "campaign-option-check";
      check.setAttribute("aria-hidden", "true");
      check.textContent = "✓";
      option.append(check);
    }

    option.addEventListener("click", async () => {
      closeCampaignMenu();
      if (String(campaign.id) === String(state.selectedCampaignId)) return;
      selectCampaign(campaign);
      resetDerivedCampaignData();
      await onCampaignSelectCallback(campaign);
      showToast(`Working campaign set to ${campaignDisplayName(campaign)}.`);
    });

    return option;
  });

  menu.replaceChildren(...items);
}

export function selectCampaign(campaign) {
  if (!campaign) return;
  const nameEl = byId("campaign-switcher-name");
  if (nameEl) nameEl.textContent = campaignDisplayName(campaign);
  setSelectedCampaignId(campaign.id);
  renderCampaignDropdownMenu();
  renderSelectedCampaignSummary(campaign);
}

export async function loadCampaigns() {
  const switcher = byId("campaign-switcher");
  const nameEl = byId("campaign-switcher-name");
  const menu = byId("campaign-switcher-menu");
  const campaigns = await api.campaigns();
  state.campaigns = Array.isArray(campaigns) ? campaigns : [];
  const savedId = state.selectedCampaignId;

  if (!state.campaigns.length) {
    if (nameEl) nameEl.textContent = "No saved campaigns";
    if (menu) menu.replaceChildren();
    switcher.disabled = true;
    closeCampaignMenu();
    setSelectedCampaignId("");
    renderSelectedCampaignSummary(null);
  } else {
    const selected = state.campaigns.find((c) => String(c.id) === savedId) || state.campaigns[0];
    switcher.disabled = false;
    selectCampaign(selected);
  }
}

export async function loadSystemStatus() {
  const [healthResult, modelResult] = await Promise.allSettled([api.health(), api.modelInfo()]);
  const connection = byId("connection-state");

  if (healthResult.status === "fulfilled") {
    const health = healthResult.value;
    setStatus("api-status", "Online", "good");
    setStatus("database-status", health.database || "Unknown", "good");
    setStatus("model-status", health.model_loaded ? "Loaded" : "Not loaded", health.model_loaded ? "good" : "bad");
    connection.hidden = true;
    connection.classList.add("is-online");
    connection.classList.remove("is-offline");
    byId("connection-label").textContent = "Service online";
  } else {
    setStatus("api-status", "Unavailable", "bad");
    setStatus("database-status", "Unknown", "bad");
    setStatus("model-status", "Unknown", "bad");
    connection.hidden = false;
    connection.classList.add("is-offline");
    connection.classList.remove("is-online");
    byId("connection-label").textContent = "Service offline";
    byId("status-message").textContent = healthResult.reason.message;
  }

  if (modelResult.status === "fulfilled") {
    const model = modelResult.value;
    byId("model-status-detail").textContent = `${model.selected_model || "Model"} (${model.model_version || "—"}) · ${model.what_is_predicted || "Prediction metadata"}`;
  }

  if (healthResult.status === "fulfilled" && modelResult.status === "fulfilled") {
    byId("status-message").textContent = "Backend, model, and MySQL database connected.";
  }
}

function setUploadFeedback(message, kind = "error") {
  const feedback = byId("upload-feedback");
  feedback.textContent = message;
  feedback.hidden = false;
  feedback.classList.toggle("is-success", kind === "success");
}

function displaySelectedFile(file) {
  if (!file) {
    byId("file-prompt").textContent = "Choose a CSV file or drag it here";
    byId("file-selection").textContent = "No file selected.";
    return;
  }
  byId("file-prompt").textContent = file.name;
  byId("file-selection").textContent = `${file.name} · ${(file.size / (1024 * 1024)).toFixed(2)} MB`;
}

function showUploadResult(result) {
  const panel = byId("upload-result");
  const metrics = byId("result-metrics");
  const warnings = byId("result-warnings");

  const expectedRate = Number(result.expected_subscription_rate_top_n) * 100;
  const items = [
    ["Customers processed", formatNumber(result.total_customers)],
    ["Customers shortlisted", formatNumber(result.returned_top_n)],
    ["Expected subscriptions", formatNumber(result.expected_subscriptions_top_n, 2)],
    ["Shortlist expected rate", Number.isFinite(expectedRate) ? `${expectedRate.toFixed(2)}%` : "—"]
  ];

  metrics.replaceChildren(
    ...items.map(([label, value]) => {
      const card = document.createElement("div");
      card.className = "stat-card";
      const caption = document.createElement("span");
      caption.textContent = label;
      const number = document.createElement("strong");
      number.textContent = value;
      card.append(caption, number);
      return card;
    })
  );

  const warningItems = (Array.isArray(result.warnings) ? result.warnings : []).map((warning) => {
    const item = document.createElement("div");
    item.className = "warning-item";
    item.textContent = warning;
    return item;
  });

  if (!warningItems.length) {
    const note = document.createElement("p");
    note.className = "field-help";
    note.textContent = "No additional upload warnings were returned by the backend.";
    warnings.replaceChildren(note);
  } else {
    warnings.replaceChildren(...warningItems);
  }

  byId("result-title").textContent = result.filename ? `${result.filename} processed` : "Campaign created";
  panel.hidden = false;
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function handleUploadSubmit(event) {
  event.preventDefault();
  const file = byId("csv-file").files[0];
  const name = byId("campaign-name").value.trim();
  const topN = Number(byId("top-n").value);

  byId("upload-feedback").hidden = true;
  byId("upload-result").hidden = true;

  if (!file) return setUploadFeedback("Choose a CSV file before running the prediction.");
  if (!file.name.toLowerCase().endsWith(".csv")) return setUploadFeedback("The selected file must have a .csv extension.");
  if (file.size === 0) return setUploadFeedback("The selected file is empty.");
  if (file.size > MAX_FILE_BYTES) return setUploadFeedback("The selected file is larger than the 20 MB limit.");
  if (!Number.isInteger(topN) || topN < 1 || topN > 50000) {
    return setUploadFeedback("Shortlist size must be a whole number between 1 and 50,000.");
  }

  const formData = new FormData();
  formData.append("file", file);
  formData.append("top_n", String(topN));
  formData.append("campaign_name", name);

  const button = byId("upload-submit");
  const label = button.querySelector("span:first-child");
  button.disabled = true;
  label.textContent = "Validating and predicting…";

  try {
    const result = await api.uploadCampaign(formData);
    setUploadFeedback(`Campaign #${result.campaign_id} was saved successfully.`, "success");
    showUploadResult(result);

    try {
      await loadCampaigns();
      const created = state.campaigns.find((c) => String(c.id) === String(result.campaign_id));
      if (created) {
        selectCampaign(created);
        resetDerivedCampaignData();
        onCampaignSelectCallback(created);
      }
    } catch (refreshError) {
      showToast(`Campaign saved, but the list could not refresh: ${refreshError.message}`);
    }

    showToast("Prediction completed and campaign saved.");
  } catch (error) {
    setUploadFeedback(error.message);
  } finally {
    button.disabled = false;
    label.textContent = "Run campaign prediction";
  }
}

function setupFileDrop() {
  const input = byId("csv-file");
  const zone = byId("drop-zone");

  input.addEventListener("change", () => displaySelectedFile(input.files[0]));

  ["dragenter", "dragover"].forEach((eventName) => {
    zone.addEventListener(eventName, (event) => {
      event.preventDefault();
      zone.classList.add("is-dragging");
    });
  });

  ["dragleave", "drop"].forEach((eventName) => {
    zone.addEventListener(eventName, (event) => {
      event.preventDefault();
      zone.classList.remove("is-dragging");
    });
  });

  zone.addEventListener("drop", (event) => {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    displaySelectedFile(file);
  });

  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });
}

export function initCampaigns({ onCampaignSelect, onNavigate } = {}) {
  if (typeof onCampaignSelect === "function") {
    onCampaignSelectCallback = onCampaignSelect;
  }
  if (typeof onNavigate === "function") {
    onNavigateCallback = onNavigate;
  }

  setupFileDrop();
  byId("campaign-upload-form").addEventListener("submit", handleUploadSubmit);
  byId("upload-go-plan").addEventListener("click", () => onNavigateCallback("plan"));
}
