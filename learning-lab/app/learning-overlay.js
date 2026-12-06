/**
 * learning-overlay.js
 * Wires CampaignIntel UI actions to the real Three.js WebGL 3D Execution World
 * inside learning-lab/app/.
 */

import { OPERATIONS } from "../flows.js";
import { LearningWorld3D } from "./world-3d.js";
import { SESSION_SUMMARIES } from "./session-summaries.js";
import {
  getOperationProgress,
  recordNodeVisited,
  recordGuidedStage,
  recordConnectionInspected,
  recordCodeOpened,
  resetOperationProgress,
  getExploredCount
} from "./session-tracker.js";

const lab = window.__LEARNING_LAB__;
const fileCache = new Map();

const SECTION_DEFAULT_OP = {
  dashboard: "csv-ml",
  campaigns: "csv-ml",
  plan: "plan",
  customers: "manual-select",
  distribution: "allocate",
  review: "review"
};

const state = {
  opId: "csv-ml",
  worldOpen: false,
  world: null,
  activeNode: null,
  activeNodeOutgoing: [],
  activeConnection: null,
  codeOpen: false,
  stageIndex: 0,
  totalStages: 0,
  mode: "guided",
  playing: false,
  pointerLocked: false,
  summaryOpen: false,
  summarySelectedStepId: null
};

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getOperation(opId) {
  return OPERATIONS.find((op) => op.id === opId) || OPERATIONS[0];
}

async function fetchSourceSlice(step) {
  const url = `../../${step.filePath}`;
  let lines = fileCache.get(url);
  if (!lines) {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      lines = text.split(/\r?\n/);
      fileCache.set(url, lines);
    } catch (err) {
      return { error: `Unable to load ${step.filePath} (${err.message})` };
    }
  }

  const start = Math.max(1, step.startLine || 1);
  const end = Math.min(lines.length, step.endLine || start + 35);
  return {
    start,
    end,
    slice: lines.slice(start - 1, end)
  };
}

