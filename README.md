# Bank Campaign Intelligence - ML API (FastAPI)

Upload a customer CSV -> the saved model gives every customer a **probability of subscribing to a term deposit** -> customers are ranked -> the result is **saved in a database** so later features (planner, reason cards, timing, live forecast) can use it.

It predicts **subscription**, not whether a customer answers the phone. Probabilities are estimates, not guarantees.

## Files

```text
bank_campaign_fastapi/
├── main.py              the API (read this first)
├── database.py          everything that talks to the database (plain SQL)
├── test_api.py          checks everything without starting a server
├── requirements.txt     exact versions (scikit-learn must match the model)
├── .gitignore  .python-version
└── artifacts/
    ├── model_pipeline.joblib            preprocessing + calibrated model
    ├── model_metadata.json              version, features, positive class
    ├── training_profile.json            categories the model saw in training
    ├── sample_campaign.csv              10 test customers
    └── sample_expected_predictions.csv  probabilities the notebook gave for them
```
`campaigns.db` appears next to `main.py` the first time you run it (local SQLite database).

## 1. Setup

**Python 3.11 or newer** (the model needs scikit-learn 1.9.0, which does not install on Python 3.9).

```bash
cd bank_campaign_fastapi
python3.12 -m venv .venv          # or python3.13; delete any old .venv first
source .venv/bin/activate
pip install -r requirements.txt
```

## 2. Test, then run

```bash
python test_api.py                # should end with: ALL TESTS PASSED
uvicorn main:app --reload
```

Open http://127.0.0.1:8000/docs, try `POST /predict-csv` with `artifacts/sample_campaign.csv`, then `GET /campaigns`.

## 3. Endpoints

| Endpoint | What it does |
|---|---|
| `GET /health` | server up, model version, scikit-learn version, which database |
| `GET /model-info` | model name, features, metrics |
| `POST /predict-csv` | form fields: `file`, `top_n` (default 20), `campaign_name` (optional). Scores, ranks, **saves**, returns `campaign_id` |
| `GET /campaigns` | all saved campaigns, newest first |
| `GET /campaigns/{id}` | one campaign |
| `GET /campaigns/{id}/customers?limit=50&offset=0` | a page of ranked customers (rank 1 first) |
| `DELETE /campaigns/{id}` | delete a campaign and its customers |

Each customer: `rank`, `record_id`, `customer_id`, `subscription_probability` (0 to 1), `subscription_probability_pct`, `priority_band`.
`expected_subscriptions_top_n` = sum of the top-N probabilities; the rate = that sum divided by N.
Customers with the same probability always get the same `priority_band`.

## 4. CSV rules

| Situation | What happens |
|---|---|
| Required column missing | **422**, lists the missing columns |
| Text in a number column (`age = forty`) | **422**, lists the CSV row numbers |
| Number outside the allowed range (`age = -5`) | **422**, lists the CSV row numbers |
| Extra columns (`duration`, `campaign`, ...) | ignored, mentioned in `warnings` |
| `y` or `actual_outcome` column | NOT used to predict; stored only for the replay demo (step 5) |
| `customer_id` column | kept in the output, never given to the model |
| Category the model never saw | prediction works, `warnings` explains it |
| Blank cell | filled by the model's preprocessing, `warnings` mentions it |
| Empty file / header only / not `.csv` | **400** |
| Over 20 MB or 50,000 rows | **413** |
| Any rejected upload | nothing is saved |

Required columns: `age, balance, day, pdays, previous, job, marital, education, default, housing, loan, contact, month, poutcome`

## 5. Database (MySQL)

CampaignIntel uses **MySQL** via SQLAlchemy Core + PyMySQL. Configure the connection with `DATABASE_URL` in `.env` (see `.env.example`):

```bash
DATABASE_URL="mysql+pymysql://campaignintel_user:your_password@127.0.0.1:3306/campaignintel"
```

### Local macOS MySQL setup

