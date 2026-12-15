// @ts-check
import { STORAGE_KEYS } from "../config.js";

/**
 * @typedef {Object} SyncMeta
 * @property {string | null} lastSyncedAt 前回同期（pull 成功）の完了時刻。null なら次回は全件取得
 * @property {string | null} [pullCursor] 次回の差分取得に使う updatedMin
 * @property {string | null} taskListId 同期対象リスト
 * @property {string | null} [accountEmail] 最後に同期した Google アカウント
 */

/** @type {SyncMeta} */
const DEFAULT = {
  lastSyncedAt: null,
  pullCursor: null,
  taskListId: null,
  accountEmail: null,
};

/** @returns {SyncMeta} */
export function getSyncMeta() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.syncMeta);
    if (!raw) return { ...DEFAULT };
    return { ...DEFAULT, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT };
  }
}

/**
 * @param {Partial<SyncMeta>} patch
 * @returns {SyncMeta}
 */
export function setSyncMeta(patch) {
  const next = { ...getSyncMeta(), ...patch };
  localStorage.setItem(STORAGE_KEYS.syncMeta, JSON.stringify(next));
  return next;
}
