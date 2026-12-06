/**
 * Shared DOM, formatting, and notification helpers.
 */

let toastTimer;

export const byId = (id) => document.getElementById(id);

function hideToast() {
  const toast = byId("toast");
  if (!toast) return;
  window.clearTimeout(toastTimer);
  toast.classList.remove("is-visible");
  toast.hidden = true;
}

export function showToast(message, { actionLabel = "", onAction = null, duration = 3500 } = {}) {
  const toast = byId("toast");
  const msgEl = byId("toast-message");
  const actionBtn = byId("toast-action");
  const closeBtn = byId("toast-close");
  if (!toast || !msgEl) return;

  msgEl.textContent = message;

  if (actionBtn) {
    if (actionLabel && typeof onAction === "function") {
      actionBtn.textContent = actionLabel;
      actionBtn.hidden = false;
      actionBtn.onclick = () => {
        hideToast();
        onAction();
      };
    } else {
      actionBtn.hidden = true;
      actionBtn.onclick = null;
    }
  }

  if (closeBtn) {
    closeBtn.onclick = () => hideToast();
  }

  toast.hidden = false;
  // Force layout so the slide/fade transition runs cleanly
  void toast.offsetWidth;
  toast.classList.add("is-visible");

  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
    window.setTimeout(() => {
      if (!toast.classList.contains("is-visible")) {
        toast.hidden = true;
      }
    }, 220);
  }, duration);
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