function buildUI() {
  document.body.classList.add("ll-has-bar");

  // 1. Compact Top Learning Bar
  const bar = document.createElement("header");
  bar.className = "ll-top-bar";
  bar.id = "ll-top-bar";
  bar.innerHTML = `
    <div class="ll-bar-left">
      <div class="ll-brand">
        <span class="ll-brand-dot"></span>
        <span>CampaignIntel 3D Lab</span>
      </div>
      <span class="ll-pill-badge" title="No writes are sent to production MySQL or Render">Sample Safe · Source-Verified Trace</span>
      <label class="ll-switch" title="Automatically enter the 3D Execution World when you perform an operation">
        <input type="checkbox" id="ll-learning-toggle" />
        <span>Learning Mode</span>
      </label>
    </div>
    <div class="ll-bar-right">
      <select class="ll-select" id="ll-op-select" aria-label="Select execution world">
        ${OPERATIONS.map((op) => `<option value="${op.id}">${escapeHtml(op.title)}</option>`).join("")}
      </select>
      <button type="button" class="ll-btn ll-btn-primary" id="ll-enter-3d">Enter 3D World</button>
    </div>
  `;
  document.body.appendChild(bar);

  // 2. Full-Viewport 3D Execution World Overlay
  const overlay = document.createElement("section");
  overlay.className = "ll3d-overlay";
  overlay.id = "ll3d-world-overlay";
  overlay.setAttribute("aria-label", "3D Execution Environment");
  overlay.innerHTML = `
    <div class="ll3d-stage" id="ll3d-stage"></div>
    <div class="ll3d-crosshair" id="ll3d-crosshair"></div>

    <div class="ll3d-hud-top">
      <div class="ll3d-hud-card">
        <button type="button" class="ll-btn" id="ll3d-exit-btn">← Exit 3D World</button>
        <span class="ll3d-op-title" id="ll3d-op-title">Execution World</span>
        <span class="ll3d-stage-pill" id="ll3d-stage-pill">Stage 1/6</span>
        <span class="ll-pill-badge">Source-Verified Trace (Sample Safe)</span>
      </div>

      <div class="ll3d-hud-card">
        <div class="ll3d-segmented" role="group" aria-label="Navigation mode">
          <button type="button" class="ll3d-seg-btn" data-world-mode="free">Free Explore</button>
          <button type="button" class="ll3d-seg-btn" data-world-mode="guided">Guided Journey</button>
        </div>
        <button type="button" class="ll-btn" id="ll3d-prev-btn">Prev</button>
        <button type="button" class="ll-btn ll-btn-emerald" id="ll3d-play-btn">Play</button>
        <button type="button" class="ll-btn" id="ll3d-next-btn">Next</button>
        <button type="button" class="ll-btn" id="ll3d-replay-btn">Replay</button>
        <button type="button" class="ll-btn ll3d-summary-btn" id="ll3d-summary-btn">
          <span>Session Summary</span>
          <span class="ll3d-summary-badge" id="ll3d-summary-badge" hidden>0</span>
        </button>
        <button type="button" class="ll-btn ll-btn-primary" id="ll3d-lock-btn">Lock Mouse to Look</button>
      </div>
    </div>

    <div class="ll3d-controls-guide" id="ll3d-controls-guide">
      <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move ·
      <kbd>Space</kbd> Up ·
      <kbd>Shift</kbd> Fast ·
      <kbd>Mouse</kbd> Look ·
      <kbd>E</kbd> Inspect Node ·
      <kbd>Esc</kbd> Release Mouse
    </div>

    <div class="ll3d-proximity-bar" id="ll3d-proximity-bar">
      <div class="ll3d-prox-title" id="ll3d-prox-title"></div>
      <div class="ll3d-prox-desc" id="ll3d-prox-desc"></div>
      <div class="ll3d-prox-next" id="ll3d-prox-next"></div>
    </div>

    <aside class="ll3d-info-panel" id="ll3d-info-panel" aria-label="Selected component details">
      <div class="ll3d-info-head">
        <div>
          <div class="ll3d-info-kicker" id="ll3d-info-kicker">COMPONENT</div>
          <div class="ll3d-info-title" id="ll3d-info-title">Title</div>
        </div>
        <button type="button" class="ll-btn" id="ll3d-info-close">Close</button>
      </div>
      <p class="ll3d-info-desc" id="ll3d-info-desc"></p>
      <div class="ll3d-info-kv" id="ll3d-info-kv"></div>
      <div class="ll3d-info-actions" id="ll3d-info-actions"></div>
    </aside>

    <div class="ll3d-code-modal" id="ll3d-code-modal" aria-label="Source code inspector">
      <div class="ll3d-code-header">
        <div>
          <div class="ll3d-info-kicker" id="ll3d-code-fn">Function</div>
          <div class="ll3d-code-path" id="ll3d-code-path">file.py</div>
        </div>
        <button type="button" class="ll-btn" id="ll3d-code-close">Close Inspector</button>
      </div>
      <div class="ll3d-code-meta" id="ll3d-code-meta"></div>
      <pre class="ll3d-code-pre" id="ll3d-code-pre"></pre>
    </div>
  `;
  document.body.appendChild(overlay);

  // 3. Full-Screen Session Summary Document Overlay
  const summaryOverlay = document.createElement("section");
  summaryOverlay.className = "ll-summary-overlay";
  summaryOverlay.id = "ll-summary-overlay";
  summaryOverlay.setAttribute("aria-label", "Session Summary");
  summaryOverlay.innerHTML = `
    <header class="ll-summary-topbar">
      <div class="ll-summary-topbar-left">
        <span class="ll3d-op-title" id="ll-summary-topbar-title">Session Summary</span>
        <span class="ll-pill-badge">Source-Verified Trace (Sample Safe)</span>
      </div>
      <div class="ll-summary-topbar-right">
        <button type="button" class="ll-btn" id="ll-summary-reset">Reset Session</button>
        <button type="button" class="ll-btn ll-btn-primary" id="ll-summary-close">Close Summary</button>
      </div>
    </header>
    <div class="ll-summary-scroll">
      <article class="ll-summary-doc" id="ll-summary-doc"></article>
    </div>
  `;
  document.body.appendChild(summaryOverlay);
}

