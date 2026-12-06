# CampaignIntel Frontend

Single-page vanilla HTML, CSS, and ES module frontend for the CampaignIntel FastAPI backend.

## Structure

- `index.html` — Shared application shell and all six workspace views (`Dashboard`, `Campaigns`, `Plan`, `Customers`, `Distribution`, `Review`).
- `assets/css/tokens.css` — Design tokens (colors, typography, 4px spacing scale, radii, motion).
- `assets/css/app.css` — Shared components, layout shell, view styles, and responsive breakpoints.
- `assets/js/api.js` — FastAPI HTTP client (`http://127.0.0.1:8000`).
- `assets/js/state.js` — Shared workspace state, `/workspace` hydration, and `localStorage` campaign selection.
- `assets/js/ui.js` — DOM, formatting, and toast notification helpers.
- `assets/js/campaigns.js` — System status, CSV upload, and saved campaign list.
- `assets/js/customers.js` — Paginated ranked customer table and page-level search/priority filters.
- `assets/js/planner.js` — Goal-first contact planning calculations and capacity comparison.
- `assets/js/distribution.js` — Round-robin employee allocation and per-employee CSV export.
- `assets/js/review.js` — Saved campaign history and `/model-info` evaluation metrics.
- `assets/js/app.js` — Entry point, navigation, and campaign switcher wiring.

## Run

1. Start the FastAPI backend at `http://127.0.0.1:8000`:
   ```bash
   cd backend/app
   ../.venv/bin/python -m uvicorn main:app --host 127.0.0.1 --port 8000
   ```
2. Serve `frontend/` over HTTP on port `5500` (e.g. VS Code Live Server or `python3 -m http.server 5500 --directory frontend`).
3. Open `http://127.0.0.1:5500/index.html`.
