// @ts-check
import { STORAGE_KEYS } from "../config.js";

/**
 * @typedef {Object} Settings
 * @property {boolean} notificationRequested 通知許可を一度でもリクエストしたか
 * @property {boolean} installGuideDismissed ホーム画面追加案内を閉じたか
 */

/** @type {Settings} */
const DEFAULT = {
  notificationRequested: false,
  installGuideDismissed: false,
};

/** @returns {Settings} */
export function getSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.settings);
    if (!raw) return { ...DEFAULT };
    return { ...DEFAULT, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT };
  }
}

/**
 * @param {Partial<Settings>} patch
 * @returns {Settings}
 */
export function setSettings(patch) {
  const next = { ...getSettings(), ...patch };
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(next));
  return next;
}
