# 公開までの手順（iPhone だけでできる版）

パソコンがなくても、ブラウザ（Safari）だけで公開できます。順番が大事なので、上から順に進めてください。

| 段階 | やること | 使うサイト |
| --- | --- | --- |
| 1 | Firebase の準備 | console.firebase.google.com |
| 2 | アプリを GitHub Pages で公開 | github.com |
| 3 | プッシュ通知サーバーを公開（任意） | dash.cloudflare.com / console.cloud.google.com |

プッシュ通知が不要なら、段階 2 まででアプリは使えます。

---

## 段階 1: Firebase の準備

1. https://console.firebase.google.com を開き「プロジェクトを作成」
   - プロジェクト名は自由（例: futari-shuki）
   - **Google アナリティクスはオフ**
2. 左メニュー「構築 → Authentication」→「始める」→「Google」を有効にして保存
3. 左メニュー「構築 → Firestore Database」→「データベースを作成」
   - ロケーション: **asia-northeast1（東京）**
   - **本番環境モード**で開始
4. Firestore の「ルール」タブを開き、中身を全部消して、
   GitHub のリポジトリの `firestore.rules` の内容を全部貼り付けて「公開」
   （GitHub で `firestore.rules` を開き、「Raw」を押すと全選択・コピーしやすいです）
5. 歯車アイコン「プロジェクトの設定」→ 下の「マイアプリ」→ `</>`（ウェブ）を押してアプリを登録
   - Firebase Hosting のチェックは不要
   - 表示された `apiKey` `authDomain` `projectId` `appId` `messagingSenderId` の値をメモ（段階 2 で使う）

## 段階 2: アプリを公開（GitHub Pages）

1. GitHub のリポジトリを開く →「Settings」→「Pages」→ Source を **GitHub Actions** にする
2. 「Settings」→「Secrets and variables」→「Actions」→「Variables」タブ →「New repository variable」で 5 つ登録

   | 名前 | 値 |
   | --- | --- |
   | VITE_FIREBASE_API_KEY | apiKey |
   | VITE_FIREBASE_AUTH_DOMAIN | authDomain |
   | VITE_FIREBASE_PROJECT_ID | projectId |
   | VITE_FIREBASE_APP_ID | appId |
   | VITE_FIREBASE_MESSAGING_SENDER_ID | messagingSenderId |

3. 開発ブランチの内容を `main` に取り込む（プルリクエストを作ってマージ）
4. 「Actions」タブで処理が緑のチェックになるまで待つ（数分）
5. `https://<GitHubユーザー名>.github.io/<リポジトリ名>/` が公開URL
6. Firebase に戻り「Authentication → 設定 → 承認済みドメイン」に `<GitHubユーザー名>.github.io` を追加
7. 公開URLを Safari で開き、共有ボタン →「ホーム画面に追加」→ ログインできれば完了

## 段階 3: プッシュ通知（任意）

### 3-1. 鍵を作る

公開したアプリの `https://<GitHubユーザー名>.github.io/<リポジトリ名>/tools/vapid-keys.html` を開き「鍵を作る」。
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
   - 本番ブランチ: **main**
   - デプロイコマンド: `npx wrangler deploy`
   - ルートディレクトリ（詳細設定）: **worker**
4. 「デプロイ」→ 完了したら表示される URL（`https://futari-push.〇〇.workers.dev`）をメモ
5. 作った Worker の「設定 → 変数とシークレット」→「追加」で以下を登録し「デプロイ」

   | 種類 | 名前 | 値 |
   | --- | --- | --- |
   | テキスト | FIREBASE_PROJECT_ID | 段階 1 の projectId |
   | テキスト | ALLOWED_ORIGINS | `https://<GitHubユーザー名>.github.io`（最後の / やリポジトリ名は付けない） |
   | テキスト | VAPID_PUBLIC_KEY | 3-1 の公開鍵 |
   | テキスト | VAPID_SUBJECT | `mailto:あなたのメールアドレス` |
   | シークレット | VAPID_PRIVATE_KEY | 3-1 の秘密鍵 |
   | シークレット | GOOGLE_SERVICE_ACCOUNT | 3-2 の JSON の中身全部 |

6. `https://futari-push.〇〇.workers.dev/health` を開いて `{"ok":true,"missing":[]}` なら成功
   （`missing` に名前が出たら、その設定が抜けているか形式が違います）

### 3-4. アプリに通知サーバーを登録

1. GitHub「Settings → Secrets and variables → Actions → Variables」に追加
   - `VITE_PUSH_API_URL` … 3-3 の URL（`https://futari-push.〇〇.workers.dev`）
   - `VITE_VAPID_PUBLIC_KEY` … 3-1 の公開鍵
2. 「Actions」タブ →「Test & Deploy to GitHub Pages」→「Run workflow」で公開し直す
3. ホーム画面のアプリを開き「設定 → 通知 → プッシュ通知」をオン

---

## うまくいかないとき

- **Google ログインできない** → Firebase の承認済みドメインに `<GitHubユーザー名>.github.io` があるか確認
- **アプリが「デモモード」になる** → GitHub の Variables の名前・値を確認し、Actions を再実行
- **プッシュ通知のスイッチが押せない** → iPhone はホーム画面に追加したアプリから開く（iOS 16.4 以降）
- **/health で missing が出る** → Cloudflare の変数を確認。シークレットは値が見えないので、迷ったら登録し直す
