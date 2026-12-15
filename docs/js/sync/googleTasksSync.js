// @ts-check
// Google Tasks との双方向同期。UI から独立し、単体でテストしやすいよう純粋に近い形で書く。
// 安全側の方針: 競合は last-write-wins だが、各操作をログに残し、意図しない消失を検知しやすくする。
import {
  getAllTasksRaw,
  saveAllRaw,
  isPendingSync,
} from "../storage/taskStore.js";
import { getSyncMeta, setSyncMeta } from "../storage/syncMeta.js";
import {
  deleteTask as apiDeleteTask,
  getDefaultTaskListId,
  insertTask,
  listTasks,
  patchTask,
  TasksApiError,
} from "../google/tasksApi.js";
import { fetchUserEmail } from "../google/auth.js";

/**
 * @typedef {import("../storage/taskStore.js").TodoTask} TodoTask
 * @typedef {import("../google/tasksApi.js").GoogleTask} GoogleTask
 *
 * @typedef {Object} SyncResult
 * @property {number} pushedNew
 * @property {number} pushedUpdated
 * @property {number} pushedDeleted
 * @property {number} pulledNew
 * @property {number} pulledUpdated
 * @property {number} pulledDeleted
 * @property {string[]} errors
 * @property {string[]} log
 * @property {string} finishedAt
 */

// ---- 変換 ----
/** @param {string | null} dueDate */
function dueDateToRfc3339(dueDate) {
  if (!dueDate) return "";
  return `${dueDate}T00:00:00.000Z`;
}

/**
 * @param {string | undefined} due
 * @returns {string | null}
 */
function rfc3339ToDueDate(due) {
  if (!due) return null;
  return due.slice(0, 10);
}

/**
 * @param {TodoTask} task
 * @returns {Partial<GoogleTask>}
 */
function localToGoogleBody(task) {
  return {
    title: task.name,
    notes: task.detail ?? "",
    status: task.isCompleted ? "completed" : "needsAction",
    due: dueDateToRfc3339(task.dueDate),
  };
}

/**
 * @param {TodoTask} local
 * @param {GoogleTask} remote
 */
function isNewerRemote(local, remote) {
  const r = remote.updated ? Date.parse(remote.updated) : 0;
  const l = Date.parse(local.updatedAt);
  return r >= l;
}

const PULL_OVERLAP_MS = 5 * 60_000;

/**
 * 同期中（API 待ちの間）にユーザーが行ったローカル変更を、同期結果に合流させる。
 * @param {TodoTask[]} synced
 * @param {Map<string, string>} snapshot
 * @returns {TodoTask[]}
 */
function mergeConcurrentEdits(synced, snapshot) {
  const current = getAllTasksRaw();
  const currentById = new Map(current.map((t) => [t.id, t]));
  const syncedIds = new Set(synced.map((t) => t.id));
  const now = new Date().toISOString();
  /** @type {TodoTask[]} */
  const out = [];

  for (const t of synced) {
    if (!snapshot.has(t.id)) {
      out.push(t);
      continue;
    }
    const cur = currentById.get(t.id);
    if (!cur) {
      if (t.googleTaskId) out.push({ ...t, isDeleted: true, updatedAt: now });
      continue;
    }
    if (cur.updatedAt === snapshot.get(t.id)) {
      out.push(t);
      continue;
    }
    out.push({
      ...cur,
      googleTaskId: t.googleTaskId ?? cur.googleTaskId,
      googleTaskListId: t.googleTaskListId ?? cur.googleTaskListId,
      syncedAt: null,
    });
  }

  for (const cur of current) {
    if (syncedIds.has(cur.id)) continue;
    if (!snapshot.has(cur.id)) {
      out.push(cur);
    } else if (cur.updatedAt !== snapshot.get(cur.id) && !cur.isDeleted) {
      out.push({ ...cur, googleTaskId: null, googleTaskListId: null, syncedAt: null });
    }
  }
  return out;
}

// ---- メイン ----
/** @type {Promise<SyncResult> | null} */
let inFlight = null;

/**
 * @param {string} token
 * @returns {Promise<SyncResult>}
 */
