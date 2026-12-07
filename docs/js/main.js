// @ts-check
import {
  createTask,
  deleteTask,
  getAllTasksRaw,
  getVisibleTasks,
  isPendingSync,
  updateTask,
} from "./storage/taskStore.js";
import { getSyncMeta } from "./storage/syncMeta.js";
import { getSettings, setSettings } from "./storage/settings.js";
import { isGoogleConfigured } from "./config.js";
import { isLoggedIn, login, warmUp } from "./google/auth.js";
import { syncWithGoogle } from "./sync/googleTasksSync.js";
import { maybeRequestNotificationPermissionOnce, updateBadge } from "./badge.js";
import { createTaskItemController } from "./ui/taskItem.js";
import { openTaskEditor } from "./ui/taskEditor.js";
import { openSettingsView } from "./ui/settingsView.js";
import { createInstallGuide } from "./ui/installGuide.js";

/**
 * @typedef {import("./storage/taskStore.js").TodoTask} TodoTask
 * @typedef {import("./storage/taskStore.js").NewTaskInput} NewTaskInput
 */

// 完了/未完了を切り替えた直後は並び替えを少し待ち、その場でグレーになるのを
// 見せてから移動させる。移動後は移動先の行を一瞬ハイライトする。
const SETTLE_DELAY_MS = 800;
const FLASH_MS = 1200;
// 削除は「元に戻す」トーストを出している間は保存せず、消えた時点で確定する。
const UNDO_DELETE_MS = 5000;

/** @returns {boolean} */
function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    /** @type {{ standalone?: boolean }} */ (window.navigator).standalone === true
  );
}

/**
 * @param {string | null} iso
 * @returns {string}
 */
