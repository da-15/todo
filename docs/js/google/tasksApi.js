// @ts-check
// Google Tasks REST API (tasks/v1) の薄いラッパー。

const BASE = "https://tasks.googleapis.com/tasks/v1";

export class TasksApiError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = "TasksApiError";
    this.status = status;
  }
}

/**
 * @typedef {Object} GoogleTask
 * @property {string} id
 * @property {string} [title]
 * @property {string} [notes]
 * @property {"needsAction" | "completed"} [status]
 * @property {string} [due] RFC 3339
 * @property {string} [updated] RFC 3339
 * @property {boolean} [deleted]
 * @property {boolean} [hidden]
 *
 * @typedef {Object} GoogleTaskList
 * @property {string} id
 * @property {string} title
 */

const MAX_RETRIES = 3;
const BASE_DELAY_MS = 500;

/** @param {number} ms */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * @param {number} status
 * @param {string} body
 */
function isRateLimited(status, body) {
  return status === 429 || (status === 403 && /rateLimitExceeded/i.test(body));
}

/**
 * @template T
 * @param {string} token
 * @param {string} path
 * @param {RequestInit & { query?: Record<string, string | undefined> }} [init]
 * @returns {Promise<T>}
 */
async function api(token, path, init = {}) {
  const url = new URL(BASE + path);
  if (init.query) {
    for (const [k, v] of Object.entries(init.query)) {
      if (v !== undefined) url.searchParams.set(k, v);
    }
  }
  const idempotent = (init.method ?? "GET").toUpperCase() !== "POST";

  for (let attempt = 0; ; attempt++) {
    const canRetry = attempt < MAX_RETRIES;
    const backoff = () => sleep(BASE_DELAY_MS * 2 ** attempt + Math.random() * 250);

    /** @type {Response} */
    let res;
    try {
      res = await fetch(url.toString(), {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(init.headers ?? {}),
        },
      });
    } catch (e) {
      if (idempotent && canRetry) {
        await backoff();
        continue;
      }
      throw e;
    }

    if (res.ok) {
      if (res.status === 204) return /** @type {T} */ (undefined);
      return await res.json();
    }

    const text = await res.text();
    if (
      res.status !== 401 &&
      canRetry &&
      (isRateLimited(res.status, text) || (idempotent && res.status >= 500))
    ) {
      await backoff();
      continue;
    }
    throw new TasksApiError(res.status, `Google Tasks API ${res.status}: ${text}`);
  }
}

/**
 * @param {string} token
 * @returns {Promise<GoogleTaskList[]>}
 */
export async function listTaskLists(token) {
  /** @type {{ items?: GoogleTaskList[] }} */
  const data = await api(token, "/users/@me/lists");
  return data.items ?? [];
}

/**
 * 既定リストの ID を返す（@default を解決）。
 * @param {string} token
 * @returns {Promise<string>}
 */
export async function getDefaultTaskListId(token) {
  /** @type {{ id: string }} */
  const data = await api(token, "/users/@me/lists/@default");
  return data.id;
}

/**
 * @param {string} token
 * @param {string} listId
 * @param {{ updatedMin?: string }} [opts]
 * @returns {Promise<GoogleTask[]>}
 */
export async function listTasks(token, listId, opts = {}) {
  /** @type {GoogleTask[]} */
  const items = [];
  /** @type {string | undefined} */
  let pageToken;
  do {
    /** @type {{ items?: GoogleTask[], nextPageToken?: string }} */
    const data = await api(token, `/lists/${encodeURIComponent(listId)}/tasks`, {
      query: {
        showDeleted: "true",
        showCompleted: "true",
        showHidden: "true",
        maxResults: "100",
        updatedMin: opts.updatedMin,
        pageToken,
      },
    });
    if (data.items) items.push(...data.items);
    pageToken = data.nextPageToken;
  } while (pageToken);
  return items;
}

/**
 * @param {string} token
 * @param {string} listId
 * @param {Partial<GoogleTask>} body
 * @returns {Promise<GoogleTask>}
 */
export function insertTask(token, listId, body) {
  return api(token, `/lists/${encodeURIComponent(listId)}/tasks`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/**
 * @param {string} token
 * @param {string} listId
 * @param {string} taskId
 * @param {Partial<GoogleTask>} body
 * @returns {Promise<GoogleTask>}
 */
export function patchTask(token, listId, taskId, body) {
  return api(
    token,
    `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: "PATCH", body: JSON.stringify(body) },
  );
}

/**
 * @param {string} token
 * @param {string} listId
 * @param {string} taskId
 * @returns {Promise<void>}
 */
export async function deleteTask(token, listId, taskId) {
  await api(
    token,
    `/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: "DELETE" },
  );
}
