// @ts-check
import { countUncompleted } from "./storage/taskStore.js";
import { getSettings, setSettings } from "./storage/settings.js";

/**
 * 未完了タスク件数をアプリアイコンのバッジに反映する。
 * @returns {Promise<void>}
 */
export async function updateBadge() {
  const count = countUncompleted();
  try {
    if ("setAppBadge" in navigator) {
      if (count > 0) {
        await navigator.setAppBadge(count);
      } else if ("clearAppBadge" in navigator) {
        await navigator.clearAppBadge();
      }
    }
  } catch (e) {
    // 権限・対応状況により失敗しても無視（フォールバック: バッジなしで動作）
    console.warn("badge: 更新に失敗", e);
  }
}

/**
 * 通知許可をリクエストする。iOS PWA ではバッジ表示に通知許可が前提となる。
 * 拒否されてもアプリはバッジなしで通常動作する。
 * @returns {Promise<NotificationPermission>}
 */
export async function requestNotificationPermission() {
  setSettings({ notificationRequested: true });
  if (!("Notification" in window)) return "denied";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/**
 * 初回のみ通知許可を自動リクエストする。
 * @returns {Promise<void>}
 */
export async function maybeRequestNotificationPermissionOnce() {
  const { notificationRequested } = getSettings();
  if (!notificationRequested) {
    await requestNotificationPermission();
  }
}
