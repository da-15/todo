// @ts-check
import { todayLocal } from "../dateUtils.js";

/**
 * @typedef {import("../storage/taskStore.js").TodoTask} TodoTask
 */

// 左スワイプで露出する削除ボタンの幅。これ以上引いたら開いた状態でスナップする。
const DELETE_WIDTH = 84;

const CHECK_SVG = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7" /></svg>`;
const CHEVRON_SVG = `<svg class="task-detail-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>`;
const CALENDAR_SVG = `<svg class="task-due-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="17" rx="2.5" /><path d="M3 9.5h18" /><path d="M8 2.5v4M16 2.5v4" /></svg>`;
const DELETE_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>`;

/**
 * @param {string | null} due
 * @returns {string}
 */
function formatDue(due) {
  if (!due) return "";
  const d = new Date(due + "T00:00:00");
  return d.toLocaleDateString("ja-JP", {
    month: "numeric",
    day: "numeric",
    weekday: "short",
  });
}

/**
 * タスク行 1 件分の DOM とインタラクション（スワイプ削除・詳細アコーディオン）を管理する。
 * DOM 要素を再利用することで、並び替え移動や状態更新時もスワイプ・開閉状態を保持する。
 *
 * @param {{
 *   onToggle: (id: string) => void,
 *   onEdit: (task: TodoTask) => void,
 *   onDelete: (id: string) => void,
 * }} handlers
 */
export function createTaskItemController(handlers) {
  /** @type {TodoTask | null} */
  let currentTask = null;
  let open = false;
  /** @type {number | null} */
  let dragX = null;
  let expanded = false;
  let overflowing = false;

  let startX = 0;
  let startY = 0;
  let decided = false;
  let horizontal = false;
  let moved = false;

  const li = document.createElement("li");
  li.className = "task-item";

  const swipeDeleteBtn = document.createElement("button");
  swipeDeleteBtn.className = "swipe-delete";
  swipeDeleteBtn.style.width = `${DELETE_WIDTH}px`;
  swipeDeleteBtn.setAttribute("aria-label", "削除");
  swipeDeleteBtn.textContent = "削除";
  swipeDeleteBtn.addEventListener("click", () => {
    if (currentTask) handlers.onDelete(currentTask.id);
  });

  const row = document.createElement("div");
  row.className = "task-row";

  const checkBtn = document.createElement("button");
  checkBtn.className = "check";
  checkBtn.addEventListener("click", () => {
    if (currentTask) handlers.onToggle(currentTask.id);
  });

  const body = document.createElement("div");
  body.className = "task-body";

  const nameEl = document.createElement("div");
  nameEl.className = "task-name";

  const detailWrap = document.createElement("div");
  detailWrap.className = "task-detail";

  const detailTextEl = document.createElement("div");
  detailTextEl.className = "task-detail-text clamp";

  const chevronWrap = document.createElement("span");
  chevronWrap.innerHTML = CHEVRON_SVG;
  const chevronEl = /** @type {SVGElement} */ (chevronWrap.firstElementChild);

  detailWrap.append(detailTextEl, chevronEl);

  const dueEl = document.createElement("div");
  dueEl.className = "task-due";

  body.append(nameEl, detailWrap, dueEl);

  const deleteBtn = document.createElement("button");
  deleteBtn.className = "btn-delete";
  deleteBtn.setAttribute("aria-label", "削除");
  deleteBtn.innerHTML = DELETE_SVG;
  deleteBtn.addEventListener("click", () => {
    if (currentTask) handlers.onDelete(currentTask.id);
  });

  row.append(checkBtn, body, deleteBtn);
  li.append(swipeDeleteBtn, row);

  function syncSwipeTransform() {
    const tx = dragX ?? (open ? -DELETE_WIDTH : 0);
    row.style.transform = `translateX(${tx}px)`;
    row.style.transition = dragX !== null ? "none" : "transform 0.2s ease";
    swipeDeleteBtn.tabIndex = open ? 0 : -1;
  }

  function syncDetailState() {
    detailTextEl.classList.toggle("clamp", !expanded);
    chevronEl.style.display = overflowing ? "" : "none";
    chevronEl.classList.toggle("open", expanded);
    if (overflowing) {
      detailWrap.setAttribute("role", "button");
      detailWrap.setAttribute("aria-expanded", String(expanded));
    } else {
      detailWrap.removeAttribute("role");
      detailWrap.removeAttribute("aria-expanded");
    }
  }

  function measureOverflow() {
    if (expanded || !currentTask?.detail) {
      return;
    }
    const next = detailTextEl.scrollHeight > detailTextEl.clientHeight + 1;
    if (next !== overflowing) {
      overflowing = next;
      syncDetailState();
    }
  }

  row.addEventListener(
    "touchstart",
    (e) => {
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      decided = false;
      horizontal = false;
      moved = false;
    },
    { passive: true },
  );

  row.addEventListener(
    "touchmove",
    (e) => {
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        decided = true;
        horizontal = Math.abs(dx) > Math.abs(dy);
      }
      if (!horizontal) return;
      moved = true;
      const base = open ? -DELETE_WIDTH : 0;
      dragX = Math.min(0, Math.max(-DELETE_WIDTH - 16, base + dx));
      syncSwipeTransform();
    },
    { passive: true },
  );

  const finishTouch = () => {
    if (horizontal && dragX !== null) {
      open = dragX <= -DELETE_WIDTH / 2;
    }
    dragX = null;
    syncSwipeTransform();
  };
  row.addEventListener("touchend", finishTouch);
  row.addEventListener("touchcancel", finishTouch);

  body.addEventListener("click", () => {
    if (moved) return;
    if (open) {
      open = false;
      syncSwipeTransform();
      return;
    }
    if (currentTask) handlers.onEdit(currentTask);
  });

  detailWrap.addEventListener("click", (e) => {
    if (moved || open || !overflowing) return;
    e.stopPropagation();
    expanded = !expanded;
    syncDetailState();
  });

  /**
   * タスクデータとフラッシュ状態を DOM に反映する。
   * @param {TodoTask} task
   * @param {boolean} flash
   */
  function update(task, flash) {
    const detailChanged = currentTask?.detail !== task.detail;
    currentTask = task;

    li.className = `task-item${task.isCompleted ? " done" : ""}${flash ? " flash" : ""}`;

    checkBtn.className = `check${task.isCompleted ? " checked" : ""}`;
    checkBtn.setAttribute(
      "aria-label",
      task.isCompleted ? "未完了に戻す" : "完了にする",
    );
    checkBtn.innerHTML = task.isCompleted ? CHECK_SVG : "";

    nameEl.textContent = task.name;

    if (task.detail) {
      detailWrap.hidden = false;
      detailTextEl.textContent = task.detail;
      if (detailChanged) overflowing = false;
      syncDetailState();
      // レイアウト確定後にあふれ判定を行う
      requestAnimationFrame(measureOverflow);
    } else {
      detailWrap.hidden = true;
      detailTextEl.textContent = "";
      overflowing = false;
    }

    if (task.dueDate) {
      const today = todayLocal();
      const dueState =
        task.isCompleted || task.dueDate === null
          ? ""
          : task.dueDate < today
            ? "overdue"
            : task.dueDate === today
              ? "today"
              : "future";
      dueEl.hidden = false;
      dueEl.className = `task-due${dueState ? ` ${dueState}` : ""}`;
      dueEl.innerHTML = `${CALENDAR_SVG}${formatDue(task.dueDate)}`;
    } else {
      dueEl.hidden = true;
      dueEl.innerHTML = "";
    }

    syncSwipeTransform();
  }

  return {
    el: li,
    update,
    measureOverflow,
  };
}
