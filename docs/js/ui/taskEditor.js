// @ts-check
import { todayLocal } from "../dateUtils.js";

/**
 * @typedef {import("../storage/taskStore.js").TodoTask} TodoTask
 * @typedef {import("../storage/taskStore.js").NewTaskInput} NewTaskInput
 */

/**
 * タスク新規作成・編集モーダルを開く。
 * @param {{
 *   initial?: TodoTask | null,
 *   onSave: (input: NewTaskInput) => void,
 *   onCancel: () => void,
 * }} opts
 * @returns {() => void} 強制クローズ用関数
 */
export function openTaskEditor({ initial, onSave, onCancel }) {
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";

  const modal = document.createElement("div");
  modal.className = "modal";
  modal.addEventListener("click", (e) => e.stopPropagation());

  const initialName = initial ? initial.name : "";
  const initialDetail = initial ? initial.detail : "";
  const initialHasDue = initial ? initial.dueDate !== null : false;
  const initialDueDate = initial?.dueDate ?? todayLocal();

  modal.innerHTML = `
    <div class="modal-actions">
      <button class="btn-ghost" type="button" data-action="cancel">キャンセル</button>
      <button class="btn-primary" type="button" data-action="save">保存</button>
    </div>

    <label class="field">
      <input
        type="text"
        data-field="name"
        enterkeyhint="done"
        placeholder="タスク名（例: 牛乳を買う）"
      />
    </label>

    <label class="field">
      <textarea
        rows="3"
        data-field="detail"
        placeholder="詳細（任意）"
      ></textarea>
    </label>

    <div class="field">
      <label class="toggle-row">
        <input type="checkbox" data-field="hasDue" />
        <span>完了予定日を設定する</span>
      </label>
      <input type="date" class="due-input" data-field="dueDate" />
    </div>
  `;

  backdrop.appendChild(modal);

  const cancelBtn = /** @type {HTMLButtonElement} */ (
    modal.querySelector('[data-action="cancel"]')
  );
  const saveBtn = /** @type {HTMLButtonElement} */ (
    modal.querySelector('[data-action="save"]')
  );
  const nameInput = /** @type {HTMLInputElement} */ (
    modal.querySelector('[data-field="name"]')
  );
  const detailInput = /** @type {HTMLTextAreaElement} */ (
    modal.querySelector('[data-field="detail"]')
  );
  const hasDueInput = /** @type {HTMLInputElement} */ (
    modal.querySelector('[data-field="hasDue"]')
  );
  const dueDateInput = /** @type {HTMLInputElement} */ (
    modal.querySelector('[data-field="dueDate"]')
  );

  nameInput.value = initialName;
  detailInput.value = initialDetail;
  hasDueInput.checked = initialHasDue;
  dueDateInput.value = initialDueDate;
  dueDateInput.hidden = !initialHasDue;

  const updateSaveState = () => {
    saveBtn.disabled = nameInput.value.trim().length === 0;
  };
  updateSaveState();

  const close = () => {
    backdrop.remove();
  };

  const handleCancel = () => {
    close();
    onCancel();
  };

  const submit = () => {
    if (nameInput.value.trim().length === 0) return;
    close();
    onSave({
      name: nameInput.value,
      detail: detailInput.value,
      dueDate: hasDueInput.checked ? dueDateInput.value : null,
    });
  };

  backdrop.addEventListener("click", handleCancel);
  cancelBtn.addEventListener("click", handleCancel);
  saveBtn.addEventListener("click", submit);

  nameInput.addEventListener("input", updateSaveState);
  nameInput.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    if (e.isComposing) return;
    e.preventDefault();
    submit();
  });

  hasDueInput.addEventListener("change", () => {
    dueDateInput.hidden = !hasDueInput.checked;
  });

  document.body.appendChild(backdrop);
  nameInput.focus();

  return close;
}
