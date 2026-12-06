/**
 * learning-bridge.js
 * Isolated in-memory Trace-Only Sample Store and Learning Mode event bus
 * for the CampaignIntel Learning Lab.
 *
 * Never writes to production MySQL or the deployed Render backend.
 */

const STORAGE_PREFIX = "campaignintel.learningLab.";

function makeCustomers(count, seedOffset = 0) {
  const jobs = ["management", "technician", "admin.", "blue-collar", "retired", "services", "self-employed"];
  const maritals = ["married", "single", "divorced"];
  const educations = ["tertiary", "secondary", "primary"];
  const contacts = ["cellular", "telephone"];
  const poutcomes = ["success", "failure", "nonexistent"];

  const rows = [];
  for (let i = 0; i < count; i += 1) {
    // Smoothly decreasing probability from ~0.88 down to ~0.06
    const rawProb = Math.max(0.05, Math.min(0.92, 0.89 - (i / Math.max(1, count - 1)) * 0.81 + ((i % 3) - 1) * 0.012));
    const prob = Number(rawProb.toFixed(4));
    const band = prob >= 0.68 ? "P1" : prob >= 0.45 ? "P2" : prob >= 0.22 ? "P3" : "P4";
    const idx = i + 1 + seedOffset;
    rows.push({
      rank: i + 1,
      record_id: idx,
      customer_id: `CUST-${1000 + idx}`,
      age: 26 + ((idx * 7) % 41),
      job: jobs[idx % jobs.length],
      marital: maritals[idx % maritals.length],
      education: educations[idx % educations.length],
      balance: 850 + ((idx * 437) % 14500),
      housing: idx % 2 === 0 ? "yes" : "no",
      loan: idx % 5 === 0 ? "yes" : "no",
      contact: contacts[idx % contacts.length],
      campaign: 1 + (idx % 3),
      pdays: idx % 4 === 0 ? 12 + (idx % 90) : 999,
      previous: idx % 4 === 0 ? 1 + (idx % 3) : 0,
      poutcome: poutcomes[idx % poutcomes.length],
      subscription_probability: prob,
      subscription_probability_pct: Number((prob * 100).toFixed(2)),
      priority_band: band
    });
  }
  return rows.sort((a, b) => b.subscription_probability - a.subscription_probability)
    .map((row, idx) => ({ ...row, rank: idx + 1 }));
}

function summarizeCampaign(c) {
  const customers = c.customers;
  const bandCounts = { P1: 0, P2: 0, P3: 0, P4: 0 };
  let totalExpected = 0;
  customers.forEach((row) => {
    bandCounts[row.priority_band] = (bandCounts[row.priority_band] || 0) + 1;
    totalExpected += Number(row.subscription_probability) || 0;
  });

  const shortlist = c.workspace.shortlist_customers || [];
  const shortlistExpected = shortlist.reduce((s, r) => s + (Number(r.subscription_probability) || 0), 0);

  return {
    id: c.id,
    campaign_name: c.campaign_name,
    filename: c.filename,
    model_version: c.model_version,
    created_at: c.created_at,
    total_customers: customers.length,
    shortlisted_count: shortlist.length,
    expected_subscriptions: Number(totalExpected.toFixed(2)),
    shortlist_expected_subscriptions: Number(shortlistExpected.toFixed(2)),
    band_counts: bandCounts
  };
}

function buildAssignments(employees, shortlist) {
  const buckets = employees.map((emp, idx) => ({
    employee_id: emp.id,
    name: emp.name,
    display_order: emp.display_order ?? idx + 1,
    customers: [],
    counts: { P1: 0, P2: 0, P3: 0, P4: 0 },
    expected_subscriptions: 0
  }));

  if (buckets.length === 0 || shortlist.length === 0) {
    return buckets;
  }

  shortlist.forEach((cust, idx) => {
    const target = buckets[idx % buckets.length];
    target.customers.push(cust);
    const band = cust.priority_band || "P4";
    target.counts[band] = (target.counts[band] || 0) + 1;
    target.expected_subscriptions += Number(cust.subscription_probability) || 0;
  });

  buckets.forEach((b) => {
    b.expected_subscriptions = Number(b.expected_subscriptions.toFixed(2));
  });
  return buckets;
}