1. Start MySQL (System Settings → MySQL, or `sudo /usr/local/mysql/support-files/mysql.server start`).
2. Create the development and isolated test databases:
   ```sql
   CREATE DATABASE IF NOT EXISTS campaignintel CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE DATABASE IF NOT EXISTS campaignintel_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
3. Copy `.env.example` to `.env`, set `DATABASE_URL` and `TEST_DATABASE_URL`, and start the backend (`/health` will report `"database": "mysql"`).

Never put real database credentials in code or commit `.env`.

Two tables:

| Table | One row per | Key columns |
|---|---|---|
| `campaigns` | uploaded file | id, name, filename, uploaded_at, model_version, total_customers |
| `customers` | customer in a file | campaign_id, record_id, customer_id, rank, probability, band, the 14 model inputs, true_outcome |

Handy queries (run them in any MySQL client):
```sql
SELECT `rank`, record_id, probability, band FROM customers WHERE campaign_id = 1 ORDER BY `rank` LIMIT 10;
SELECT band, COUNT(*), AVG(probability) FROM customers WHERE campaign_id = 1 GROUP BY band ORDER BY band;
```

To run the backend test suite against the isolated MySQL test database (`campaignintel_test`):
```bash
TEST_DATABASE_URL="mysql+pymysql://campaignintel_user:your_password@127.0.0.1:3306/campaignintel_test" backend/.venv/bin/python backend/tests/test_api.py
```

### Migrating existing PostgreSQL data to MySQL

If you have existing `campaigns` and `customers` rows in PostgreSQL (e.g. Neon), do not delete them. Read both tables from PostgreSQL (`SELECT * FROM campaigns ORDER BY id` and `SELECT * FROM customers ORDER BY campaign_id, rank`), insert `campaigns` first and `customers` second into MySQL inside a transaction, and reset `ALTER TABLE campaigns AUTO_INCREMENT = <max_id + 1>`.

## 6. "Can you change this?" cheat sheet

Settings are at the top of `main.py` (section 1):

| They ask for... | Change this |
|---|---|
| a different age / day limit | `NUMERIC_RANGES` |
| different priority band sizes or names | `PRIORITY_BANDS` |
| a different default shortlist size | `DEFAULT_TOP_N` |
| a bigger or smaller upload limit | `MAX_FILE_MB`, `MAX_ROWS` |
| another website allowed to call the API | `ALLOWED_ORIGINS` |
| an extra field in the answer | the `return {...}` at the bottom of `predict_csv` |
| a new warning message | `make_warnings` |
| a new database column | `database.py` (table definition) and `build_database_table` in `main.py` |

## 7. Put it online (Render + Neon, both free)

1. Push this folder to GitHub (`.gitignore` keeps `.venv` and `campaigns.db` out).
2. Neon: create a project, copy its connection string.
3. Render: **New** -> **Web Service** -> pick the repo.
4. Build command: `pip install -r requirements.txt`
5. Start command: `uvicorn main:app --host 0.0.0.0 --port $PORT`
6. Environment variables: `PYTHON_VERSION` = `3.12.8` and `DATABASE_URL` = your Neon string.
7. Add your deployed frontend's address to `ALLOWED_ORIGINS` in `main.py`.

Without `DATABASE_URL`, Render uses SQLite on a disk that is wiped on every restart, so saved campaigns disappear. Render's free web service sleeps after 15 minutes idle (first request afterwards takes 30-60 seconds) and has 512 MB RAM, so demo with small files.

## 8. Calling the API from your HTML page

```js
const API = "http://127.0.0.1:8000";

const form = new FormData();
form.append("file", fileInput.files[0]);
form.append("top_n", "100");
form.append("campaign_name", "November campaign");

const response = await fetch(`${API}/predict-csv`, { method: "POST", body: form });
const data = await response.json();
if (!response.ok) {
  // data.detail is the reason (text, or an object with .message for CSV problems)
} else {
  // data.campaign_id, data.top_customers, data.warnings ...
}
```
Serve your HTML with VS Code Live Server (port 5500). Do not set a `Content-Type` header yourself for `FormData`; the browser adds it.

## 9. How the saving works (step 1 notes)

1. `/predict-csv` checks the file, predicts, ranks, then calls `database.save_campaign(...)`.
2. `save_campaign` inserts the `campaigns` row and all `customers` rows in **one transaction**: either everything is saved or nothing is.
3. The inputs are stored next to the answers, so later features can re-score a customer ("what if we call in April?").
4. Reading is plain SQL (`ORDER BY "rank" LIMIT .. OFFSET ..` gives pages), so any number you show can be traced to a query.
5. `DATABASE_URL` switches SQLite (laptop) to PostgreSQL (demo) with no code change.

Be ready to answer:
- Why SQL and not MongoDB? (fixed structure, one campaign has many customers, sums and joins)
- Why one transaction? (a failed upload must not leave half a campaign)
- Why store the inputs and not only the probability? (reason cards and timing need to re-score the same customer)

## 10. Notes

- Only load `.joblib` files you created yourself; they can run code when loaded.
- Do not upload real customer data to a public demo. Uploads are now stored; delete them with `DELETE /campaigns/{id}`.
- If the scikit-learn version differs from the model's, `main.py` stops at startup and tells you which version to install.