function updateHud() {
  const op = getOperation(state.opId);
  const toggle = document.getElementById("ll-learning-toggle");
  if (toggle) toggle.checked = lab.learningMode;

  const opSelect = document.getElementById("ll-op-select");
  if (opSelect) opSelect.value = op.id;

  const titleEl = document.getElementById("ll3d-op-title");
  if (titleEl) titleEl.textContent = op.title;

  const stagePill = document.getElementById("ll3d-stage-pill");
  if (stagePill) stagePill.textContent = `Stage ${state.stageIndex + 1}/${Math.max(1, state.totalStages)}`;

  document.querySelectorAll("[data-world-mode]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.worldMode === state.mode);
  });

  const playBtn = document.getElementById("ll3d-play-btn");
  if (playBtn) playBtn.textContent = state.playing ? "Pause" : "Play";

  const lockBtn = document.getElementById("ll3d-lock-btn");
  if (lockBtn) {
    lockBtn.textContent = state.pointerLocked ? "Mouse Locked (Esc to free)" : "Lock Mouse to Look";
  }

  const crosshair = document.getElementById("ll3d-crosshair");
  if (crosshair) crosshair.classList.toggle("is-visible", state.pointerLocked);

  const badge = document.getElementById("ll3d-summary-badge");
  if (badge) {
    const count = getExploredCount(state.opId);
    badge.textContent = String(count);
    badge.hidden = count === 0;
  }
}

function showProximityBanner(nodeData, outgoing = []) {
  const bar = document.getElementById("ll3d-proximity-bar");
  const titleEl = document.getElementById("ll3d-prox-title");
  const descEl = document.getElementById("ll3d-prox-desc");
  const nextEl = document.getElementById("ll3d-prox-next");
  if (!bar) return;

  if (!nodeData) {
    bar.classList.remove("is-visible");
    return;
  }

  titleEl.textContent = `${nodeData.subtitle}`;
  descEl.textContent = nodeData.whatItDoes;
  const nextTarget = outgoing[0] ? `Next → ${outgoing[0].callee}` : "Final step in this path";
  nextEl.textContent = `${nextTarget} (Press E or click sphere to inspect)`;
  bar.classList.add("is-visible");
}

function showNodePanel(nodeData, outgoing = []) {
  state.activeNode = nodeData;
  state.activeNodeOutgoing = outgoing;
  state.activeConnection = null;

  const panel = document.getElementById("ll3d-info-panel");
  document.getElementById("ll3d-info-kicker").textContent = `${nodeData.layerLabel || nodeData.layer} · ${nodeData.filePath}`;
  document.getElementById("ll3d-info-title").textContent = nodeData.subtitle;
  document.getElementById("ll3d-info-desc").textContent = nodeData.whatItDoes;

  const nextLabel = outgoing.length
    ? outgoing.map((c) => c.callee).join(", ")
    : "Returns control to the CampaignIntel workspace";

  document.getElementById("ll3d-info-kv").innerHTML = `
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Data Flow</div>
      <div class="ll3d-kv-val">${escapeHtml(nodeData.dataFlow)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Sends Output To</div>
      <div class="ll3d-kv-val">${escapeHtml(nextLabel)}</div>
    </div>
  `;

  document.getElementById("ll3d-info-actions").innerHTML = `
    <button type="button" class="ll-btn ll-btn-emerald" id="ll3d-show-code-btn">Show Code</button>
  `;
  document.getElementById("ll3d-show-code-btn")?.addEventListener("click", () => {
    openCodeInspector(nodeData, outgoing);
  });

  panel.classList.add("is-open");
}

