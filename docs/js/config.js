// @ts-check

// ビルドなし構成のため、公開用の OAuth クライアント ID をここに設定する。
// Google Tasks 連携を使わない場合は空文字 "" にする。
export const GOOGLE_CLIENT_ID =
  "672583368276-j10rtoj7pv4109hk6461oi65mvgrfkgv.apps.googleusercontent.com";

export const GOOGLE_TASKS_SCOPE =
  "https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/userinfo.email";

/** @returns {boolean} */
export const isGoogleConfigured = () => GOOGLE_CLIENT_ID.length > 0;

// localStorage キー
export const STORAGE_KEYS = /** @type {const} */ ({
  tasks: "todo-tasks",
  syncMeta: "todo-sync-meta",
  settings: "todo-settings",
});
