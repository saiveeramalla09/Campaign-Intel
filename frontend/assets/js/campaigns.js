import { api } from "./api.js";
import { state, setSelectedCampaignId, resetDerivedCampaignData } from "./state.js";
import {
  byId,
  showToast,
  setStatus,
  formatDate,
  formatNumber,
  campaignDisplayName,
  renderTableMessage
} from "./ui.js";

const MAX_FILE_BYTES = 20 * 1024 * 1024;
let onCampaignSelectCallback = () => {};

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

export function selectCampaign(campaign) {
  if (!campaign) return;
  const switcher = byId("campaign-switcher");
  switcher.value = String(campaign.id);
  setSelectedCampaignId(campaign.id);
  renderSelectedCampaignSummary(campaign);
  renderSavedCampaigns();
}

export function renderSavedCampaigns() {
  const body = byId("saved-campaigns-body");
  if (!state.campaigns.length) {
    renderTableMessage(body, 6, "No saved campaigns yet. Upload a CSV above to create one.");
    return;
  }

  const rows = state.campaigns.map((campaign) => {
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
    button.addEventListener("click", () => {
      selectCampaign(campaign);
      resetDerivedCampaignData();
      onCampaignSelectCallback(campaign);
      showToast(`Working campaign set to ${campaignDisplayName(campaign)}.`);
    });

    actionCell.append(button);
    row.append(actionCell);
    return row;
  });

  body.replaceChildren(...rows);
}

export async function loadCampaigns() {
  const switcher = byId("campaign-switcher");
  const campaigns = await api.campaigns();
  state.campaigns = Array.isArray(campaigns) ? campaigns : [];
  const savedId = state.selectedCampaignId;
  switcher.replaceChildren();

  if (!state.campaigns.length) {
    switcher.add(new Option("No saved campaigns", ""));
    switcher.disabled = true;
    setSelectedCampaignId("");
    renderSelectedCampaignSummary(null);
  } else {
    state.campaigns.forEach((campaign) => {
      switcher.add(new Option(`${campaignDisplayName(campaign)} · #${campaign.id}`, String(campaign.id)));
    });
    const selected = state.campaigns.find((c) => String(c.id) === savedId) || state.campaigns[0];
    selectCampaign(selected);
    switcher.disabled = false;
  }

  renderSavedCampaigns();
}

export async function loadSystemStatus() {
  const [healthResult, modelResult] = await Promise.allSettled([api.health(), api.modelInfo()]);
  const connection = byId("connection-state");

  if (healthResult.status === "fulfilled") {
    const health = healthResult.value;
    setStatus("api-status", "Online", "good");
    setStatus("database-status", health.database || "Unknown", "good");
    setStatus("model-status", health.model_loaded ? "Loaded" : "Not loaded", health.model_loaded ? "good" : "bad");
    connection.classList.add("is-online");
    connection.classList.remove("is-offline");
    byId("connection-label").textContent = "API online";
  } else {
    setStatus("api-status", "Unavailable", "bad");
    setStatus("database-status", "Unknown", "bad");
    setStatus("model-status", "Unknown", "bad");
    connection.classList.add("is-offline");
    connection.classList.remove("is-online");
    byId("connection-label").textContent = "API offline";
    byId("status-message").textContent = healthResult.reason.message;
  }

  if (modelResult.status === "fulfilled") {
    const model = modelResult.value;
    byId("model-name").textContent = model.selected_model || "Model available";
    byId("model-version").textContent = `Version ${model.model_version || "—"}`;
    byId("model-status-detail").textContent = model.what_is_predicted || "Prediction metadata";
  } else {
    byId("model-name").textContent = "Metadata unavailable";
    byId("model-version").textContent = "—";
  }

  if (healthResult.status === "fulfilled" && modelResult.status === "fulfilled") {
    byId("status-message").textContent = "API, model metadata, and database status retrieved from the running backend.";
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

export function initCampaigns({ onCampaignSelect } = {}) {
  if (typeof onCampaignSelect === "function") {
    onCampaignSelectCallback = onCampaignSelect;
  }

  setupFileDrop();
  byId("campaign-upload-form").addEventListener("submit", handleUploadSubmit);
  byId("refresh-campaigns").addEventListener("click", async () => {
    try {
      await loadCampaigns();
      showToast("Campaign list refreshed.");
    } catch (error) {
      showToast(error.message);
    }
  });
}