function showConnectionPanel(conn) {
  state.activeConnection = conn;
  state.activeNode = null;

  const panel = document.getElementById("ll3d-info-panel");
  const isHttp = conn.kind === "http" || conn.kind === "response";

  document.getElementById("ll3d-info-kicker").textContent = isHttp
    ? `HTTP CONNECTION · ${conn.method || "HTTP"}`
    : "INTERNAL FUNCTION CALL";
  document.getElementById("ll3d-info-title").textContent = isHttp
    ? `${conn.method || "HTTP"} ${conn.endpoint}`
    : conn.label;
  document.getElementById("ll3d-info-desc").textContent = conn.summary;

  document.getElementById("ll3d-info-kv").innerHTML = `
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Calling Function</div>
      <div class="ll3d-kv-val">${escapeHtml(conn.caller)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Receiving Function</div>
      <div class="ll3d-kv-val">${escapeHtml(conn.callee)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">${isHttp ? "Request Data" : "Parameters / Data Transferred"}</div>
      <div class="ll3d-kv-val">${escapeHtml(conn.requestData)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">${isHttp ? "Response Data" : "Returned Result"}</div>
      <div class="ll3d-kv-val">${escapeHtml(conn.responseData)}</div>
    </div>
  `;
  document.getElementById("ll3d-info-actions").innerHTML = "";
  panel.classList.add("is-open");
}

async function openCodeInspector(step, outgoing = []) {
  const modal = document.getElementById("ll3d-code-modal");
  const pre = document.getElementById("ll3d-code-pre");
  document.getElementById("ll3d-code-fn").textContent = step.subtitle;
  document.getElementById("ll3d-code-path").textContent = `${step.filePath} (lines ${step.startLine}–${step.endLine})`;

  const nextStep = outgoing[0] ? outgoing[0].callee : "End of execution path";
  document.getElementById("ll3d-code-meta").innerHTML = `
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Inputs</div>
      <div class="ll3d-kv-val">${escapeHtml(step.inputs)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">Outputs</div>
      <div class="ll3d-kv-val">${escapeHtml(step.outputs)}</div>
    </div>
    <div class="ll3d-kv-row">
      <div class="ll3d-kv-label">What Happens Next</div>
      <div class="ll3d-kv-val">${escapeHtml(nextStep)}</div>
    </div>
  `;

  pre.innerHTML = `<div class="ll3d-code-line"><span class="ll3d-line-text">Loading real repository source file...</span></div>`;
  modal.classList.add("is-open");
  state.codeOpen = true;
  recordCodeOpened(state.opId, step.id);
  updateHud();

  const result = await fetchSourceSlice(step);
  if (result.error) {
    pre.innerHTML = `<div class="ll3d-code-line"><span class="ll3d-line-text">${escapeHtml(result.error)}</span></div>`;
    return;
  }

  const hStart = step.highlightStart || step.startLine;
  const hEnd = step.highlightEnd || step.endLine;
  pre.innerHTML = result.slice
    .map((line, idx) => {
      const lineNo = result.start + idx;
      const hl = lineNo >= hStart && lineNo <= hEnd ? "is-highlight" : "";
      return `<div class="ll3d-code-line ${hl}"><span class="ll3d-line-no">${lineNo}</span><span class="ll3d-line-text">${escapeHtml(line)}</span></div>`;
    })
    .join("");
}

function openWorld(opId, { autoplay = true } = {}) {
  state.opId = opId;
  state.worldOpen = true;
  document.getElementById("ll3d-info-panel")?.classList.remove("is-open");
  document.getElementById("ll3d-code-modal")?.classList.remove("is-open");

  const overlay = document.getElementById("ll3d-world-overlay");
  overlay.classList.add("is-open");

  if (!state.world) {
    const stage = document.getElementById("ll3d-stage");
    state.world = new LearningWorld3D(stage, {
      onTopologyLoaded: (topo) => {
        state.totalStages = topo.nodes.length;
        state.stageIndex = 0;
        updateHud();
      },
      onStageChange: (idx, nodeData, total) => {
        state.stageIndex = idx;
        state.totalStages = total;
        recordGuidedStage(state.opId, nodeData.id);
        const outgoing = state.world.topology.connections.filter((c) => c.from === nodeData.id);
        showProximityBanner(nodeData, outgoing);
        updateHud();
      },
      onModeChange: (mode, playing) => {
        state.mode = mode;
        state.playing = playing;
        updateHud();
      },
      onPointerLockChange: (locked) => {
        state.pointerLocked = locked;
        updateHud();
      },
      onProximityChange: (nodeData, outgoing) => {
        if (state.mode === "free") {
          if (nodeData) {
            recordNodeVisited(state.opId, nodeData.id);
            updateHud();
          }
          showProximityBanner(nodeData, outgoing);
        }
      },
      onNodeSelect: (nodeData, outgoing) => {
        recordNodeVisited(state.opId, nodeData.id);
        updateHud();
        showNodePanel(nodeData, outgoing);
      },
      onConnectionSelect: (conn) => {
        recordConnectionInspected(state.opId, conn.id);
        updateHud();
        showConnectionPanel(conn);
      }
    });
  }

  state.world.loadOperation(opId, { autoplay });
  updateHud();
}