function createInitialStore() {
  const c1Customers = makeCustomers(30, 0);
  const c1Shortlist = c1Customers.slice(0, 12);
  const c1Employees = [
    { id: 1, name: "Aarav Sharma", display_order: 1 },
    { id: 2, name: "Priya Nair", display_order: 2 }
  ];

  const c2Customers = makeCustomers(18, 100);
  const c2Employees = [
    { id: 3, name: "Rohan Verma", display_order: 1 },
    { id: 4, name: "Sneha Iyer", display_order: 2 }
  ];

  return {
    nextCampaignId: 103,
    nextEmployeeId: 10,
    campaigns: [
      {
        id: 101,
        campaign_name: "Q4 Term Deposit — Retail Segment",
        filename: "sample-retail-q4.csv",
        model_version: "2.0.0",
        created_at: "2026-12-01T10:30:00Z",
        customers: c1Customers,
        workspace: {
          plan: {
            target_subscriptions: 8,
            max_contacts: 15,
            required_contacts: 12,
            expected_subscriptions: Number(c1Shortlist.reduce((s, r) => s + r.subscription_probability, 0).toFixed(2)),
            feasible: true,
            shortlist_source: "plan"
          },
          shortlist_customers: c1Shortlist,
          employees: c1Employees,
          assignments: buildAssignments(c1Employees, c1Shortlist)
        }
      },
      {
        id: 102,
        campaign_name: "High-Balance Wealth Outreach",
        filename: "sample-wealth-outreach.csv",
        model_version: "2.0.0",
        created_at: "2026-12-03T14:15:00Z",
        customers: c2Customers,
        workspace: {
          plan: null,
          shortlist_customers: [],
          employees: c2Employees,
          assignments: []
        }
      }
    ]
  };
}

const store = createInitialStore();

function getCampaign(id) {
  return store.campaigns.find((c) => String(c.id) === String(id)) || null;
}

function parseCsvRowsCount(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return Math.max(0, lines.length - 1);
}

async function handleApiRequest(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const [pathname, queryStr] = path.split("?");
  const params = new URLSearchParams(queryStr || "");

  // Small realistic latency for trace feel
  await new Promise((resolve) => setTimeout(resolve, 120));

  if (pathname === "/health" && method === "GET") {
    return {
      status: "ok",
      database: "connected (Trace-Only Sample Store)",
      model_loaded: true,
      mode: "trace-only"
    };
  }

  if (pathname === "/model-info" && method === "GET") {
    return {
      model_name: "Calibrated Random Forest",
      model_version: "2.0.0",
      algorithm: "RandomForestClassifier + CalibratedClassifierCV",
      features_expected: 14,
      note: "Trace-Only Sample Mode active"
    };
  }

  if (pathname === "/campaigns" && method === "GET") {
    return store.campaigns.map(summarizeCampaign);
  }

  if (pathname === "/predict-csv" && method === "POST") {
    let campaignName = "Sample Learning Campaign";
    let filename = "sample-upload.csv";
    let rowCount = 24;

    if (options.body instanceof FormData) {
      const nameVal = options.body.get("campaign_name");
      const fileVal = options.body.get("file");
      if (nameVal && String(nameVal).trim()) campaignName = String(nameVal).trim();
      if (fileVal && typeof fileVal.text === "function") {
        filename = fileVal.name || filename;
        const text = await fileVal.text();
        const parsedCount = parseCsvRowsCount(text);
        if (parsedCount > 0) rowCount = Math.min(200, parsedCount);
      }
    }

    const newId = store.nextCampaignId++;
    const customers = makeCustomers(rowCount, newId * 10);
    const defaultShortlist = customers.slice(0, Math.min(10, customers.length));
    const newCampaign = {
      id: newId,
      campaign_name: campaignName,
      filename,
      model_version: "2.0.0",
      created_at: new Date().toISOString(),
      customers,
      workspace: {
        plan: {
          target_subscriptions: 6,
          max_contacts: 12,
          required_contacts: defaultShortlist.length,
          expected_subscriptions: Number(defaultShortlist.reduce((s, r) => s + r.subscription_probability, 0).toFixed(2)),
          feasible: true,
          shortlist_source: "plan"
        },
        shortlist_customers: defaultShortlist,
        employees: [
          { id: store.nextEmployeeId++, name: "Employee 1", display_order: 1 },
          { id: store.nextEmployeeId++, name: "Employee 2", display_order: 2 }
        ],
        assignments: []
      }
    };

    store.campaigns.unshift(newCampaign);
    return {
      campaign_id: newId,
      ...summarizeCampaign(newCampaign),
      ignored_columns: ["duration", "campaign", "y"],
      warnings: [
        "Trace-Only Sample Mode: probabilities computed in-memory without writing to MySQL."
      ]
    };
  }

  // Match /campaigns/:id/...
  const match = pathname.match(/^\/campaigns\/([^/]+)(?:\/(.*))?$/);
  if (match) {
    const campaignId = decodeURIComponent(match[1]);
    const sub = match[2] || "";
    const campaign = getCampaign(campaignId);
    if (!campaign) {
      throw new Error(`Sample campaign #${campaignId} not found.`);
    }

    if (sub === "" && method === "GET") {
      return summarizeCampaign(campaign);
    }

    if (sub === "" && method === "DELETE") {
      store.campaigns = store.campaigns.filter((c) => String(c.id) !== String(campaignId));
      return { deleted: true, campaign_id: Number(campaignId) };
    }

    if (sub === "customers" && method === "GET") {
      const limit = Math.max(1, Number(params.get("limit")) || 50);
      const offset = Math.max(0, Number(params.get("offset")) || 0);
      return {
        campaign_id: campaign.id,
        total_customers: campaign.customers.length,
        customers: campaign.customers.slice(offset, offset + limit)
      };
    }

    if (sub === "workspace" && method === "GET") {
      return JSON.parse(JSON.stringify(campaign.workspace));
    }

    if (sub === "plan" && method === "PUT") {
      const body = JSON.parse(options.body || "{}");
      const source = body.shortlist_source === "manual" ? "manual" : "plan";
      let shortlist = [];

      if (source === "manual" && Array.isArray(body.selected_record_ids)) {
        const wanted = new Set(body.selected_record_ids.map(String));
        shortlist = campaign.customers.filter((c) => wanted.has(String(c.record_id)));
      } else {
        const count = Math.max(0, Number(body.required_contacts || body.max_contacts || 0));
        shortlist = campaign.customers.slice(0, count);
      }

      const expected = shortlist.reduce((s, r) => s + Number(r.subscription_probability || 0), 0);
      campaign.workspace.plan = {
        target_subscriptions: body.target_subscriptions ?? null,
        max_contacts: body.max_contacts ?? null,
        required_contacts: shortlist.length,
        expected_subscriptions: Number(expected.toFixed(2)),
        feasible: body.feasible ?? true,
        shortlist_source: source
      };
      campaign.workspace.shortlist_customers = shortlist;
      // Clear stale assignments until re-allocated
      campaign.workspace.assignments = [];
      return JSON.parse(JSON.stringify(campaign.workspace));
    }

    if (sub === "employees" && method === "POST") {
      const body = JSON.parse(options.body || "{}");
      const name = String(body.name || "").trim();
      if (!name) throw new Error("Employee name is required.");
      const duplicate = campaign.workspace.employees.some((e) => e.name.toLowerCase() === name.toLowerCase());
      if (duplicate) throw new Error(`Duplicate employee name "${name}".`);

      campaign.workspace.employees.push({
        id: store.nextEmployeeId++,
        name,
        display_order: campaign.workspace.employees.length + 1
      });
      campaign.workspace.assignments = [];
      return JSON.parse(JSON.stringify(campaign.workspace));
    }

    const empMatch = sub.match(/^employees\/([^/]+)$/);
    if (empMatch) {
      const empId = decodeURIComponent(empMatch[1]);
      if (method === "PUT") {
        const body = JSON.parse(options.body || "{}");
        const name = String(body.name || "").trim();
        const emp = campaign.workspace.employees.find((e) => String(e.id) === String(empId));
        if (!emp) throw new Error("Employee not found.");
        emp.name = name;
        campaign.workspace.assignments = [];
        return JSON.parse(JSON.stringify(campaign.workspace));
      }
      if (method === "DELETE") {
        campaign.workspace.employees = campaign.workspace.employees
          .filter((e) => String(e.id) !== String(empId))
          .map((e, idx) => ({ ...e, display_order: idx + 1 }));
        campaign.workspace.assignments = [];
        return JSON.parse(JSON.stringify(campaign.workspace));
      }
    }

    if (sub === "distribution/allocate" && method === "POST") {
      campaign.workspace.assignments = buildAssignments(
        campaign.workspace.employees,
        campaign.workspace.shortlist_customers
      );
      return JSON.parse(JSON.stringify(campaign.workspace));
    }
  }

  throw new Error(`Unhandled Trace-Only endpoint: ${method} ${pathname}`);
}