export function syncWithGoogle(token) {
  if (!inFlight) {
    inFlight = runSync(token).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

/** @returns {boolean} */
export function isSyncing() {
  return inFlight !== null;
}

/** @returns {Promise<void>} */
export async function waitForSyncIdle() {
  while (inFlight) {
    await inFlight.catch(() => {});
  }
}

/**
 * @param {string} token
 * @returns {Promise<SyncResult>}
 */
async function runSync(token) {
  /** @type {SyncResult} */
  const result = {
    pushedNew: 0,
    pushedUpdated: 0,
    pushedDeleted: 0,
    pulledNew: 0,
    pulledUpdated: 0,
    pulledDeleted: 0,
    errors: [],
    log: [],
    finishedAt: "",
  };

  const meta = getSyncMeta();
  const emailPromise = fetchUserEmail(token);
  const listId = meta.taskListId ?? (await getDefaultTaskListId(token));
  const lastSync = meta.lastSyncedAt ? (meta.pullCursor ?? meta.lastSyncedAt) : null;

  let tasks = getAllTasksRaw();
  const snapshot = new Map(tasks.map((t) => [t.id, t.updatedAt]));
  /** @type {Set<string>} */
  const pushedGoogleIds = new Set();

  /** @param {unknown} e */
  const isGone = (e) =>
    e instanceof TasksApiError && (e.status === 404 || e.status === 410);

  /** @type {Set<string>} */
  const deletedIds = new Set();
  let authLost = false;

  // ===== 1. PUSH: ローカル変更を Google へ =====
  for (const task of tasks) {
    if (authLost) break;
    try {
      if (task.isDeleted) {
        if (task.googleTaskId) {
          try {
            await apiDeleteTask(token, task.googleTaskListId ?? listId, task.googleTaskId);
            result.pushedDeleted++;
            result.log.push(`delete → Google: ${task.name}`);
          } catch (e) {
            if (isGone(e)) {
              result.log.push(`delete → Google(既に削除済): ${task.name}`);
            } else {
              throw e;
            }
          }
        }
        deletedIds.add(task.id);
        continue;
      }

      const changedSinceSync = isPendingSync(task);

      if (!task.googleTaskId) {
        const created = await insertTask(token, listId, localToGoogleBody(task));
        task.googleTaskId = created.id;
        task.googleTaskListId = listId;
        task.syncedAt = created.updated ?? new Date().toISOString();
        pushedGoogleIds.add(created.id);
        result.pushedNew++;
        result.log.push(`insert → Google: ${task.name}`);
      } else if (changedSinceSync) {
        try {
          const updated = await patchTask(
            token,
            task.googleTaskListId ?? listId,
            task.googleTaskId,
            localToGoogleBody(task),
          );
          task.syncedAt = updated.updated ?? new Date().toISOString();
          pushedGoogleIds.add(task.googleTaskId);
          result.pushedUpdated++;
          result.log.push(`patch → Google: ${task.name}`);
        } catch (e) {
          if (isGone(e)) {
            task.googleTaskId = null;
            task.googleTaskListId = null;
            task.syncedAt = null;
            const created = await insertTask(token, listId, localToGoogleBody(task));
            task.googleTaskId = created.id;
            task.googleTaskListId = listId;
            task.syncedAt = created.updated ?? new Date().toISOString();
            pushedGoogleIds.add(created.id);
            result.pushedNew++;
            result.log.push(`再登録 → Google: ${task.name}`);
          } else {
            throw e;
          }
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      result.errors.push(`push 失敗 (${task.name}): ${msg}`);
      if (e instanceof TasksApiError && e.status === 401) authLost = true;
    }
  }
  if (authLost) {
    result.errors.push("認証が切れたため同期を中断しました。もう一度同期してください");
  }

  tasks = tasks.filter((t) => !t.isDeleted || !deletedIds.has(t.id));

  // ===== 2. PULL: Google から差分取得 =====
  const isFullPull = !lastSync;
  /** @type {GoogleTask[]} */
  let remoteTasks = [];
  let pullOk = false;
  const nextSyncFrom = new Date(Date.now() - PULL_OVERLAP_MS).toISOString();
  try {
    if (authLost) throw new Error("認証切れのため中止");
    remoteTasks = await listTasks(token, listId, {
      updatedMin: lastSync ?? undefined,
    });
    pullOk = true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    result.errors.push(`pull 失敗: ${msg}`);
  }

  /** @type {Map<string, TodoTask>} */
  const byGoogleId = new Map();
  for (const t of tasks) {
    if (t.googleTaskId) byGoogleId.set(t.googleTaskId, t);
  }

  for (const remote of remoteTasks) {
    if (pushedGoogleIds.has(remote.id)) continue;

    const local = byGoogleId.get(remote.id);

    if (remote.deleted) {
      if (local) {
        tasks = tasks.filter((t) => t.id !== local.id);
        byGoogleId.delete(remote.id);
        result.pulledDeleted++;
        result.log.push(`delete ← Google: ${local.name}`);
      }
      continue;
    }

    if (!local) {
      const now = new Date().toISOString();
      const due = rfc3339ToDueDate(remote.due);
      /** @type {TodoTask} */
      const newTask = {
        id: crypto.randomUUID(),
        name: remote.title ?? "(無題)",
        detail: remote.notes ?? "",
        type: due ? "scheduled" : "simple",
        isCompleted: remote.status === "completed",
        dueDate: due,
        googleTaskId: remote.id,
        googleTaskListId: listId,
        isDeleted: false,
        syncedAt: remote.updated ?? now,
        createdAt: remote.updated ?? now,
        updatedAt: remote.updated ?? now,
      };
      tasks.push(newTask);
      byGoogleId.set(remote.id, newTask);
      result.pulledNew++;
      result.log.push(`create ← Google: ${newTask.name}`);
      continue;
    }

    const localChangedSinceSync = isPendingSync(local);

    if (
      !localChangedSinceSync &&
      remote.updated &&
      local.syncedAt &&
      Date.parse(remote.updated) === Date.parse(local.syncedAt)
    ) {
      continue;
    }
    if (localChangedSinceSync && !isNewerRemote(local, remote)) {
      result.log.push(`conflict: ローカル優先 (${local.name})`);
      continue;
    }

    const due = rfc3339ToDueDate(remote.due);
    const before = JSON.stringify(local);
    local.name = remote.title ?? local.name;
    local.detail = remote.notes ?? "";
    local.dueDate = due;
    local.type = due ? "scheduled" : "simple";
    local.isCompleted = remote.status === "completed";
    local.syncedAt = remote.updated ?? new Date().toISOString();
    local.updatedAt = remote.updated ?? new Date().toISOString();
    if (JSON.stringify(local) !== before) {
      result.pulledUpdated++;
      result.log.push(`update ← Google: ${local.name}`);
    }
  }

  // ===== 3. PRUNE =====
  if (isFullPull && pullOk) {
    const remoteIds = new Set(remoteTasks.map((r) => r.id));
    const before = tasks.length;
    tasks = tasks.filter((t) => {
      if (!t.googleTaskId) return true;
      if (t.googleTaskListId && t.googleTaskListId !== listId) return true;
      if (pushedGoogleIds.has(t.googleTaskId)) return true;
      const exists = remoteIds.has(t.googleTaskId);
      if (!exists) result.log.push(`prune(Google に無し): ${t.name}`);
      return exists;
    });
    result.pulledDeleted += before - tasks.length;
  }

  saveAllRaw(mergeConcurrentEdits(tasks, snapshot));
  const finishedAt = new Date().toISOString();
  const accountEmail = await emailPromise;
  setSyncMeta({
    ...(pullOk
      ? { lastSyncedAt: finishedAt, pullCursor: nextSyncFrom, taskListId: listId }
      : { taskListId: listId }),
    ...(accountEmail ? { accountEmail } : {}),
  });
  result.finishedAt = finishedAt;

  if (result.log.length) console.info("[sync]", result.log);
  if (result.errors.length) console.warn("[sync errors]", result.errors);

  return result;
}
