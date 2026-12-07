# ToDo PWA (v2 - ビルドなし構成)

iPhone のホーム画面に追加して使う個人用 ToDo 管理 PWA。
シンプル型（未完了件数をアイコンのバッジに表示）と予定日型（完了予定日付き）の
2 種類のタスクを管理し、**Google Tasks と双方向同期**する。

公開 URL: https://da-15.github.io/todo/

## 技術スタック

- 純粋な HTML / CSS / JavaScript（ES Modules、ビルド不要）
- Service Worker（`docs/sw.js` による手動プリキャッシュ）
- データ永続化: localStorage（リポジトリ層 `docs/js/storage/` に集約）
- バッジ: Badging API
- 外部連携: Google Tasks API + Google Identity Services（OAuth 2.0 トークンフロー）
- ホスティング: GitHub Pages（公開 root は `docs/`）

## 開発 / 動作確認

ビルドや `npm install` は不要です。`docs/` を任意の静的サーバーで配信して確認できます。

```bash
python3 -m http.server 8080 --directory docs
# http://localhost:8080/
```

> Google ログインの動作確認を行う場合は、Google Cloud Console の
> 「承認済み JavaScript 生成元」に開発用オリジンを登録してください。

アイコンを再生成する場合のみ Node.js を使用します:

```bash
node scripts/gen-icons.mjs
```

## デプロイとキャッシュ更新

`docs/` がそのまま GitHub Pages で公開されます。
ファイルを変更・追加した際は、ユーザー端末のキャッシュを更新するため
`docs/sw.js` 先頭の `CACHE_NAME` をインクリメントしてください。

## Google Tasks 連携の設定

`docs/js/config.js` の `GOOGLE_CLIENT_ID` に OAuth クライアント ID（ウェブアプリケーション）を設定します。
アクセストークンはメモリ保持のみで、localStorage には保存しません。

## ディレクトリ

```
docs/
  index.html            エントリ HTML
  styles.css            スタイルシート
  manifest.webmanifest  PWA マニフェスト
  sw.js                 Service Worker
  js/
    main.js             アプリ全体の状態管理・描画
    config.js           クライアント ID / ストレージキー定数
    dateUtils.js        ローカル日付ユーティリティ
    badge.js            Badging API / 通知許可
    storage/            localStorage リポジトリ層（taskStore / syncMeta / settings）
    google/             auth（GIS OAuth）/ tasksApi（REST）
    sync/               googleTasksSync（双方向同期）
    ui/                 UI モジュール（taskItem / taskEditor / settingsView / installGuide）
scripts/
  gen-icons.mjs         依存なしの PNG アイコン生成
```
