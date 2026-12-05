# CampaignIntel

**Banking Campaign Intelligence & Decision-Support System**

CampaignIntel is a full-stack web application for banking marketing teams. Managers upload customer CSV files, score term-deposit subscription probabilities using a calibrated machine-learning model, prioritize customers into `P1–P4` bands, size outreach plans against calling capacity, assign leads round-robin across employees, and review campaign progress.

---

## Implemented Features

- **Dashboard**: Active campaign readiness summary, `P1–P4` distribution with shortlisted counts, workflow progress tracker, and saved campaign management (including in-place deletion).
- **Campaigns**: Drag-and-drop CSV upload (`,` or `;`, up to `20 MB` / `50,000` rows), feature & range validation, and automatic ranking into `P1–P4` priority bands.
- **Plan**: Goal-based contact volume calculator comparing required contacts against calling capacity, plus top-10 shortlist preview and persistent shortlist saving.
- **Customers**: Paginated customer table (`50` rows per page), page-level search/priority filters and sorting, full-campaign bulk range selector (`25%`, `50%`, `75%`, `All`), and manual shortlist saving.
- **Distribution**: Persistent campaign employee roster (add, rename, remove), deterministic round-robin customer allocation, per-employee worklist viewer, and on-demand UTF-8 CSV exports.
- **Review**: Manager-focused overview (`Target subscriptions`, `Expected subscriptions`, `Planned customers`, `Calling capacity`), target progress bar, interactive cumulative planning curve, `P1–P4` prioritization chart, employee workload chart, campaign history, and a collapsed offline model evaluation section.

---

## Tech Stack

- **Frontend**: HTML5, CSS3, Vanilla JavaScript (ES Modules, `fetch`), Chart.js
- **Backend**: Python 3.12, FastAPI, Uvicorn, Pandas, Pydantic
- **Machine Learning**: `scikit-learn==1.9.0` (`RandomForestClassifier` + isotonic `CalibratedClassifierCV`), Joblib
- **Database**: MySQL (compatible with TiDB Cloud MySQL for deployment) via SQLAlchemy Core + PyMySQL

---

## How to Run Locally

1. Copy `.env.example` to `.env` and fill in your MySQL / TiDB Cloud connection string (`DATABASE_URL`, `DB_SSL`, `ALLOWED_ORIGINS`, `TEST_DATABASE_URL`).
2. Install Python dependencies (first time):
   ```bash
   python3.12 -m venv backend/.venv
   backend/.venv/bin/pip install -r backend/requirements.txt
   ```
3. Start both backend (`http://127.0.0.1:8000`) and frontend (`http://127.0.0.1:5500`) in one command:
   ```bash
   make dev
   ```
   *(Or run `make backend` and `make frontend` in separate terminals.)*
4. Open `http://127.0.0.1:5500/index.html` in your browser.

---

## How to Run Tests

Run the 47 automated API & database integration tests (`A1`–`F10`) against `TEST_DATABASE_URL`:

```bash
make test
```

*(If `.env` sets `DB_SSL=true` for TiDB Cloud while `TEST_DATABASE_URL` points to local MySQL on `127.0.0.1` without matching TLS certificates, run `DB_SSL=false make test`.)*

---

## Folder Structure

```text
.
├── .env.example                    # Environment variable placeholders
├── .gitignore                      # Git ignore rules
├── Makefile & dev.sh               # Short dev/test commands
├── README.md                       # Project overview (this file)
├── ML/                             # Model training script (FinalRandomForest.py) & dataset
├── artifacts/                      # Sample CSV fixtures used by backend tests
├── backend/
│   ├── requirements.txt            # Python dependencies
│   ├── app/
│   │   ├── main.py                 # FastAPI app, CSV validation, ML scoring, routes
│   │   ├── database.py             # SQLAlchemy Core schema & MySQL transactions
│   │   └── artifacts/              # Production model pipeline, metadata & profile
│   └── tests/
│       └── test_api.py             # 47 API & database integration tests
├── docs/
│   └── CODE_WALKTHROUGH.md         # Step-by-step team code walkthrough
└── frontend/
    ├── index.html                  # Single-page application shell (6 views)
    └── assets/
        ├── css/                    # tokens.css & app.css
        ├── js/                     # api, app, campaigns, customers, dashboard, distribution, planner, review, reviewCharts, state, ui
        └── vendor/                 # Local Chart.js bundle
```

---

## Current Limitations

- **No actual call outcome tracking**: The backend does not record whether contacted customers answered or subscribed, so Review shows probability-based estimates rather than live conversion outcomes.
- **Page-scoped customer search & filtering**: On Customers, search, priority filter, and sorting apply to the currently loaded `50`-record page.
- **No user authentication**: Designed as a single-workspace local/demo application without login or role-based access control.
