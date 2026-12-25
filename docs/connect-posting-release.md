# Connect 投稿改善のリリース

## 対象

- Vercel の `sns-app` は `atom2048/Connect` の `master` から本番を作成する。ビルド入口は `vite.config.vercel-connect.ts`。
- 本番ドメインは `sns-app-ashen.vercel.app`。Worker は `connect-social-standalone`。D1 は `connect-social`、R2 は `connect-social-media`。
- 本番の従来 UI は Firebase Auth と Firestore に書き込む。D1 ネイティブ投稿とコメントは Worker を経由して D1 だけに書き込む。Firestore 由来の投稿では Worker がコメントを Firestore から取得し、Firebase ID トークンを使って正本の Firestore に保存する。
- 予約は既存の `push-delivery` キューから時刻指定でキックする。`reconcileNotificationPipeline` は障害時の回復経路として残す。

## 順序と確認

1. 既存の Vercel 本番デプロイ、Worker バージョン、Firestore/Storage Rules、Firebase Functions のリビジョンを記録する。
2. Preview の Firebase と Worker の接続先を確認する。本番と共有している場合は読み取り確認に限定する。投稿や権限の試験は隔離した Firebase、D1、R2 で行う。
3. 本番適用済みの `0010_post_acl_and_scheduling.sql` と `0011_acl_projection_media.sql` が台帳にあることを確認する。Worker 更新に先立って `0012_comment_media_cleanup.sql` を適用し、追加された掃除用テーブルを確認する。既存の `content_source` とコメントの `media_json` を使用する。
4. Firebase の既存 Cloud Tasks OIDC サービスアカウントで予約タスクの生成と処理を確認する。Functions のデプロイは `enqueueScheduledPostPublication`、`processPushDeliveryTask`、`reconcileNotificationPipeline` と通知種別の変更対象を指定して行い、既存の ACL 投影・QR・アカウント関連関数を保持する。
5. Worker の新バージョンを登録する。Vercel の Preview から新しい `/api/content` がそのプロジェクトの Firestore に到達することを確認する。
6. 新しいフロントエンドを公開し、旧引用スナップショットを移す。`node scripts/archive-legacy-quote-snapshots.mjs --project connect-b5e82` で件数を調べ、同じコマンドに `--apply` を付けて管理者専用の履歴へ移す。処理は再実行できる。
7. Firestore Rules を反映してから Worker の配信を切り替える。新しいコメント経路には親投稿の閲覧権限を検証する Firestore Rules が必要で、旧フロントエンドの横断 SDK クエリは新ルールで拒否されるため、この順序を保つ。
8. 旧添付では Worker の `/api/media/legacy` が現行の投稿・コメントの閲覧権限を確認し、D1 の `legacy_media_map` に登録済みの R2 オブジェクトに対して有効期限 2 分の URL を発行する。2026-12-23 の本番調査では対象 238 の旧 Firebase URL がすべて 403 を返した。
   Firebase Storage SDK と旧 DM に対するクライアント直接アクセスは配信中のルールと同じく拒否する。
9. Firestore と D1 のアクセス制御を確認する。Firestore の直接読み取りと Vercel のコンテンツ API は Firestore の `userBlocks` を適用する。D1 の公開・メディア・コメント API は D1 のブロックを適用する。本番 D1 のブロックは 2026-12-23 時点で 0 件。
10. Firestore コメント添付の回収を有効にする場合は、D1 の `0013_firestore_comment_media_cleanup.sql`、新クライアントと確認 API、Firestore Rules の順に反映する。Vercel 本番と Worker に専用の `COMMENT_MEDIA_CLEANUP_SECRET` を設定し、最後に Worker の回収処理を有効にする。既存の Cron で 7 日を超えた添付を検査し、Firestore が送信 ID を廃止したものだけを削除する。回収を停止する場合は Worker の秘密値を外し、既存の廃止記録と Firestore Rules を保持する。

## 切り戻し

Vercel の直前デプロイと Worker の直前バージョンを使用する。D1 の追加列とテーブル、Firestore の予約ドキュメント、R2 の添付ファイルは保持する。開放的な旧 Firestore Rules に戻すと非公開本文への直接読み取りが復活するため、旧 UI 全体へ戻す前にフィードの互換経路を確認する。予約タスクが重複しても、Firestore の同じ予約ドキュメントを読み直してから原子的に公開・削除する。

## ローカルの実体テスト

`tests/integration/connect-comment-rules.mjs` は Auth、Firestore、Storage エミュレーターで実行する。`tests/integration/d1-comment-media.mjs` はローカル Wrangler に対して実行し、Better Auth の実セッションと D1/R2 バインディングを使う。テスト対象ポートは `CONNECT_D1_INTEGRATION_PORT` で指定できる。OneDrive が Wrangler の一時出力を拒否する場合は、リポジトリ外のローカルフォルダーにテスト用にコピーする。
