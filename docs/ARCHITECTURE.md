# 技術構成・データベース設計・セキュリティ設計

## 技術構成

| 領域 | 採用 | 理由 |
| --- | --- | --- |
| UI | React 19 + TypeScript + Vite | 保守性・型安全。Capacitor 化しやすい SPA |
| ルーティング | react-router（HashRouter） | GitHub Pages で 404 にならない。URL に機密情報を含めない |
| PWA | vite-plugin-pwa（Workbox） | manifest・Service Worker・オフライン起動 |
| 認証 | Firebase Authentication（Google / メール） | 無料・実績 |
| DB | Cloud Firestore（オフライン永続化あり） | リアルタイム同期・Security Rules |
| アイコン | lucide-react | 性別を問わない線画アイコン |
| テスト | Vitest / @firebase/rules-unit-testing / Playwright | 予測ロジック・ルール・E2E |

## ディレクトリ

```
src/
  config/firebase.ts          Firebase 初期化・本番/デモのモード判定
  lib/                        純粋ロジック（UI・DB 非依存）
    date.ts                   日付（タイムゾーン非依存の YYYY-MM-DD）
    cycle.ts                  周期集計・予測・カレンダー分類・入力検証
    phases.ts                 周期の段階ごとの一般的傾向・ヒント、記録にもとづくヒント
    symptoms.ts               記録項目の定義
    inviteCode.ts             招待コードの生成・正規化・ハッシュ
  data/
    repository.ts             データアクセスのインターフェース
    firestoreRepository.ts    本番モード実装
    localRepository.ts        デモモード実装（共有系は明示的に「利用不可」エラー）
    normalize.ts              保存データの検証・変換
  state/                      認証・アプリデータ・通知のコンテキスト
  components/                 共通 UI、パートナー連携 UI
  pages/                      ホーム・カレンダー・記録・設定・ログイン・初期設定・お知らせ・規約
tests/unit, tests/rules, e2e/
```

## データベース設計（Cloud Firestore）

```
users/{uid}                         プロフィール（本人のみ）
  role, displayName, notify{...}, privacyMode, theme, createdAt, updatedAt
users/{uid}/meta/cycle              周期の初期設定 — 共有項目「periods」
  cycleLength(20-45), periodLength(2-10), updatedAt
users/{uid}/periods/{autoId}        生理記録 — 共有項目「periods」
  start(YYYY-MM-DD), end(YYYY-MM-DD|null), createdAt, updatedAt
users/{uid}/body/{YYYY-MM-DD}       経血量・症状 — 共有項目「symptoms」
  date, flow, symptoms{cramps,headache,backache,sleepy,fatigue: 1|2}, updatedAt
users/{uid}/mood/{YYYY-MM-DD}       気分・食欲 — 共有項目「mood」
  date, moods[≤3], appetite, updatedAt
users/{uid}/memo/{YYYY-MM-DD}       メモ — 共有項目「memo」
  date, text(≤500), updatedAt
shares/{ownerUid}                   共有（記録者 1 人につき 1 件）
  ownerUid, partnerUid, ownerName, partnerName,
  status('pending'|'active'), scopes{periods,symptoms,mood,memo}, inviteId, createdAt, approvedAt
invites/{sha256(code)}              招待コード（コード自体は保存しない）
  ownerUid, ownerName, createdAt, expiresAt(≤25h), maxUses(=1), useCount
```

**ポイント**: Firestore のルールはドキュメント単位でしか読み取りを制御できないため、
共有項目ごとにサブコレクションを分け、項目単位の公開範囲をサーバー側で強制しています。
予測値は保存せず、閲覧側で記録から計算します（予測と記録の不整合を防ぐ）。

## 連携フロー

1. 記録者が招待コードを発行（12 文字、31 種の文字 ≒ 59 bit、24 時間、1 回限り）
2. パートナーがコードを入力 → クライアントで SHA-256 → トランザクションで
   `invites/{hash}.useCount` を +1 し、同時に `shares/{ownerUid}` を `pending`・全項目 OFF で作成
3. 記録者が共有項目を選んで承認 → `status: active`（承認できるのは記録者本人のみ）
4. 解除は記録者・パートナーのどちらからでも `shares/{ownerUid}` を削除。
   以降、パートナーの読み取りはルールで即座に拒否されます

## セキュリティ設計

- 既定拒否。許可は `firestore.rules` に明記したパスのみ
- 記録の書き込みは本人のみ。値の型・範囲・キーを検証、`updatedAt` はサーバー時刻を強制
- パートナーの読み取りは `shares/{ownerUid}` が `active`・`partnerUid` 一致・該当 `scope` が true のときのみ
- 承認待ちのパートナー、第三者、未ログインは一切読めない
- パートナーは共有状態・共有項目を変更できない（自分で承認・項目追加は不可）。他人の共有の上書き不可
- 招待: 一覧取得不可（本人発行分のみ）、期限切れは取得不可、使用回数超過・自己招待・既存共有への上書き不可。
  無効・期限切れ・使用済みはすべて同じエラー文言にして推測の手がかりを与えない。
  端末側でも 10 分 5 回の試行制限（補助的対策）
- ログ・URL に機密情報を含めない（記録内容は console に出さない。ハッシュルーティングで日付等も state で受け渡し）
- 広告 SDK・アナリティクス不使用。CSP を設定
- ログアウト時に Firestore のオフラインキャッシュ（IndexedDB）と端末内の通知履歴を消去
- アカウント削除: 再認証 → 共有解除 → 招待・記録・プロフィール削除 → 認証アカウント削除

テスト: `tests/rules/firestore.rules.test.ts`（40 ケース）

## 通知の設計と制約

- アプリ内通知: 予定日リマインドはアプリ起動・復帰時に判定。パートナーの開始/終了/体調更新は
  Firestore のリアルタイム購読で検知し、前回確認時点との差分のみ通知（同じ通知は 1 回）
- 端末通知: 通知許可時、アプリがバックグラウンドの間に Service Worker の `showNotification` で表示。
  プライバシーモード ON（既定）では「ふたり周期 / 新しいお知らせがあります」のみ表示
- **プッシュ通知（アプリを閉じている間）**: Cloudflare Workers（無料プラン）の送信サーバー（`worker/`）から Web Push で送信。
  - 記録者のアプリが記録時に `/notify` へ種類（開始/終了/更新）と項目名だけを送り、サーバーは ID トークンで本人確認したうえで、
    共有の承認状態・共有項目・相手の通知設定を Firestore から読んで判断する（記録内容はアプリから送らない）
  - 予定日リマインドは毎時の定期実行で、各ユーザーの現地時刻 9 時に判定
  - 購読情報: `users/{uid}/push/{sha256(endpoint)}`（本人のみ読み書き）。連続送信抑制: `pushState/{uid}`（サーバー専用・クライアント不可）
  - 暗号化（RFC 8291）と VAPID（RFC 8292）は WebCrypto で実装し、独立実装（http_ece）での復号テストで検証
  - 設定手順: [PUSH_SETUP.md](PUSH_SETUP.md)
