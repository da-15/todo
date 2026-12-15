// @ts-check
// Google Identity Services (GIS) の OAuth 2.0 トークンフロー（SPA 向け）。
// ログイン状態やトークンは保持せず、同期のたびに新しいアクセストークンを取得する。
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
 * @property {(overrides?: { prompt?: string, login_hint?: string }) => void} requestAccessToken
 * @property {(resp: TokenResponse) => void} callback
 */

/** @type {TokenClient | null} */
let tokenClient = null;
/** @type {((err: GisError) => void) | null} */
let activeErrorHandler = null;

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
 * これにより requestAccessToken() が「同期的に」ポップアップを開けるようになり、
 * タップ/クリックのユーザー操作スタック内でブロックされずに済む
 * （iOS は await を挟むとポップアップをブロックするため）。
 * @returns {Promise<void>}
 */
export async function warmUp() {
  if (!isGoogleConfigured() || tokenClient) return;
  try {
    await waitForGis();
    initClientSync();
  } catch {
    /* 起動時の事前初期化失敗は無視（認証時に再試行） */
  }
}

/**
 * Google 認証ポップアップを開き、アクセストークンを 1 回取得する。
 * @param {{ selectAccount?: boolean, loginHint?: string }} [opts]
 * @returns {Promise<string>}
 */
export function requestAccessToken({ selectAccount = false, loginHint = "" } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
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
    }, 25_000);

    /** @param {TokenClient} client */
    const requestWith = (client) => {
      client.callback = (resp) => {
        finish(() => {
          if (resp.error || !resp.access_token) {
            reject(new Error(resp.error ?? "アクセストークンの取得に失敗しました"));
            return;
          }
          resolve(resp.access_token);
        });
      };
      activeErrorHandler = (err) => {
        finish(() => reject(new Error(describeGisError(err))));
      };
      /** @type {{ prompt: string, login_hint?: string }} */
      const overrides = { prompt: selectAccount ? "select_account" : "" };
      if (!selectAccount && loginHint) {
        overrides.login_hint = loginHint;
      }
      client.requestAccessToken(overrides);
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
 * 取得済みアクセストークンから同期先アカウントのメールアドレスを取得する。
 * 失敗しても同期自体は止めないため null を返す。
 * @param {string} token
 * @returns {Promise<string | null>}
 */
export async function fetchUserEmail(token) {
  try {
    const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.email === "string" ? data.email : null;
  } catch {
    return null;
  }
}
