/**
 * Shared DOM, formatting, and notification helpers.
 */

let toastTimer;

export const byId = (id) => document.getElementById(id);

export function showToast(message) {
  const toast = byId("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 3200);
}

export function setStatus(id, text, level) {
  const element = byId(id);
  if (!element) return;
  element.textContent = text;
  element.classList.remove("is-good", "is-bad");
  if (level === "good") element.classList.add("is-good");
  if (level === "bad") element.classList.add("is-bad");
}

export function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(date);
}

export function formatNumber(value, maximumFractionDigits = 0) {
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString("en-IN", { maximumFractionDigits })
    : "—";
}

export function probabilityOf(customer) {
  const raw = Number(customer.subscription_probability);
  if (Number.isFinite(raw)) return Math.max(0, Math.min(1, raw));
  const pct = Number(customer.subscription_probability_pct);
  return Number.isFinite(pct) ? Math.max(0, Math.min(1, pct / 100)) : 0;
}

export function campaignDisplayName(campaign) {
  if (!campaign) return "No campaign selected";
  return campaign.name || campaign.filename || `Campaign #${campaign.id}`;
}

export function renderTableMessage(tbody, colSpan, message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = colSpan;
  cell.className = "table-state";
  cell.textContent = message;
  row.append(cell);
  tbody.replaceChildren(row);
}
