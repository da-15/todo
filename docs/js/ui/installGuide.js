// @ts-check

/**
 * iOS Safari の「ホーム画面に追加」案内。スタンドアロン未起動時に表示する。
 * @param {() => void} onDismiss
 * @returns {HTMLDivElement}
 */
export function createInstallGuide(onDismiss) {
  const el = document.createElement("div");
  el.className = "install-guide";
  el.innerHTML = `
    <p>
      📱 <strong>ホーム画面に追加</strong>すると、アプリのように起動でき、
      バッジ表示も使えます。
    </p>
    <ol>
      <li>
        Safari の共有ボタン（
        <svg
          class="inline-icon"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-label="共有"
          role="img"
        >
          <path d="M12 14V3" />
          <path d="M8 7l4-4 4 4" />
          <path d="M5 11v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8" />
        </svg>
        ）をタップ
      </li>
      <li>「ホーム画面に追加」を選択</li>
      <li>追加されたアイコンから起動</li>
    </ol>
    <button class="btn-ghost" type="button">閉じる</button>
  `;
  const btn = el.querySelector("button");
  btn?.addEventListener("click", onDismiss);
  return el;
}
