# 公開までの手順（iPhone だけでできる版）

パソコンがなくても、ブラウザ（Safari）だけで公開できます。順番が大事なので、上から順に進めてください。

| 段階 | やること | 使うサイト |
| --- | --- | --- |
| 1 | Firebase の準備 | console.firebase.google.com |
| 2 | アプリを Cloudflare Pages で公開 | dash.cloudflare.com |
| 3 | プッシュ通知サーバーを公開（任意） | dash.cloudflare.com / console.cloud.google.com |

プッシュ通知が不要なら、段階 2 まででアプリは使えます。

> GitHub Pages は、無料プランでは**公開（public）リポジトリでしか使えません**。
> このリポジトリは非公開のまま使えるよう、無料の Cloudflare Pages で公開します。

---

## 段階 1: Firebase の準備

1. https://console.firebase.google.com を開き「プロジェクトを作成」
   - プロジェクト名は自由（例: futari-shuki）
   - Google アナリティクスはオフ推奨（オンにしてもアプリは Analytics を使わないので、データは送られません）
2. 左メニュー「構築 → Authentication」→「始める」→「Google」を有効にして保存
3. 左メニュー「構築 → Firestore Database」→「データベースを作成」
   - ロケーション: **asia-northeast1（東京）**
   - **本番環境モード**で開始
4. Firestore の「ルール」タブを開き、中身を全部消して、
   GitHub のリポジトリの `firestore.rules` の内容を全部貼り付けて「公開」
   （GitHub で `firestore.rules` を開き、「Raw」を押すと全選択・コピーしやすいです）
5. 「プロジェクトの概要」→ `</>`（ウェブ）でアプリを登録（Firebase Hosting は不要）
   - 表示された `apiKey` `authDomain` `projectId` `appId` `messagingSenderId` の値を段階 2 で使う
   - コード欄右下のコピーボタンで全体をコピーし、メモアプリに貼っておくと便利

## 段階 2: アプリを公開（Cloudflare Pages）

1. https://dash.cloudflare.com の左メニュー「Workers & Pages」→「作成」
2. **「Pages」** のタブを選び →「既存の Git リポジトリをインポート（Import an existing Git repository）」
   - 「Workers」のタブではなく「Pages」です。見当たらない場合は画面下の「Pages で始める」などのリンクから
3. GitHub と連携して、このリポジトリを選ぶ
4. 設定
   - プロジェクト名: 好きな名前（例 **futari-shuki**）。これが URL になります
   - 本番ブランチ: アプリのコードがあるブランチ（`claude/upbeat-mccarthy-cvskqi`。`main` に取り込んだ場合は `main`）
   - フレームワーク プリセット: **Vite**（なければ「なし」）
   - ビルドコマンド: `npm run build`
   - ビルド出力ディレクトリ: `dist`
5. 「環境変数」に以下を追加（すべて「テキスト」）

   | 変数名 | 値 |
   | --- | --- |
   | NODE_VERSION | `22` |
   | VITE_FIREBASE_API_KEY | apiKey |
   | VITE_FIREBASE_AUTH_DOMAIN | authDomain |
   | VITE_FIREBASE_PROJECT_ID | projectId |
   | VITE_FIREBASE_APP_ID | appId |
   | VITE_FIREBASE_MESSAGING_SENDER_ID | messagingSenderId |

6. 「保存してデプロイ」→ 数分待つ。`https://<プロジェクト名>.pages.dev` が公開URL
7. Firebase に戻り「Authentication → 設定 → 承認済みドメイン」→「ドメインの追加」で
   `<プロジェクト名>.pages.dev` を追加
8. 公開URLを Safari で開き、共有ボタン →「ホーム画面に追加」→ ホーム画面から開いてログインできれば完了

環境変数をあとから変えたときは、Pages の「デプロイ」一覧から最新のものを「再試行（再デプロイ）」すると反映されます。

## 段階 3: プッシュ通知（任意）

### 3-1. 鍵を作る

公開したアプリの `https://<プロジェクト名>.pages.dev/tools/vapid-keys.html` を開き「鍵を作る」。
公開鍵と秘密鍵が表示されます（端末内で作られ、どこにも送信されません）。**このページは開いたまま**次へ進んでください。

### 3-2. Firestore を読むためのアカウントを作る

1. https://console.cloud.google.com を開き、上部で Firebase と同じプロジェクトを選ぶ
2. メニュー「IAM と管理 → サービス アカウント」→「サービス アカウントを作成」
   - 名前: futari-push
   - ロール: **Cloud Datastore ユーザー**（これだけ）
3. 作ったアカウントを開く →「鍵」→「鍵を追加 → 新しい鍵を作成 → JSON」
   - iPhone の「ファイル」アプリにダウンロードされます。開いて中身を全部コピーしておく
   - 登録が終わったらファイルは削除してください

### 3-3. Cloudflare に公開する

1. https://dash.cloudflare.com の左メニュー「Workers & Pages」→「作成」
2. 「リポジトリをインポート（Import a repository）」→ GitHub と連携してこのリポジトリを選ぶ
3. 設定
   - プロジェクト名: **futari-push**（この名前にする）
   - 本番ブランチ: 段階 2 と同じブランチ
   - デプロイコマンド: `npx wrangler deploy`
   - ルートディレクトリ（詳細設定）: **worker**
4. 「デプロイ」→ 完了したら表示される URL（`https://futari-push.〇〇.workers.dev`）をメモ
5. 作った Worker の「設定 → 変数とシークレット」→「追加」で以下を登録し「デプロイ」

   | 種類 | 名前 | 値 |
   | --- | --- | --- |
   | テキスト | FIREBASE_PROJECT_ID | 段階 1 の projectId |
   | テキスト | ALLOWED_ORIGINS | `https://<プロジェクト名>.pages.dev`（最後の / は付けない） |
   | テキスト | VAPID_PUBLIC_KEY | 3-1 の公開鍵 |
   | テキスト | VAPID_SUBJECT | `mailto:あなたのメールアドレス` |
   | シークレット | VAPID_PRIVATE_KEY | 3-1 の秘密鍵 |
   | シークレット | GOOGLE_SERVICE_ACCOUNT | 3-2 の JSON の中身全部 |

6. `https://futari-push.〇〇.workers.dev/health` を開いて `{"ok":true,"missing":[]}` なら成功
   （`missing` に名前が出たら、その設定が抜けているか形式が違います）

### 3-4. アプリに通知サーバーを登録

1. Cloudflare Pages のプロジェクト →「設定 → 環境変数」に追加
   - `VITE_PUSH_API_URL` … 3-3 の URL（`https://futari-push.〇〇.workers.dev`）
   - `VITE_VAPID_PUBLIC_KEY` … 3-1 の公開鍵
2. 「デプロイ」一覧の最新のものを「再試行」して公開し直す
3. ホーム画面のアプリを開き「設定 → 通知 → プッシュ通知」をオン

---

## うまくいかないとき

- **Google ログインできない** → Firebase の承認済みドメインに `<プロジェクト名>.pages.dev` があるか確認
- **アプリが「デモモード」になる** → Cloudflare Pages の環境変数の名前・値を確認し、再デプロイ
- **ビルドが失敗する** → 環境変数 `NODE_VERSION` が `22` になっているか確認
- **プッシュ通知のスイッチが押せない** → iPhone はホーム画面に追加したアプリから開く（iOS 16.4 以降）
- **/health で missing が出る** → Cloudflare の変数を確認。シークレットは値が見えないので、迷ったら登録し直す
