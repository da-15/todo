// @ts-check
import { isGoogleConfigured } from "../config.js";
import { isLoggedIn, login, logout, onAuthChange } from "../google/auth.js";
import { requestNotificationPermission } from "../badge.js";
import { setSyncMeta } from "../storage/syncMeta.js";
import { clearAllTasks } from "../storage/taskStore.js";
import { isSyncing, syncWithGoogle, waitForSyncIdle } from "../sync/googleTasksSync.js";

/**
 * 設定モーダルを開く。
 * @param {{
 *   onClose: () => void,
 *   onDataChanged: () => void,
 * }} opts
 * @returns {() => void}
 */
export function openSettingsView({ onClose, onDataChanged }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const modal = document.createElement("div");
  modal.className = "modal";
  modal.addEventListener("click", (e) => e.stopPropagation());
  backdrop.appendChild(modal);

  let loggedIn = isLoggedIn();
  let busy = false;
  /** @type {string | null} */
  let error = null;
  /** @type {NotificationPermission | "unsupported"} */
  let notifPerm = "Notification" in window ? Notification.permission : "unsupported";

  const close = () => {
    unsubAuth();
    backdrop.remove();
    onClose();
  };
  backdrop.addEventListener("click", close);

  const ensureLogin = async () => {
    if (!isLoggedIn()) await login(true);
  };

  const handleLogin = async () => {
    busy = true;
    error = null;
    render();
    try {
      await login(true);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      render();
    }
  };

  const handleNotif = async () => {
    notifPerm = await requestNotificationPermission();
    render();
  };

  const handleFullResync = async () => {
    if (!isGoogleConfigured()) return;
    busy = true;
    error = null;
    render();
    try {
      await ensureLogin();
      await waitForSyncIdle();
      setSyncMeta({ lastSyncedAt: null });
      const r = await syncWithGoogle();
      onDataChanged();
      error = r.errors.length
        ? `一部失敗（${r.errors.length}件）`
        : "全件取り直し完了";
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      render();
    }
  };

  const handleResetLocal = async () => {
    if (
      !confirm(
        "ローカルのタスクをすべて消去し、Google から取り直します。\n" +
          "Google に同期されていないタスクは失われます。続けますか？",
      )
    ) {
      return;
    }
    busy = true;
    error = null;
    render();
    try {
      if (isSyncing()) await waitForSyncIdle();
      clearAllTasks();
      setSyncMeta({ lastSyncedAt: null });
      onDataChanged();
      if (isGoogleConfigured()) {
        await ensureLogin();
        const r = await syncWithGoogle();
        onDataChanged();
        error = r.errors.length
          ? `取り直しで一部失敗（${r.errors.length}件）`
          : "初期化して取り直し完了";
      } else {
        error = "ローカルを初期化しました";
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      render();
    }
  };

  function render() {
    modal.innerHTML = "";

    const h2 = document.createElement("h2");
    h2.textContent = "設定";
    modal.appendChild(h2);

    // --- Google Tasks 連携 ---
    const secGoogle = document.createElement("section");
    secGoogle.className = "settings-section";
    secGoogle.innerHTML = "<h3>Google Tasks 連携</h3>";

    if (!isGoogleConfigured()) {
      const p = document.createElement("p");
      p.className = "muted";
      p.innerHTML =
        "クライアント ID が未設定です。<code>js/config.js</code> に " +
        "<code>GOOGLE_CLIENT_ID</code> を設定してください。";
      secGoogle.appendChild(p);
    } else if (loggedIn) {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "連携済み。";
      const btn = document.createElement("button");
      btn.className = "btn-ghost";
      btn.type = "button";
      btn.textContent = "ログアウト";
      btn.addEventListener("click", () => logout());
      secGoogle.append(p, btn);
    } else {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent =
        "未連携。ログインすると Google Tasks と双方向同期します。" +
        "未ログインでもローカルのみで利用できます。";
      const btn = document.createElement("button");
      btn.className = "btn-primary";
      btn.type = "button";
      btn.disabled = busy;
      btn.textContent = busy ? "処理中…" : "Google でログイン";
      btn.addEventListener("click", handleLogin);
      secGoogle.append(p, btn);
    }
    if (error) {
      const errP = document.createElement("p");
      errP.className = "error";
      errP.textContent = error;
      secGoogle.appendChild(errP);
    }
    modal.appendChild(secGoogle);

    // --- 通知 / バッジ ---
    const secNotif = document.createElement("section");
    secNotif.className = "settings-section";
    secNotif.innerHTML = "<h3>通知 / バッジ</h3>";

    if (notifPerm === "unsupported") {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent = "この環境では通知に未対応です。";
      secNotif.appendChild(p);
    } else if (notifPerm === "granted") {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent =
        "許可済み。未完了のタスク数をバッジ表示します。" +
        "バッジをやめるにはOSのアプリ設定から通知を無効にしてください。";
      secNotif.appendChild(p);
    } else {
      const p = document.createElement("p");
      p.className = "muted";
      p.textContent =
        "バッジ表示には通知許可が必要です（iOS 16.4 以降）。" +
        (notifPerm === "denied"
          ? " 現在は拒否されています。OSのアプリ設定から許可してください。"
          : "");
      secNotif.appendChild(p);
      if (notifPerm === "default") {
        const btn = document.createElement("button");
        btn.className = "btn-primary";
        btn.type = "button";
        btn.textContent = "通知を許可する";
        btn.addEventListener("click", handleNotif);
        secNotif.appendChild(btn);
      }
    }
    modal.appendChild(secNotif);

    // --- ホーム画面に追加 ---
    const secHome = document.createElement("section");
    secHome.className = "settings-section";
    secHome.innerHTML = `
      <h3>ホーム画面に追加（iOS）</h3>
      <p class="muted">
        Safari の共有ボタン →「ホーム画面に追加」でインストールすると、
        スタンドアロン起動とバッジが有効になります。
      </p>
    `;
    modal.appendChild(secHome);

    // --- トラブル時のリセット ---
    const secReset = document.createElement("section");
    secReset.className = "settings-section";
    secReset.innerHTML = `
      <h3>トラブル時のリセット</h3>
      <p class="muted">同期エラーが解消しないときに使います。</p>
    `;

    const resetBtns = document.createElement("div");
    resetBtns.className = "reset-buttons";

    const resyncBtn = document.createElement("button");
    resyncBtn.className = "btn-ghost";
    resyncBtn.type = "button";
    resyncBtn.disabled = busy || !isGoogleConfigured();
    resyncBtn.textContent = "全件を取り直す（安全）";
    resyncBtn.addEventListener("click", handleFullResync);

    const resetLocalBtn = document.createElement("button");
    resetLocalBtn.className = "btn-danger";
    resetLocalBtn.type = "button";
    resetLocalBtn.disabled = busy;
    resetLocalBtn.textContent = "ローカルを初期化して取り直す";
    resetLocalBtn.addEventListener("click", handleResetLocal);

    resetBtns.append(resyncBtn, resetLocalBtn);
    secReset.appendChild(resetBtns);

    const resetNote = document.createElement("p");
    resetNote.className = "muted small";
    resetNote.textContent =
      "「全件を取り直す」はタスクを残したまま Google と再照合します。" +
      "それでも直らないときだけ「ローカルを初期化」を使ってください" +
      "（未同期のタスクは失われます）。";
    secReset.appendChild(resetNote);

    if (error) {
      const errP = document.createElement("p");
      errP.className = "error";
      errP.textContent = error;
      secReset.appendChild(errP);
    }
    modal.appendChild(secReset);

    // --- 閉じる ---
    const actions = document.createElement("div");
    actions.className = "modal-actions";
    const closeBtn = document.createElement("button");
    closeBtn.className = "btn-primary";
    closeBtn.type = "button";
    closeBtn.textContent = "閉じる";
    closeBtn.addEventListener("click", close);
    actions.appendChild(closeBtn);
    modal.appendChild(actions);
  }

  const unsubAuth = onAuthChange((next) => {
    loggedIn = next;
    render();
  });

  render();
  document.body.appendChild(backdrop);

  return close;
}
