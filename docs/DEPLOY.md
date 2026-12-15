> **注意**: GitHub Pages は無料プランでは公開リポジトリでのみ利用できます。非公開リポジトリのまま公開する場合は
> [SETUP_GUIDE.md](SETUP_GUIDE.md) の Cloudflare Pages の手順を使ってください（推奨）。
> 以下は、リポジトリを公開して GitHub Pages を使う場合の参考手順です。GitHub Pages 用のワークフローは削除済みのため、
> `actions/upload-pages-artifact` と `actions/deploy-pages` を使うジョブを追加する必要があります。

# GitHub Pages への公開手順

`.github/workflows/deploy.yml` により、`main` ブランチへの push で
「型チェック → ユニットテスト → ルールテスト → ビルド → GitHub Pages へデプロイ」が自動実行されます。

## 1. 事前準備

1. [Firebase の設定](FIREBASE_SETUP.md) を完了し、`firestore.rules` をデプロイしておく
2. Firebase Authentication の承認済みドメインに `<GitHubユーザー名>.github.io` を追加

## 2. リポジトリの設定

1. **Settings → Pages → Build and deployment → Source** を「**GitHub Actions**」にする
2. **Settings → Secrets and variables → Actions → Variables** に以下を登録

   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_APP_ID`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`

   未登録のままビルドすると **デモモード** のアプリとして公開されます（共有機能は使えません）。

   プッシュ通知を使う場合は、[PUSH_SETUP.md](PUSH_SETUP.md) の手順のあと `VITE_PUSH_API_URL` と `VITE_VAPID_PUBLIC_KEY` も登録します。

## 3. 公開

```bash
git push origin main
```

Actions の完了後、`https://<GitHubユーザー名>.github.io/<リポジトリ名>/` で公開されます。

- 独自ドメインを使う場合は、workflow の `BASE_PATH` を `/` に変更し、Authentication の承認済みドメインにも追加してください。
- ルーティングはハッシュ方式（`#/calendar` など）のため、GitHub Pages で 404 になることはありません。

## 4. スマートフォンへのインストール

- **iPhone (Safari)**: 共有ボタン →「ホーム画面に追加」。端末通知は iOS 16.4 以降、ホーム画面から起動したときのみ利用できます。
- **Android (Chrome)**: メニュー →「アプリをインストール」または「ホーム画面に追加」

## 5. 公開前チェックリスト

- [ ] `npm run test:rules` が成功し、同じ `firestore.rules` が本番にデプロイされている
- [ ] Firestore がテストモードのルールになっていない
- [ ] Google アナリティクスを有効化していない
- [ ] API キーに HTTP リファラー制限を設定した
- [ ] プライバシーポリシーの「お問い合わせ」に運営者の窓口を記載した（`src/pages/Legal.tsx`）
- [ ] 実機（iPhone / Android）で Google ログインが動作することを確認した

## 将来の Capacitor 化

UI・データアクセス・予測ロジックはブラウザ API への依存を分離しているため、
`npx cap init` → `npx cap add ios/android` で `dist/` をそのまま組み込めます。
ネイティブ化時は、Google ログインを `@capacitor-firebase/authentication` 等に置き換え、
必要に応じてプッシュ通知を `@capacitor/push-notifications`（FCM / APNs）に差し替えます。
