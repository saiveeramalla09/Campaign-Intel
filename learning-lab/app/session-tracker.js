/**
 * session-tracker.js
 * Tracks per-operation learning progress in localStorage without ever
 * fabricating completion for unexplored stages.
 */

const STORAGE_KEY = "campaignintel.learningLab.session.v1";

function emptyOpProgress() {
  return {
    visitedNodes: [],
    inspectedConnections: [],
    openedCode: [],
    completedGuidedStages: [],
    lastExploredAt: null
  };
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveStore(store) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

function addUnique(list, value) {
  if (!value) return list;
  if (!list.includes(value)) {
    list.push(value);
  }
  return list;
}

export function getOperationProgress(opId) {
  const store = loadStore();
  const entry = store[opId];
  if (!entry) return emptyOpProgress();
  return {
    visitedNodes: Array.isArray(entry.visitedNodes) ? [...entry.visitedNodes] : [],
    inspectedConnections: Array.isArray(entry.inspectedConnections) ? [...entry.inspectedConnections] : [],
    openedCode: Array.isArray(entry.openedCode) ? [...entry.openedCode] : [],
    completedGuidedStages: Array.isArray(entry.completedGuidedStages) ? [...entry.completedGuidedStages] : [],
    lastExploredAt: entry.lastExploredAt || null
  };
}

export function recordNodeVisited(opId, stepId) {
  if (!opId || !stepId) return;
  const store = loadStore();
  const entry = store[opId] || emptyOpProgress();
  addUnique(entry.visitedNodes, stepId);
  entry.lastExploredAt = new Date().toISOString();
  store[opId] = entry;
  saveStore(store);
}

export function recordGuidedStage(opId, stepId) {
  if (!opId || !stepId) return;
  const store = loadStore();
  const entry = store[opId] || emptyOpProgress();
  addUnique(entry.visitedNodes, stepId);
  addUnique(entry.completedGuidedStages, stepId);
  entry.lastExploredAt = new Date().toISOString();
  store[opId] = entry;
  saveStore(store);
}

export function recordConnectionInspected(opId, connId) {
  if (!opId || !connId) return;
  const store = loadStore();
  const entry = store[opId] || emptyOpProgress();
  addUnique(entry.inspectedConnections, connId);
  entry.lastExploredAt = new Date().toISOString();
  store[opId] = entry;
  saveStore(store);
}

export function recordCodeOpened(opId, stepId) {
  if (!opId || !stepId) return;
  const store = loadStore();
  const entry = store[opId] || emptyOpProgress();
  addUnique(entry.visitedNodes, stepId);
  addUnique(entry.openedCode, stepId);
  entry.lastExploredAt = new Date().toISOString();
  store[opId] = entry;
  saveStore(store);
}

export function resetOperationProgress(opId) {
  if (!opId) return;
  const store = loadStore();
  delete store[opId];
  saveStore(store);
}

export function getExploredCount(opId) {
  const p = getOperationProgress(opId);
  return p.visitedNodes.length + p.inspectedConnections.length + p.openedCode.length;
}
