// @ts-check
// localStorage への読み書きを集約するリポジトリ層。
// UI からは直接 localStorage を触らず、このモジュール経由でのみアクセスする。
import { STORAGE_KEYS } from "../config.js";

/**
 * @typedef {"simple" | "scheduled"} TaskType
 *
 * @typedef {Object} TodoTask
 * @property {string} id ローカル ID。crypto.randomUUID()
 * @property {string} name タスク名（必須）
 * @property {string} detail タスク詳細（任意）
 * @property {TaskType} type due の有無と連動
 * @property {boolean} isCompleted
 * @property {string | null} dueDate ISO 8601（YYYY-MM-DD）。scheduled のときのみ
 * @property {string | null} googleTaskId 対応する Google タスク ID
 * @property {string | null} googleTaskListId 対応するリスト ID
 * @property {boolean} isDeleted tombstone（削除同期用）
 * @property {string | null} syncedAt 最終同期時刻
 * @property {string} createdAt ISO 8601
 * @property {string} updatedAt ISO 8601（競合解決に使用）
 *
 * @typedef {Object} NewTaskInput
 * @property {string} name
 * @property {string} detail
 * @property {string | null} dueDate
 */

/** @returns {TodoTask[]} */
function readAll() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.tasks);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch (e) {
    console.error("taskStore: 読み込み失敗", e);
    return [];
  }
}

/** @param {TodoTask[]} tasks */
function writeAll(tasks) {
  localStorage.setItem(STORAGE_KEYS.tasks, JSON.stringify(tasks));
}

/**
 * tombstone を除いた表示用タスク一覧
 * @returns {TodoTask[]}
 */
export function getVisibleTasks() {
  return readAll().filter((t) => !t.isDeleted);
}

/**
 * tombstone を含む全タスク（同期処理用）
 * @returns {TodoTask[]}
 */
export function getAllTasksRaw() {
  return readAll();
}

/**
 * Google にまだ反映されていないローカル変更があるか（＝未同期）。
 * 一度も同期していない（syncedAt が null）か、最終同期後に更新された場合 true。
 * UI のインジケータと同期処理のプッシュ判定で同じ基準を使う。
 * @param {TodoTask} task
 * @returns {boolean}
 */
export function isPendingSync(task) {
  return !task.syncedAt || Date.parse(task.updatedAt) > Date.parse(task.syncedAt);
}

/** @param {TodoTask[]} tasks */
export function saveAllRaw(tasks) {
  writeAll(tasks);
}

/**
 * 予定日の有無で type を導出する（UI 上のカテゴリ分けは廃止）。
 * @param {string | null} dueDate
 * @returns {TaskType}
 */
function deriveType(dueDate) {
  return dueDate ? "scheduled" : "simple";
}

/**
 * @param {NewTaskInput} input
 * @returns {TodoTask}
 */
export function createTask(input) {
  const now = new Date().toISOString();
  /** @type {TodoTask} */
  const task = {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    detail: input.detail,
    type: deriveType(input.dueDate),
    isCompleted: false,
    dueDate: input.dueDate,
    googleTaskId: null,
    googleTaskListId: null,
    isDeleted: false,
    syncedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const tasks = readAll();
  tasks.push(task);
  writeAll(tasks);
  return task;
}

/**
 * @param {string} id
 * @param {Partial<Omit<TodoTask, "id" | "createdAt">>} patch
 * @returns {TodoTask | null}
 */
export function updateTask(id, patch) {
  const tasks = readAll();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx === -1) return null;
  /** @type {TodoTask} */
  const updated = {
    ...tasks[idx],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  // type は常に dueDate の有無から導出する
  updated.type = deriveType(updated.dueDate);
  tasks[idx] = updated;
  writeAll(tasks);
  return updated;
}

/**
 * @param {string} id
 * @returns {TodoTask | null}
 */
export function toggleComplete(id) {
  const task = readAll().find((t) => t.id === id);
  if (!task) return null;
  return updateTask(id, { isCompleted: !task.isCompleted });
}

/**
 * 削除。Google と紐付いていれば tombstone として残し、次回同期で
 * Google 側を delete する。未同期（googleTaskId なし）なら物理削除。
 * @param {string} id
 */
export function deleteTask(id) {
  const tasks = readAll();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const task = tasks[idx];
  if (task.googleTaskId) {
    tasks[idx] = {
      ...task,
      isDeleted: true,
      updatedAt: new Date().toISOString(),
    };
  } else {
    tasks.splice(idx, 1);
  }
  writeAll(tasks);
}

/**
 * 未完了タスクの件数（バッジ用）
 * @returns {number}
 */
export function countUncompleted() {
  return readAll().filter((t) => !t.isDeleted && !t.isCompleted).length;
}

/** ローカルのタスクを全消去する（Google 側には触れない）。 */
export function clearAllTasks() {
  writeAll([]);
}
