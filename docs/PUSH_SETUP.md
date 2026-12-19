# プッシュ通知の設定（Cloudflare Workers 無料プラン）

アプリを閉じていても通知を届けるための送信サーバーを、Cloudflare Workers の無料プランで動かします。
Firebase は無料の Spark プランのままで利用できます（Cloud Functions は使いません）。

> **iPhone だけで設定する場合は [SETUP_GUIDE.md](SETUP_GUIDE.md) の「段階 3」を見てください。**
> このページはパソコン（コマンド）で設定する場合の手順です。

設定しなくてもアプリは動きます。その場合の通知は、アプリ内（ベル）と、アプリを開いている間の端末通知だけです。

## できること

| 通知 | 送るタイミング | 受け取る人 |
| --- | --- | --- |
| 生理予定日の3日前・前日 | 毎朝9時ごろ（各自のタイムゾーン） | 記録者・パートナー |
| 排卵予測日の3日前・当日（既定 OFF） | 毎朝9時ごろ（各自のタイムゾーン） | 記録者・パートナー |
| 生理開始・終了 | 記録者が記録したとき | パートナー |
| 体調の更新 | 記録者が記録したとき（連続した記録は1回にまとめ、30分に1回まで） | パートナー |

- 通知ごとのON/OFFとプライバシーモードは、アプリの設定がそのまま使われます
- 送信サーバーは、共有が承認済みで、その項目が共有されている場合にだけ送ります
- 通知の本文に症状やメモの内容は含めません。本文は端末ごとの鍵で暗号化されます

## 1. VAPID 鍵を作る

```bash
npm run push:keys
```

表示された公開鍵（VAPID_PUBLIC_KEY）と秘密鍵（VAPID_PRIVATE_KEY）を控えます。**秘密鍵は人に見せたり、リポジトリに入れたりしないでください。**

## 2. Firebase のサービスアカウントを作る

送信サーバーが Firestore を読むために使います。

1. Google Cloud コンソール →「IAM と管理」→「サービスアカウント」→「作成」（Firebase と同じプロジェクト）
2. ロールは **「Cloud Datastore ユーザー」だけ** を付与（それ以上の権限は付けない）
3. 作成したアカウント →「鍵」→「鍵を追加」→「JSON」でダウンロード
4. ダウンロードした JSON は、手順 4 で登録したら端末から削除してください

## 3. Cloudflare のアカウントを作る

https://dash.cloudflare.com/sign-up から無料で作成できます（クレジットカード不要）。

## 4. 送信サーバーを公開する

変数はすべて Cloudflare のダッシュボード（Worker の「設定 → 変数とシークレット」）で登録します。
`wrangler.toml` には `keep_vars = true` を指定しているため、デプロイしても上書きされません。

| 項目 | 値 |
| --- | --- |
| FIREBASE_PROJECT_ID | Firebase のプロジェクト ID |
| ALLOWED_ORIGINS | アプリの URL の Origin（例 `https://nasutakako.github.io`）。パスは不要 |
| VAPID_PUBLIC_KEY | 手順 1 の公開鍵 |
| VAPID_SUBJECT | 連絡先（例 `mailto:you@example.com`） |
| REMINDER_HOUR | 予定日の通知を送る時刻（現地時刻・既定 9） |

テキストの変数は上の表のものを登録し、秘密情報はシークレットとして登録します。

```bash
cd worker
npx wrangler login
npx wrangler deploy                               # 初回の公開
npx wrangler secret put VAPID_PRIVATE_KEY        # 手順 1 の秘密鍵を貼り付け
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT < /path/to/service-account.json
```

表示された URL（例 `https://futari-push.<アカウント名>.workers.dev`）を控えます。
`https://…workers.dev/health` を開いて `{"ok":true,"missing":[]}` と表示されれば設定完了です（足りない設定があれば `missing` に名前が出ます）。

## 5. アプリに設定してビルドする

Cloudflare Pages の「設定 → 環境変数」（GitHub Pages の場合は Actions の Variables）に追加し、再デプロイします。

- `VITE_PUSH_API_URL` … 手順 4 の URL
- `VITE_VAPID_PUBLIC_KEY` … 手順 1 の公開鍵

ローカルで試す場合は `.env.local` に同じ値を書きます。

## 6. 使い方

アプリの「設定 → 通知 → プッシュ通知」をオンにします。端末ごとに設定が必要です。

- **iPhone**: Safari で開き、共有ボタン →「ホーム画面に追加」したアプリから設定してください（iOS 16.4 以降）。
- **Android**: Chrome でそのまま、またはインストールしたアプリから設定できます。

## 無料枠の目安

- Cloudflare Workers 無料プラン: 1 日 10 万リクエスト程度まで（定期実行も含む）
- 定期実行は毎時1回です。通知の判定で読む Firestore の件数は、プッシュ通知を有効にしている人数に比例します

数十〜数百組程度であれば、どちらの無料枠にも収まる想定です。無料プランには 1 回の処理あたりの CPU 時間の上限があるため、利用者が大幅に増えて同じ時刻の通知が非常に多くなる場合は、有料プランへの切り替えや処理の分割が必要になることがあります。最新の上限は各サービスの料金ページで確認してください。

## セキュリティ

- 通知依頼は Firebase の ID トークンで本人確認し、許可した Origin からの依頼だけを受け付けます
- 依頼できるのは「自分の記録を自分のパートナーに知らせる」ことだけです。通知の宛先・共有範囲・相手の設定はサーバーが Firestore から読み取って判断します
- サービスアカウントの鍵は Cloudflare の secret にだけ保存されます。権限は Firestore の読み書きに限定してください
- 送信サーバーはログに uid・記録内容・トークンを出しません
- 連続送信を抑えるための送信時刻の記録（`pushState`）は、2 日たつと自動で削除します
- 鍵が漏れた疑いがある場合は、Google Cloud でサービスアカウントの鍵を削除して作り直し、`wrangler secret put` で再登録してください

## テスト

```bash
npm test             # 暗号化（独立実装で復号して確認）・VAPID 署名・ID トークン検証
npm run test:rules   # Firestore エミュレータでの送信判定（共有範囲・設定・連続送信抑制・予定日通知）
```

## 付録: AI 分析（任意）

記録する人が設定で「AI分析」をオンにすると、送信サーバーが共有中の項目（体調・気分・周期の段階）を Anthropic の API（Claude Haiku 5.5）に送り、1日1回ヒントを作ります。名前・メール・日付は送りません。メモは本人が「メモもAIに使う」もオンにした場合だけ使います。

1. platform.claude.com でアカウントを作り、クレジットを購入（最低 $5）
2. API Keys で鍵を作成（`sk-ant-` で始まる文字列）
3. Cloudflare → Workers → futari-push → 設定 → ビルド → 変数とシークレット に `ANTHROPIC_API_KEY` をシークレットとして追加
4. 再デプロイ後、`/health` が `"ai":true` になれば有効

目安: 1組あたり月5円前後（1回約0.2円）。Console の Limits で月の上限額を設定しておくと安心です。
