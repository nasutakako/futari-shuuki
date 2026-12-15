# ふたり周期（仮称）

カップル間で生理周期や体調を、アプリを開くだけで共有できる PWA です。
パートナー共有を含むすべての機能を無料で提供し、メール通知に依存しません。

- スマートフォン最優先（iPhone / Android）・PWA（ホーム画面に追加して利用）
- Firebase Authentication + Cloud Firestore（Spark 無料プランで動作）
- GitHub Pages（https://nasutakako.github.io/futari-shuuki/）で公開。非公開リポジトリなら Cloudflare Pages も可。将来 Capacitor でネイティブアプリ化できる構成

## 動作モード

| モード | 条件 | できること |
| --- | --- | --- |
| **本番モード** | `VITE_FIREBASE_*` を設定してビルド | ログイン、端末間リアルタイム同期、パートナー共有 |
| **デモモード** | Firebase 未設定 | 端末内（localStorage）への記録・予測・カレンダーのみ。ログイン・同期・共有は「利用できない」と明示 |

## 主な機能

- ホーム: 次回生理予定日・残り日数、生理中の日数、排卵予測日、周期の段階、今日の体調・気分、パートナー向けのヒント、最終更新日時、予測精度の表示
- カレンダー: 実際の生理（塗り）／予定（点線）／排卵予測日（輪郭）／妊娠しやすい期間（推定・淡色）／体調記録あり（点）を色分け。日付タップで詳細・開始/終了の記録
- 記録: 生理開始・終了、経血量、腹痛・頭痛・腰痛・眠気・倦怠感（タップで 軽い→つらい→なし）、気分（3つまで）、食欲、メモ。タップで即時自動保存。生理記録の一覧・編集・削除
- 予測: 初期設定の平均周期・期間 → 2周期以上の記録で直近6周期の平均に切替。ばらつきが大きいと「予測精度は低め」と表示
- パートナー連携: 招待コード（12文字・24時間・1回限り）→ 相手が申請 → 本人が共有項目を選んで承認。いつでもどちらからでも解除
- 共有項目の選択: 生理日・予測／経血量・症状／気分・食欲／メモ（項目ごとにサーバー側で強制）
- 通知: 予定日3日前・前日・排卵予測日3日前・当日（既定OFF）・生理開始・終了・パートナーの体調更新を個別に ON/OFF。アプリ内通知（ベル＋トースト）と端末通知。プライバシーモード（ロック画面に具体的な内容を出さない）
- プッシュ通知: Cloudflare Workers（無料プラン）の送信サーバーで、アプリを閉じていても届く（任意・[docs/PUSH_SETUP.md](docs/PUSH_SETUP.md)）
- ダークモード、iPhone セーフエリア、オフライン記録（再接続時に同期）
- 記録データの全削除・アカウント削除、プライバシーポリシー・利用規約

## 開発

```bash
npm install
npm run dev            # http://localhost:5173 （.env 未設定ならデモモード）
npm run build          # dist/ に出力
```

### テスト

```bash
npm test               # 生理予測ロジック・招待コードのユニットテスト（Vitest）
npm run test:rules     # Security Rules とプッシュ通知サーバーのテスト（Firestore エミュレータ・要 Java）
npm run test:e2e       # E2E（デモモード ＋ Auth/Firestore エミュレータでの 2 ユーザー連携フロー）
```

E2E では、招待 → 申請 → 承認 → 共有表示 → 共有項目の変更 → リアルタイム反映 → 連携解除 → 両者のアカウント削除（サーバー上のデータ消去を確認）までを自動で検証します。

## ドキュメント

- [docs/SETUP_GUIDE.md](docs/SETUP_GUIDE.md) — **公開までの手順（iPhone だけでできる版）**
- [docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md) — Firebase の設定手順
- [docs/DEPLOY.md](docs/DEPLOY.md) — GitHub Pages への公開手順
- [docs/PUSH_SETUP.md](docs/PUSH_SETUP.md) — プッシュ通知（Cloudflare Workers）の設定手順
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 技術構成・データベース設計・セキュリティ設計
- プライバシーポリシー・利用規約はアプリ内（`#/privacy`, `#/terms`）。ソースは `src/pages/Legal.tsx`

## 注意

排卵日や妊娠しやすい期間は過去の記録にもとづく推定値です。避妊や妊娠の可否の判断には使用できません。