function closeWorld() {
  if (state.world) {
    state.world.unlockPointer();
    state.world.pauseJourney();
  }
  state.worldOpen = false;
  document.getElementById("ll3d-world-overlay")?.classList.remove("is-open");
  document.getElementById("ll3d-info-panel")?.classList.remove("is-open");
  document.getElementById("ll3d-code-modal")?.classList.remove("is-open");
}

function bindEvents() {
  document.getElementById("ll-learning-toggle")?.addEventListener("change", (e) => {
    lab.setLearningMode(e.target.checked);
    updateHud();
  });

  document.getElementById("ll-op-select")?.addEventListener("change", (e) => {
    state.opId = e.target.value;
    if (state.worldOpen) {
      openWorld(state.opId, { autoplay: true });
    }
  });

  document.getElementById("ll-enter-3d")?.addEventListener("click", () => {
    openWorld(state.opId, { autoplay: true });
  });

  document.getElementById("ll3d-exit-btn")?.addEventListener("click", closeWorld);

  document.querySelectorAll("[data-world-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.world?.setMode(btn.dataset.worldMode);
    });
  });

  document.getElementById("ll3d-play-btn")?.addEventListener("click", () => {
    if (state.playing) {
      state.world?.pauseJourney();
    } else {
      state.world?.playJourney();
    }
  });

  document.getElementById("ll3d-prev-btn")?.addEventListener("click", () => state.world?.prevStage());
  document.getElementById("ll3d-next-btn")?.addEventListener("click", () => state.world?.nextStage());
  document.getElementById("ll3d-replay-btn")?.addEventListener("click", () => state.world?.replayJourney());
  document.getElementById("ll3d-lock-btn")?.addEventListener("click", () => state.world?.lockPointer());

  document.getElementById("ll3d-info-close")?.addEventListener("click", () => {
    document.getElementById("ll3d-info-panel")?.classList.remove("is-open");
  });

  document.getElementById("ll3d-code-close")?.addEventListener("click", () => {
    document.getElementById("ll3d-code-modal")?.classList.remove("is-open");
    state.codeOpen = false;
  });

  document.getElementById("ll3d-summary-btn")?.addEventListener("click", openSummary);
  document.getElementById("ll-summary-close")?.addEventListener("click", closeSummary);
  document.getElementById("ll-summary-reset")?.addEventListener("click", () => {
    resetOperationProgress(state.opId);
    updateHud();
    renderSummary();
  });
}

function boundaryBadgeClass(boundary) {
  const b = String(boundary || "").toLowerCase();
  if (b.includes("http")) return "is-http";
  if (b.includes("ml")) return "is-ml";
  if (b.includes("mysql") || b.includes("db")) return "is-db";
  return "";
}

