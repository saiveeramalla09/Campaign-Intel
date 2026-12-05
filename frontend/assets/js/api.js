/**
 * api.js - HTTP fetch wrapper and backend endpoint methods (shared across all views).
 */
const API_BASE_URL = ["127.0.0.1", "localhost"].includes(window.location.hostname)
  ? "http://127.0.0.1:8000"
  : "https://campaign-intel-td88.onrender.com";

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, options);
  } catch {
    throw new Error(`Cannot reach the API. Check that FastAPI is running at ${API_BASE_URL}.`);
  }

  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const detail = typeof body === "object" && body !== null ? body.detail : null;
    let message;
    if (detail && typeof detail === "object") {
      message = detail.message || "The backend rejected the request.";
      if (Array.isArray(detail.missing_columns) && detail.missing_columns.length) {
        message += `\nMissing required columns: ${detail.missing_columns.join(", ")}`;
      }
      if (detail.rows_by_column && typeof detail.rows_by_column === "object") {
        message += `\nInvalid values (CSV row numbers): ${JSON.stringify(detail.rows_by_column)}`;
      }
      if (detail.allowed_ranges) message += `\nAllowed ranges: ${JSON.stringify(detail.allowed_ranges)}`;
    } else {
      message = detail || body?.message || body;
    }
    if (typeof message !== "string") message = JSON.stringify(message, null, 2);
    throw new Error(message || `Request failed (${response.status})`);
  }
  return body;
}

export const api = {
  health: () => request("/health"),
  modelInfo: () => request("/model-info"),
  campaigns: () => request("/campaigns"),
  campaign: (campaignId) => request(`/campaigns/${encodeURIComponent(campaignId)}`),
  workspace: (campaignId) => request(`/campaigns/${encodeURIComponent(campaignId)}/workspace`),
  savePlan: (campaignId, payload) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/plan`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }),
  addEmployee: (campaignId, name) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/employees`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    }),
  renameEmployee: (campaignId, employeeId, name) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/employees/${encodeURIComponent(employeeId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name })
    }),
  deleteEmployee: (campaignId, employeeId) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/employees/${encodeURIComponent(employeeId)}`, {
      method: "DELETE"
    }),
  allocateDistribution: (campaignId) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/distribution/allocate`, {
      method: "POST"
    }),
  customers: (campaignId, limit = 50, offset = 0) =>
    request(`/campaigns/${encodeURIComponent(campaignId)}/customers?limit=${limit}&offset=${offset}`),
  uploadCampaign: (formData) => request("/predict-csv", { method: "POST", body: formData }),
  deleteCampaign: (campaignId) => request(`/campaigns/${encodeURIComponent(campaignId)}`, { method: "DELETE" })
};

export { API_BASE_URL };
