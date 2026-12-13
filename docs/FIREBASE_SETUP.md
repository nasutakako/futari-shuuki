# Firebase 設定手順

無料の **Spark プラン** のままで利用できます（Cloud Functions は使用しません）。

## 1. プロジェクトの作成

1. https://console.firebase.google.com/ で「プロジェクトを追加」
2. **Google アナリティクスは無効** にする（生理・体調情報を外部分析に使わない方針のため）

## 2. Authentication

1. 「Authentication」→「始める」
2. 「Sign-in method」で以下を有効化
   - **Google**（プロジェクトのサポートメールを設定）
   - **メール / パスワード**（任意。「メールリンク」は不要）
3. 「Settings」→「承認済みドメイン」に公開先ドメインを追加
   - 例: `<GitHubユーザー名>.github.io`
   - ローカル開発用の `localhost` は既定で登録済み
4. （推奨）「Settings」→「ユーザーアクション」→「メール列挙保護」を有効化

## 3. Cloud Firestore

1. 「Firestore Database」→「データベースの作成」
2. ロケーションは **asia-northeast1（東京）** などを選択（後から変更不可）
3. **本番環境モード** で開始（全拒否。ルールは次の手順でデプロイ）

## 4. Security Rules のデプロイ

リポジトリの `firestore.rules` をデプロイします。**コンソールでテストモードのルールを使わないでください。**

```bash
npx firebase login
cp .firebaserc.example .firebaserc   # project ID を自分のものに書き換える
npx firebase deploy --only firestore:rules,firestore:indexes
```

デプロイ前に `npm run test:rules` でルールのテストが通ることを確認してください。

## 5. ウェブアプリの登録と環境変数

1. 「プロジェクトの設定」→「マイアプリ」→ ウェブ（`</>`）を追加（Firebase Hosting は不要）
2. 表示された `firebaseConfig` の値を `.env.local`（ローカル）または GitHub の Repository variables（公開時）に設定

| 変数 | firebaseConfig のキー |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | apiKey |
| `VITE_FIREBASE_AUTH_DOMAIN` | authDomain |
| `VITE_FIREBASE_PROJECT_ID` | projectId |
| `VITE_FIREBASE_APP_ID` | appId |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | messagingSenderId |

これらは公開される識別子で秘密鍵ではありません。データの保護は Security Rules が担います。

## 6. API キーの制限（推奨）

Google Cloud コンソール →「API とサービス」→「認証情報」→ ブラウザ用 API キー:

- **アプリケーションの制限**: HTTP リファラー → `https://<GitHubユーザー名>.github.io/*`、`http://localhost:5173/*`
- **API の制限**: Identity Toolkit API、Token Service API、Cloud Firestore API など必要なものに限定

## 7. App Check（推奨・任意）

招待コードの総当たりや不正クライアントからのアクセスをさらに抑止するには、
Firebase App Check（reCAPTCHA Enterprise）を有効化し、Firestore で「適用」にします。
本リポジトリのコードには未組み込みです（`src/config/firebase.ts` に `initializeAppCheck` を追加して対応）。

## 8. 無料枠の目安

Spark プランの Firestore 無料枠は 1 日あたり 読み取り 5 万件・書き込み 2 万件です。
本アプリは体調記録の読み込みを直近 400 日分に限定し、オフラインキャッシュを使うため、
数十〜数百組程度の小規模運用であれば無料枠に収まる想定です。

## ローカルエミュレータで試す

```bash
npm run emulators     # 別ターミナルで Auth / Firestore エミュレータを起動
# .env.local に以下を設定して npm run dev
VITE_FIREBASE_API_KEY=demo-api-key
VITE_FIREBASE_AUTH_DOMAIN=demo-futari.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=demo-futari
VITE_FIREBASE_APP_ID=1:000000000000:web:demo
VITE_USE_FIREBASE_EMULATORS=true
```

エミュレータではメール / パスワードでのログインを利用してください。