function renderSummary() {
  const op = getOperation(state.opId);
  const summary = SESSION_SUMMARIES[op.id];
  const progress = getOperationProgress(op.id);
  const doc = document.getElementById("ll-summary-doc");
  const topTitle = document.getElementById("ll-summary-topbar-title");
  if (!doc || !summary) return;

  if (topTitle) topTitle.textContent = `Session Summary — ${op.title}`;

  const totalSteps = op.steps.length;
  const exploredSteps = op.steps.filter((s) => progress.visitedNodes.includes(s.id)).length;
  const selectedStep = op.steps.find((s) => s.id === state.summarySelectedStepId) || op.steps[0];
  const outgoing = state.world?.topology?.connections?.filter((c) => c.from === selectedStep.id) || [];
  const stepExplored = progress.visitedNodes.includes(selectedStep.id);

  doc.innerHTML = `
    <header class="ll-summary-header">
      <h2>${escapeHtml(op.title)}</h2>
      <p class="ll-summary-sub">${escapeHtml(summary.subtitle)}</p>
      <p class="ll-summary-overview">${escapeHtml(summary.overview)}</p>
      <div class="ll-progress-strip">
        <div class="ll-progress-metrics">
          <span><strong>${exploredSteps} / ${totalSteps}</strong> stages explored</span>
          <span><strong>${progress.inspectedConnections.length}</strong> connections inspected</span>
          <span><strong>${progress.openedCode.length}</strong> source files opened</span>
        </div>
        <span>Progress saved locally per operation</span>
      </div>
    </header>

    <section class="ll-summary-section">
      <h3 class="ll-summary-section-title">1. Visual Execution Journey</h3>
      <div class="ll-journey-row" id="ll-summary-journey">
        ${op.steps
          .map((s, idx) => {
            const isExplored = progress.visitedNodes.includes(s.id);
            const isSelected = s.id === selectedStep.id;
            const mark = isExplored ? "✓" : `${idx + 1}.`;
            const arrow = idx < op.steps.length - 1 ? `<span class="ll-journey-arrow">→</span>` : "";
            return `
              <button type="button" class="ll-journey-node ${isExplored ? "is-explored" : ""} ${isSelected ? "is-selected" : ""}" data-summary-step="${s.id}">
                <span>${mark}</span>
                <span>${escapeHtml(s.layerLabel || s.layer)}</span>
              </button>${arrow}
            `;
          })
          .join("")}
      </div>

      <div class="ll-stage-detail-box">
        <div class="ll-stage-detail-head">
          <div>
            <div class="ll3d-info-kicker">${escapeHtml(selectedStep.filePath)} · ${stepExplored ? "Explored in this session" : "Not yet explored"}</div>
            <div class="ll3d-info-title">${escapeHtml(selectedStep.subtitle)}</div>
          </div>
          <button type="button" class="ll-btn ll-btn-emerald" id="ll-summary-show-code">Show Code</button>
        </div>
        <p class="ll-walk-desc">${escapeHtml(selectedStep.whatItDoes)}</p>
        <div class="ll-stage-detail-meta">
          <div class="ll3d-kv-row">
            <div class="ll3d-kv-label">Input</div>
            <div class="ll3d-kv-val">${escapeHtml(selectedStep.inputs)}</div>
          </div>
          <div class="ll3d-kv-row">
            <div class="ll3d-kv-label">Output</div>
            <div class="ll3d-kv-val">${escapeHtml(selectedStep.outputs)}</div>
          </div>
        </div>
      </div>
    </section>

    <section class="ll-summary-section">
      <h3 class="ll-summary-section-title">2. Step-by-Step Execution Walkthrough</h3>
      <ol class="ll-walk-list">
        ${summary.walkthrough
          .map(
            (w, idx) => `
          <li class="ll-walk-item">
            <span class="ll-walk-num">${idx + 1}</span>
            <div>
              <div class="ll-walk-head">
                <span class="ll-walk-title">${escapeHtml(w.title)}</span>
                <span class="ll-boundary-tag ${boundaryBadgeClass(w.boundary)}">${escapeHtml(w.boundary)}</span>
              </div>
              <p class="ll-walk-desc">${escapeHtml(w.detail)}</p>
            </div>
          </li>
        `
          )
          .join("")}
      </ol>
    </section>

    <section class="ll-summary-section">
      <h3 class="ll-summary-section-title">3. Key Technical Takeaways</h3>
      <ul class="ll-takeaways-list">
        ${summary.takeaways.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
      </ul>
    </section>

    <section class="ll-summary-section">
      <h3 class="ll-summary-section-title">4. What reviewers may ask</h3>
      <div class="ll-qa-list">
        ${summary.questions
          .map(
            (item) => `
          <details class="ll-qa-item">
            <summary>${escapeHtml(item.q)}</summary>
            <p class="ll-qa-answer">${escapeHtml(item.a)}</p>
          </details>
        `
          )
          .join("")}
      </div>
    </section>
  `;

  doc.querySelectorAll("[data-summary-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.summarySelectedStepId = btn.dataset.summaryStep;
      renderSummary();
    });
  });

  document.getElementById("ll-summary-show-code")?.addEventListener("click", () => {
    openCodeInspector(selectedStep, outgoing);
  });
}

