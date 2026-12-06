/**
 * app.js - Interactive controller for the CampaignIntel Learning Lab.
 * Loads real repository files over HTTP, highlights active function ranges,
 * and tracks step exploration progress in localStorage.
 */

import { OPERATIONS } from "./flows.js";

const STORAGE_KEY = "campaignintel.learningLab.explored";

const state = {
  activeOpId: OPERATIONS[0].id,
  activeStepIndex: 0,
  showFullFile: false,
  fileCache: new Map(),
  explored: loadExploredSet()
};

const byId = (id) => document.getElementById(id);

function loadExploredSet() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveExploredSet() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(state.explored)));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function getActiveOperation() {
  return OPERATIONS.find((op) => op.id === state.activeOpId) || OPERATIONS[0];
}

function getActiveStep() {
  const op = getActiveOperation();
  return op.steps[state.activeStepIndex] || op.steps[0];
}

function markStepExplored(stepId) {
  if (!stepId) return;
  state.explored.add(stepId);
  saveExploredSet();
}

function renderSidebar() {
  const totalSteps = OPERATIONS.reduce((sum, op) => sum + op.steps.length, 0);
  const exploredTotal = OPERATIONS.reduce(
    (sum, op) => sum + op.steps.filter((step) => state.explored.has(step.id)).length,
    0
  );
  const pct = totalSteps > 0 ? Math.round((exploredTotal / totalSteps) * 100) : 0;

  byId("overall-progress-text").textContent = `${exploredTotal} / ${totalSteps} steps`;
  byId("overall-progress-fill").style.width = `${pct}%`;

  const nav = byId("ops-nav");
  const buttons = OPERATIONS.map((op) => {
    const doneCount = op.steps.filter((step) => state.explored.has(step.id)).length;
    const isComplete = doneCount === op.steps.length;
    const isActive = op.id === state.activeOpId;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "op-nav-btn";
    if (isActive) btn.classList.add("is-active");
    if (isComplete) btn.classList.add("is-complete");

    const title = document.createElement("span");
    title.textContent = `${op.number}. ${op.title}`;

    const prog = document.createElement("span");
    prog.className = "op-nav-progress";
    prog.textContent = isComplete ? `✓ ${doneCount}/${op.steps.length}` : `${doneCount}/${op.steps.length}`;

    btn.append(title, prog);
    btn.addEventListener("click", () => selectOperation(op.id));
    return btn;
  });

  nav.replaceChildren(...buttons);
}

function renderOperationHeader(op) {
  byId("op-kicker").textContent = `Operation ${op.number} of ${OPERATIONS.length}`;
  byId("op-title").textContent = op.title;
  byId("op-summary").textContent = op.summary;

  const filesWrap = byId("op-files");
  filesWrap.replaceChildren(
    ...op.filesInvolved.map((filePath) => {
      const chip = document.createElement("span");
      chip.className = "op-file-chip";
      chip.textContent = filePath;
      return chip;
    })
  );

  byId("step-counter").textContent = `Step ${state.activeStepIndex + 1} of ${op.steps.length}`;
  byId("prev-step-btn").disabled = state.activeStepIndex === 0;
  byId("next-step-btn").disabled = state.activeStepIndex >= op.steps.length - 1;

  byId("op-overview-strip").innerHTML = `
    <div class="overview-box">
      <span>User trigger</span>
      <p>${escapeHtml(op.userAction)}</p>
    </div>
    <div class="overview-box">
      <span>Data movement</span>
      <p>${escapeHtml(op.dataMoved)}</p>
    </div>
    <div class="overview-box">
      <span>Files touched</span>
      <p>${op.filesInvolved.length} repository source files</p>
    </div>
  `;
}