function formatSyncTime(iso) {
  if (!iso) return "未同期";
  const d = new Date(iso);
  return `最終同期 ${d.toLocaleString("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

// ---- DOM 参照 ----
const settingsBtn = /** @type {HTMLButtonElement} */ (
  document.getElementById("settings-btn")
);
const syncTimeEl = /** @type {HTMLSpanElement} */ (
  document.getElementById("sync-time")
);
const syncDotEl = /** @type {HTMLSpanElement} */ (
  document.getElementById("sync-dot")
);
const syncBtn = /** @type {HTMLButtonElement} */ (
  document.getElementById("sync-btn")
);
const syncSpinnerEl = /** @type {HTMLSpanElement} */ (
  document.getElementById("sync-spinner")
);
const syncToastSlot = /** @type {HTMLDivElement} */ (
  document.getElementById("sync-toast-slot")
);
const installGuideSlot = /** @type {HTMLDivElement} */ (
  document.getElementById("install-guide-slot")
);
const emptyEl = /** @type {HTMLParagraphElement} */ (
  document.getElementById("empty-state")
);
const taskListEl = /** @type {HTMLUListElement} */ (
  document.getElementById("task-list")
);
const undoToastSlot = /** @type {HTMLDivElement} */ (
  document.getElementById("undo-toast-slot")
);
const fabBtn = /** @type {HTMLButtonElement} */ (
  document.getElementById("fab-add")
);

// ---- アプリ状態 ----
/** @type {TodoTask[]} */
let tasks = getVisibleTasks();
/** @type {Map<string, boolean>} */
let pending = new Map();
/** @type {string[] | null} */
let frozenOrder = null;
/** @type {Set<string>} */
let flashIds = new Set();
/** @type {string | null} */
let pendingDeleteId = null;

/** @type {number | undefined} */
let settleTimer;
/** @type {number | undefined} */
let flashTimer;
/** @type {number | undefined} */
let deleteTimer;
/** @type {number | undefined} */
let syncMsgTimer;

let syncing = false;
/** @type {string | null} */
let syncMsg = null;
/** @type {string | null} */
let lastSync = getSyncMeta().lastSyncedAt;
let showInstall = !isStandalone() && !getSettings().installGuideDismissed;
let syncReady = false;

/** @type {Map<string, ReturnType<typeof createTaskItemController>>} */
const itemControllers = new Map();

// ---- 描画 ----
/** @returns {TodoTask[]} */
function getDisplayedTasks() {
  const sorted = tasks
    .filter((t) => t.id !== pendingDeleteId)
    .map((t) => (pending.has(t.id) ? { ...t, isCompleted: /** @type {boolean} */ (pending.get(t.id)) } : t))
    .sort((a, b) => {
      if (a.isCompleted !== b.isCompleted) return a.isCompleted ? 1 : -1;
      if (a.isCompleted && b.isCompleted) {
        return a.updatedAt.localeCompare(b.updatedAt);
      }
      const aHas = a.dueDate !== null;
      const bHas = b.dueDate !== null;
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas) {
        return /** @type {string} */ (a.dueDate).localeCompare(
          /** @type {string} */ (b.dueDate),
        );
      }
      return a.updatedAt.localeCompare(b.updatedAt);
    });

  if (!frozenOrder) return sorted;
  const byId = new Map(sorted.map((t) => [t.id, t]));
  const kept = frozenOrder.flatMap((id) => {
    const t = byId.get(id);
    return t ? [t] : [];
  });
  return kept.length === sorted.length ? kept : sorted;
}

function renderSyncBar() {
  syncTimeEl.textContent = formatSyncTime(lastSync);
  const hasUnsynced = isGoogleConfigured() && getAllTasksRaw().some(isPendingSync);
  syncDotEl.hidden = !(hasUnsynced && syncReady);
  syncBtn.disabled = syncing;
  syncSpinnerEl.hidden = !syncing;

  syncToastSlot.innerHTML = "";
  if (syncMsg) {
    const toast = document.createElement("div");
    toast.className = "sync-toast";
    toast.textContent = syncMsg;
    syncToastSlot.appendChild(toast);
  }
}

function renderInstallGuide() {
  installGuideSlot.innerHTML = "";
  if (showInstall) {
    installGuideSlot.appendChild(
      createInstallGuide(() => {
        setSettings({ installGuideDismissed: true });
        showInstall = false;
        renderInstallGuide();
      }),
    );
  }
}

function renderList() {
  const displayed = getDisplayedTasks();
  emptyEl.hidden = displayed.length > 0;
  taskListEl.hidden = displayed.length === 0;

  const displayedIds = new Set(displayed.map((t) => t.id));
  for (const [id, ctrl] of itemControllers) {
    if (!displayedIds.has(id)) {
      ctrl.el.remove();
      itemControllers.delete(id);
    }
  }

  for (const task of displayed) {
    let ctrl = itemControllers.get(task.id);
    if (!ctrl) {
      ctrl = createTaskItemController({
        onToggle: handleToggle,
        onEdit: openEdit,
        onDelete: handleDelete,
      });
      itemControllers.set(task.id, ctrl);
    }
    ctrl.update(task, flashIds.has(task.id));
    taskListEl.appendChild(ctrl.el);
  }
}

/** @param {string | null} prevDeleteId */
function renderUndoToast(prevDeleteId) {
  if (pendingDeleteId === prevDeleteId && undoToastSlot.childElementCount > 0) {
    return;
  }
  undoToastSlot.innerHTML = "";
  if (!pendingDeleteId) return;
  const toast = document.createElement("div");
  toast.className = "undo-toast";
  toast.setAttribute("role", "status");
  const span = document.createElement("span");
  span.textContent = "タスクを削除しました";
  const btn = document.createElement("button");
  btn.className = "undo-btn";
  btn.type = "button";
  btn.textContent = "元に戻す";
  btn.addEventListener("click", undoDelete);
  toast.append(span, btn);
  undoToastSlot.appendChild(toast);
}

function renderAll() {
  renderSyncBar();
  renderList();
}

// ---- タスク操作 ----
function refresh() {
  tasks = getVisibleTasks();
  void updateBadge();
  renderAll();
}

/** @param {NewTaskInput} input */
function add(input) {
  createTask(input);
  refresh();
}

/**
 * @param {string} id
 * @param {Partial<Omit<TodoTask, "id" | "createdAt">>} patch
 */
function edit(id, patch) {
  updateTask(id, patch);
  refresh();
}

/** @param {string} id */
function remove(id) {
  deleteTask(id);
  refresh();
}

/** @returns {string[]} */
function commitPending() {
  window.clearTimeout(settleTimer);
  const changes = pending;
  pending = new Map();
  frozenOrder = null;
  /** @type {string[]} */
  const committed = [];
  for (const [id, isCompleted] of changes) {
    const stored = tasks.find((t) => t.id === id);
    if (!stored || stored.isCompleted === isCompleted) continue;
    edit(id, { isCompleted });
    committed.push(id);
  }
  if (committed.length === 0) {
    renderList();
  }
  return committed;
}

function settle() {
  const moved = commitPending();
  if (moved.length === 0) return;
  flashIds = new Set(moved);
  renderList();
  window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flashIds = new Set();
    renderList();
  }, FLASH_MS);
}

function commitDelete() {
  window.clearTimeout(deleteTimer);
  const id = pendingDeleteId;
  if (id === null) return;
  const prev = pendingDeleteId;
  pendingDeleteId = null;
  renderUndoToast(prev);
  remove(id);
}

function undoDelete() {
  window.clearTimeout(deleteTimer);
  const prev = pendingDeleteId;
  pendingDeleteId = null;
  renderUndoToast(prev);
  renderList();
}

/** @param {string} id */
function handleToggle(id) {
  const task = tasks.find((t) => t.id === id);
  if (!task) return;
  const next = new Map(pending);
  const shown = next.get(id) ?? task.isCompleted;
  if (!shown === task.isCompleted) next.delete(id);
  else next.set(id, !shown);
  pending = next;
  window.clearTimeout(settleTimer);
  if (next.size === 0) {
    frozenOrder = null;
    renderList();
    return;
  }
  if (!frozenOrder) {
    frozenOrder = getDisplayedTasks().map((t) => t.id);
  }
  renderList();
  settleTimer = window.setTimeout(settle, SETTLE_DELAY_MS);
}

/** @param {string} id */
function handleDelete(id) {
  commitDelete();
  const prev = pendingDeleteId;
  pendingDeleteId = id;
  renderUndoToast(prev);
  renderList();
  deleteTimer = window.setTimeout(commitDelete, UNDO_DELETE_MS);
}

/**
 * @param {string | null} msg
 * @param {number} [durationMs]
 */
function showSyncMsg(msg, durationMs) {
  window.clearTimeout(syncMsgTimer);
  syncMsg = msg;
  renderSyncBar();
  if (msg && durationMs) {
    syncMsgTimer = window.setTimeout(() => {
      syncMsg = null;
      renderSyncBar();
    }, durationMs);
  }
}

async function handleSync() {
  if (syncing) return;
  commitPending();
  commitDelete();
  if (!isGoogleConfigured()) {
    showSyncMsg("Google 未設定のため同期できません", 3000);
    return;
  }
  syncing = true;
  renderSyncBar();
  try {
    if (!isLoggedIn()) {
      await login(true);
    }
    const result = await syncWithGoogle();
    lastSync = getSyncMeta().lastSyncedAt;
    refresh();
    const pushed = result.pushedNew + result.pushedUpdated + result.pushedDeleted;
    const pulled = result.pulledNew + result.pulledUpdated + result.pulledDeleted;
    showSyncMsg(
      result.errors.length
        ? `同期に一部失敗（${result.errors.length}件）`
        : `同期完了 ↑${pushed} ↓${pulled}`,
      4000,
    );
  } catch (e) {
    showSyncMsg(`同期失敗: ${e instanceof Error ? e.message : String(e)}`, 4000);
  } finally {
    syncing = false;
    renderSyncBar();
  }
}

function openNew() {
  openTaskEditor({
    initial: null,
    onSave: (input) => add(input),
    onCancel: () => {},
  });
}

/** @param {TodoTask} task */
function openEdit(task) {
  openTaskEditor({
    initial: task,
    onSave: (input) =>
      edit(task.id, {
        name: input.name.trim(),
        detail: input.detail,
        dueDate: input.dueDate,
      }),
    onCancel: () => {},
  });
}

// ---- イベント登録 ----
settingsBtn.addEventListener("click", () => {
  openSettingsView({
    onClose: () => {},
    onDataChanged: () => {
      lastSync = getSyncMeta().lastSyncedAt;
      refresh();
    },
  });
});

syncBtn.addEventListener("click", () => {
  void handleSync();
});

fabBtn.addEventListener("click", openNew);

const flushPending = () => {
  if (pending.size > 0) commitPending();
  commitDelete();
};

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void updateBadge();
  } else if (document.visibilityState === "hidden") {
    flushPending();
  }
});

window.addEventListener("pagehide", flushPending);

// ---- 初期化 ----
renderInstallGuide();
renderAll();
void maybeRequestNotificationPermissionOnce();
void updateBadge();
void warmUp().finally(() => {
  syncReady = true;
  renderSyncBar();
});
