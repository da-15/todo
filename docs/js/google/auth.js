// @ts-check
// Google Identity Services (GIS) の OAuth 2.0 トークンフロー（SPA 向け）。
// アクセストークンはメモリ保持のみとし、localStorage には保存しない（セキュリティ上の配慮）。
// GIS はリフレッシュトークンを発行せず、トークンは約1時間で失効するため、
// 再起動・失効後の同期時には再認証が必要になる。
import { GOOGLE_CLIENT_ID, GOOGLE_TASKS_SCOPE, isGoogleConfigured } from "../config.js";

/**
 * @typedef {Object} TokenResponse
 * @property {string} [access_token]
 * @property {number} [expires_in]
 * @property {string} [error]
 *
 * @typedef {Object} GisError
 * @property {string} [type]
 * @property {string} [message]
 *
 * @typedef {Object} TokenClient
 * @property {(overrides?: { prompt?: string }) => void} requestAccessToken
 * @property {(resp: TokenResponse) => void} callback
 */

/** @type {TokenClient | null} */
let tokenClient = null;
/** @type {string | null} */
let accessToken = null;
let tokenExpiresAt = 0; // epoch ms

// 旧実装が保存していた「認可済み」フラグ。現在は使わないので起動時に掃除だけする。
try {
  localStorage.removeItem("todo.googleConsented");
} catch {
  /* localStorage 不可（プライベートモード等）は無視 */
}

// トークン失効の何分前から「失効扱い」にするか。
const EXPIRY_MARGIN_MS = 5 * 60_000;

/** @type {((err: GisError) => void) | null} */
let activeErrorHandler = null;

/** @type {Set<(loggedIn: boolean) => void>} */
const listeners = new Set();

/**
 * @param {(loggedIn: boolean) => void} cb
 * @returns {() => void}
 */
export function onAuthChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function notify() {
  const v = isLoggedIn();
  listeners.forEach((cb) => cb(v));
}

/** @returns {any} */
function getGisOAuth2() {
  return /** @type {any} */ (window).google?.accounts?.oauth2;
}

function waitForGis(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      if (getGisOAuth2()) return resolve(undefined);
      if (Date.now() - start > timeoutMs) {
        return reject(new Error("Google Identity Services の読み込みに失敗しました"));
      }
      setTimeout(tick, 100);
    };
    tick();
  });
}

/** @returns {TokenClient | null} */
function initClientSync() {
  if (tokenClient) return tokenClient;
  if (!isGoogleConfigured()) return null;
  const oauth2 = getGisOAuth2();
  if (!oauth2) return null;
  tokenClient = oauth2.initTokenClient({
    client_id: GOOGLE_CLIENT_ID,
    scope: GOOGLE_TASKS_SCOPE,
    callback: () => {},
    error_callback: (/** @type {GisError} */ err) => activeErrorHandler?.(err),
  });
  return tokenClient;
}

/**
 * 起動時に GIS クライアントを事前初期化しておく。
 * これにより login() が requestAccessToken を「同期的に」呼べるようになり、
 * タップ/クリックのユーザー操作スタック内でポップアップを開ける
 * （iOS は await を挟むとポップアップをブロックするため）。
 * @returns {Promise<void>}
 */
export async function warmUp() {
  if (!isGoogleConfigured() || tokenClient) return;
  try {
    await waitForGis();
    initClientSync();
  } catch {
    /* 起動時の事前初期化失敗は無視（login 時に再試行） */
  }
}

/** @returns {boolean} */
export function isLoggedIn() {
  return !!accessToken && Date.now() < tokenExpiresAt;
}

/**
 * アクセストークンを取得する。
 * @param {boolean} [interactive=true] true ならユーザーに同意ダイアログを表示しうる。
 * @returns {Promise<string>}
 */
export function login(interactive = true) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutMs = interactive ? 25_000 : 10_000;
    /** @param {() => void} fn */
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeErrorHandler = null;
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error("認証がタイムアウトしました")));
    }, timeoutMs);

    /** @param {TokenClient} client */
    const requestWith = (client) => {
      const silent = !interactive;
      client.callback = (resp) => {
        finish(() => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error ?? "アクセストークンの取得に失敗しました"));
            return;
          }
          accessToken = resp.access_token;
          tokenExpiresAt =
            Date.now() + (resp.expires_in ?? 3600) * 1000 - EXPIRY_MARGIN_MS;
          notify();
          resolve(accessToken);
        });
      };
      activeErrorHandler = (err) => {
        finish(() => reject(new Error(describeGisError(err))));
      };
      client.requestAccessToken({ prompt: silent ? "none" : "" });
    };

    if (!isGoogleConfigured()) {
      settled = true;
      clearTimeout(timer);
      reject(new Error("Google クライアント ID が未設定です（js/config.js）"));
      return;
    }

    const client = initClientSync();
    if (client) {
      requestWith(client);
    } else {
      waitForGis()
        .then(() => {
          const c = initClientSync();
          if (!c) throw new Error("Google Identity Services の初期化に失敗しました");
          requestWith(c);
        })
        .catch((e) => finish(() => reject(e)));
    }
  });
}

/**
 * @param {GisError} err
 * @returns {string}
 */
function describeGisError(err) {
  switch (err.type) {
    case "popup_closed":
      return "認証がキャンセルされました";
    case "popup_failed_to_open":
      return "認証ウィンドウを開けませんでした（ポップアップがブロックされた可能性があります）";
    default:
      return `認証に失敗しました${err.type ? `（${err.type}）` : ""}`;
  }
}

/**
 * API が 401 を返したとき（トークンが失効・取り消し済み）に呼ぶ。
 */
export function invalidateToken() {
  if (!accessToken) return;
  accessToken = null;
  tokenExpiresAt = 0;
  notify();
}

/**
 * 有効なトークンを返す。期限切れなら静かに再取得を試みる。
 * @returns {Promise<string>}
 */
export async function getAccessToken() {
  if (isLoggedIn() && accessToken) return accessToken;
  return login(false);
}

export function logout() {
  const oauth2 = getGisOAuth2();
  if (accessToken && oauth2) {
    oauth2.revoke(accessToken);
  }
  accessToken = null;
  tokenExpiresAt = 0;
  notify();
}