function renderFlowDiagram(op) {
  const list = byId("flow-list");
  const items = op.steps.map((step, idx) => {
    const wrap = document.createElement("li");
    wrap.className = "flow-step-wrap";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "flow-step-btn";
    if (idx === state.activeStepIndex) btn.classList.add("is-active");

    const top = document.createElement("div");
    top.className = "flow-step-top";

    const pill = document.createElement("span");
    pill.className = `layer-pill layer-${step.layer}`;
    pill.textContent = step.layerLabel;

    const check = document.createElement("span");
    check.className = "flow-step-check";
    check.textContent = state.explored.has(step.id) ? "✓ Explored" : "";

    top.append(pill, check);

    const title = document.createElement("span");
    title.className = "flow-step-title";
    title.textContent = `${idx + 1}. ${step.title}`;

    const sub = document.createElement("span");
    sub.className = "flow-step-sub";
    sub.textContent = step.subtitle;

    btn.append(top, title, sub);
    btn.addEventListener("click", () => selectStep(idx));
    wrap.append(btn);

    if (idx < op.steps.length - 1) {
      const arrow = document.createElement("div");
      arrow.className = "flow-arrow";
      arrow.setAttribute("aria-hidden", "true");
      arrow.textContent = "↓";
      wrap.append(arrow);
    }

    return wrap;
  });

  list.replaceChildren(...items);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

async function fetchRepoFile(filePath) {
  if (state.fileCache.has(filePath)) {
    return state.fileCache.get(filePath);
  }
  const response = await fetch(`../${filePath}`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} while loading ${filePath}`);
  }
  const text = await response.text();
  const lines = text.split(/\r?\n/);
  state.fileCache.set(filePath, lines);
  return lines;
}

async function renderCodeViewer(step) {
  const viewer = byId("code-viewer");
  const layerPill = byId("step-layer-pill");
  layerPill.className = `layer-pill layer-${step.layer}`;
  layerPill.textContent = step.layerLabel;

  byId("step-file-path").textContent = step.filePath;
  byId("step-line-range").textContent = state.showFullFile
    ? `Full file (highlighting lines ${step.highlightStart}–${step.highlightEnd})`
    : `Lines ${step.startLine}–${step.endLine}`;

  byId("toggle-full-file-btn").textContent = state.showFullFile ? "Show focused block" : "Show full file";

  try {
    const lines = await fetchRepoFile(step.filePath);
    const from = state.showFullFile ? 1 : Math.max(1, step.startLine);
    const to = state.showFullFile ? lines.length : Math.min(lines.length, step.endLine);

    const rowsHtml = [];
    for (let lineNum = from; lineNum <= to; lineNum += 1) {
      const isHighlighted = lineNum >= step.highlightStart && lineNum <= step.highlightEnd;
      const cls = isHighlighted ? "code-line is-highlighted" : "code-line";
      const code = escapeHtml(lines[lineNum - 1] ?? "");
      rowsHtml.push(
        `<tr class="${cls}" data-line="${lineNum}"><td class="ln">${lineNum}</td><td class="src">${code || " "}</td></tr>`
      );
    }

    viewer.innerHTML = `<table class="code-lines"><tbody>${rowsHtml.join("")}</tbody></table>`;

    const firstHighlighted = viewer.querySelector(".code-line.is-highlighted");
    if (firstHighlighted && state.showFullFile) {
      firstHighlighted.scrollIntoView({ block: "center" });
    } else {
      viewer.scrollTop = 0;
    }
  } catch (error) {
    viewer.innerHTML = `
      <div class="code-error">
        <strong>Could not load repository file:</strong> ${escapeHtml(error.message)}<br><br>
        Start a local HTTP server from the repository root (not <code>file://</code>):<br>
        <code>python3 -m http.server 5501 --bind 127.0.0.1</code><br>
        Then open <code>http://127.0.0.1:5501/learning-lab/index.html</code>.
      </div>
    `;
  }
}

function renderExplanation(op, step) {
  byId("explain-title").textContent = `Step ${state.activeStepIndex + 1}: ${step.title}`;
  byId("explain-what").textContent = step.whatItDoes;
  byId("explain-why").textContent = step.whyNecessary;
  byId("explain-inputs").textContent = step.inputs;
  byId("explain-outputs").textContent = step.outputs;
  byId("explain-dataflow").textContent = step.dataFlow;
  byId("explain-failure").textContent = step.failureBehavior;
  byId("explain-reviewer").textContent = step.reviewerNote;

  const nextBar = byId("next-step-bar");
  const nextStep = op.steps[state.activeStepIndex + 1];
  if (nextStep) {
    nextBar.innerHTML = `
      <span>Next step: <strong>${escapeHtml(nextStep.title)}</strong> (${escapeHtml(nextStep.subtitle)})</span>
      <button class="btn-secondary btn-sm" id="inline-next-btn" type="button">Go to next →</button>
    `;
    byId("inline-next-btn").addEventListener("click", () => selectStep(state.activeStepIndex + 1));
  } else {
    const nextOp = OPERATIONS[OPERATIONS.findIndex((item) => item.id === op.id) + 1];
    if (nextOp) {
      nextBar.innerHTML = `
        <span>End of flow. Continue to <strong>${nextOp.number}. ${escapeHtml(nextOp.title)}</strong></span>
        <button class="btn-primary btn-sm" id="inline-next-op-btn" type="button">Next operation →</button>
      `;
      byId("inline-next-op-btn").addEventListener("click", () => selectOperation(nextOp.id));
    } else {
      nextBar.innerHTML = `<span>You have reached the final step of all 6 operations.</span>`;
    }
  }
}

async function renderAll() {
  const op = getActiveOperation();
  const step = getActiveStep();
  markStepExplored(step.id);

  renderSidebar();
  renderOperationHeader(op);
  renderFlowDiagram(op);
  renderExplanation(op, step);
  await renderCodeViewer(step);
}

function selectOperation(opId) {
  state.activeOpId = opId;
  state.activeStepIndex = 0;
  state.showFullFile = false;
  renderAll();
}

function selectStep(index) {
  const op = getActiveOperation();
  if (index < 0 || index >= op.steps.length) return;
  state.activeStepIndex = index;
  state.showFullFile = false;
  renderAll();
}

function init() {
  byId("prev-step-btn").addEventListener("click", () => selectStep(state.activeStepIndex - 1));
  byId("next-step-btn").addEventListener("click", () => selectStep(state.activeStepIndex + 1));
  byId("toggle-full-file-btn").addEventListener("click", () => {
    state.showFullFile = !state.showFullFile;
    renderCodeViewer(getActiveStep());
  });
  byId("reset-progress-btn").addEventListener("click", () => {
    state.explored.clear();
    saveExploredSet();
    renderAll();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      selectStep(state.activeStepIndex + 1);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      selectStep(state.activeStepIndex - 1);
    }
  });

  renderAll();
}

init();