function openSummary() {
  if (state.world) {
    state.world.unlockPointer();
    state.world.pauseJourney();
  }
  const op = getOperation(state.opId);
  if (!state.summarySelectedStepId || !op.steps.some((s) => s.id === state.summarySelectedStepId)) {
    state.summarySelectedStepId = op.steps[0]?.id || null;
  }
  state.summaryOpen = true;
  renderSummary();
  document.getElementById("ll-summary-overlay")?.classList.add("is-open");
}

function closeSummary() {
  state.summaryOpen = false;
  document.getElementById("ll-summary-overlay")?.classList.remove("is-open");
}

function hookCampaignIntelActions() {
  // Sync default operation when user switches CampaignIntel navigation tabs
  document.addEventListener("click", (e) => {
    const nav = e.target?.closest("[data-section]");
    if (nav) {
      const sec = nav.dataset.section;
      const mapped = SECTION_DEFAULT_OP[sec];
      if (mapped) {
        state.opId = mapped;
        updateHud();
      }
    }
  }, true);

  // 1. CSV upload & ML prediction ONLY on #campaign-upload-form submit
  document.addEventListener("submit", (e) => {
    if (e.target && e.target.id === "campaign-upload-form" && lab.learningMode) {
      lab.triggerTrace("csv-ml", { source: "campaign-upload-form" });
    }
  }, true);

  // 2-6. Exact action triggers
  document.addEventListener("click", (e) => {
    if (!lab.learningMode) return;
    const target = e.target;
    if (!target || target.closest("#ll3d-world-overlay") || target.closest("#ll-top-bar")) return;

    if (target.closest("#calculate-plan")) {
      lab.triggerTrace("plan", { source: "calculate-plan" });
    } else if (target.closest("#apply-customer-shortlist")) {
      lab.triggerTrace("manual-select", { source: "apply-customer-shortlist" });
    } else if (target.closest("#add-employee-btn") || target.closest(".employee-remove-btn")) {
      lab.triggerTrace("employees", { source: "employee-roster" });
    } else if (
      target.closest("#allocate-employees") ||
      target.closest("#worklist-export-btn") ||
      target.closest("#export-all-csv")
    ) {
      lab.triggerTrace("allocate", { source: "distribution" });
    } else if (
      target.closest("#refresh-review") ||
      target.closest(".inspect-campaign-btn")
    ) {
      lab.triggerTrace("review", { source: "review-analytics" });
    }
  }, true);

  document.addEventListener("change", (e) => {
    if (!lab.learningMode) return;
    const target = e.target;
    if (!target) return;
    if (target.id === "customer-bulk-select" || target.classList.contains("customer-select-checkbox")) {
      lab.triggerTrace("manual-select", { source: "customer-checkbox" });
    } else if (target.classList.contains("employee-name-input")) {
      lab.triggerTrace("employees", { source: "employee-rename" });
    }
  }, true);

  lab.subscribe((type, payload) => {
    if (type === "trace" && lab.learningMode && payload?.opId) {
      openWorld(payload.opId, { autoplay: true });
    } else if (type === "state") {
      updateHud();
    }
  });
}

function init() {
  if (!lab) return;
  buildUI();
  bindEvents();
  hookCampaignIntelActions();
  updateHud();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