// Event bus & global controller
const listeners = new Set();

const learningLab = {
  learningMode: localStorage.getItem(`${STORAGE_PREFIX}learningMode`) !== "false",
  executionMode: localStorage.getItem(`${STORAGE_PREFIX}executionMode`) === "local-live" ? "local-live" : "trace-only",
  depthMode: localStorage.getItem(`${STORAGE_PREFIX}depthMode`) === "technical" ? "technical" : "beginner",
  lastTrace: null,

  setLearningMode(enabled) {
    this.learningMode = Boolean(enabled);
    localStorage.setItem(`${STORAGE_PREFIX}learningMode`, String(this.learningMode));
    this.emit("state", this.getState());
  },

  setExecutionMode(mode) {
    this.executionMode = mode === "local-live" ? "local-live" : "trace-only";
    localStorage.setItem(`${STORAGE_PREFIX}executionMode`, this.executionMode);
    this.emit("state", this.getState());
  },

  setDepthMode(mode) {
    this.depthMode = mode === "technical" ? "technical" : "beginner";
    localStorage.setItem(`${STORAGE_PREFIX}depthMode`, this.depthMode);
    this.emit("state", this.getState());
  },

  getState() {
    return {
      learningMode: this.learningMode,
      executionMode: this.executionMode,
      depthMode: this.depthMode,
      lastTrace: this.lastTrace
    };
  },

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  emit(type, payload) {
    listeners.forEach((fn) => {
      try {
        fn(type, payload);
      } catch (err) {
        console.error("Learning Lab listener error:", err);
      }
    });
  },

  triggerTrace(opId, context = {}) {
    this.lastTrace = {
      opId,
      context,
      executionMode: this.executionMode,
      timestamp: new Date().toISOString()
    };
    this.emit("trace", this.lastTrace);
  },

  recordApiCall(info) {
    this.emit("api", info);
  },

  handleApiRequest
};

window.__LEARNING_LAB__ = learningLab;
export default learningLab;
