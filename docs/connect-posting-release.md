# Connect 投稿改善のリリース

## 対象

- Vercel の `sns-app` は `atom2048/Connect` の `master` から本番を作成する。ビルド入口は `vite.config.vercel-connect.ts`。
- 本番ドメインは `sns-app-ashen.vercel.app`。Worker は `connect-social-standalone`。D1 は `connect-social`、R2 は `connect-social-media`。
- 本番の従来 UI は Firebase Auth と Firestore に書き込む。D1 ネイティブ投稿とコメントは Worker を経由して D1 だけに書き込む。Firestore 由来の投稿では Worker がコメントを Firestore から取得し、Firebase ID トークンを使って正本の Firestore に保存する。
- 予約は既存の `push-delivery` キューから時刻指定でキックする。`reconcileNotificationPipeline` は障害時の回復経路として残す。

## 順序と確認

1. 既存の Vercel 本番デプロイ、Worker バージョン、Firestore/Storage Rules、Firebase Functions のリビジョンを記録する。
2. Preview の Firebase と Worker の接続先を確認する。本番と共有している場合は読み取り確認に限定する。投稿や権限の試験は隔離した Firebase、D1、R2 で行う。
3. Worker 更新に先立って D1 の `0010_comment_media.sql` と `0011_comment_media_cleanup.sql` を適用する。両方とも追加のみ。D1 旧投稿の出どころは実データで確認してから適用する。UUID 形式の Firestore 移行データは個別に識別が必要。
4. Firebase の既存 Cloud Tasks OIDC サービスアカウントで予約タスクの生成と処理を確認する。新しい Web Push 資格情報は不要。
5. Worker を更新し、旧フロントエンドの読み取りと投稿メディアを確認する。Vercel の Preview から新しい `/api/content` がそのプロジェクトの Firestore に到達することを確認する。
6. 新しいフロントエンドが公開された後、Firestore Rules を反映する。旧フロントエンドが行う横断 SDK クエリは新ルールで拒否されるため、反映順序を逆にすると旧フィードが動作しない。
7. 旧引用スナップショットは `node scripts/archive-legacy-quote-snapshots.mjs --project connect-b5e82` で件数を調べ、同じコマンドに `--apply` を付けて管理者専用の履歴へ移す。処理は再実行できる。Rules の公開前にこの移行と確認を終える。
8. 旧 Storage URL のダウンロードトークン、Firestore と D1 間のブロック照合、隔離 Preview と本番の実操作を確認するまで、本番ブランチへの統合を完了扱いにしない。

## 切り戻し

Vercel の直前デプロイと Worker の直前バージョンを使用する。D1 の追加列とテーブル、Firestore の予約ドキュメント、R2 の添付ファイルは保持する。開放的な旧 Firestore Rules に戻すと非公開本文への直接読み取りが復活するため、旧 UI 全体へ戻す前にフィードの互換経路を確認する。予約タスクが重複しても、Firestore の同じ予約ドキュメントを読み直してから原子的に公開・削除する。

## ローカルの実体テスト

`tests/integration/connect-comment-rules.mjs` は Auth、Firestore、Storage エミュレーターで実行する。`tests/integration/d1-comment-media.mjs` はローカル Wrangler に対して実行し、Better Auth の実セッションと D1/R2 バインディングを使う。テスト対象ポートは `CONNECT_D1_INTEGRATION_PORT` で指定できる。OneDrive が Wrangler の一時出力を拒否する場合は、リポジトリ外のローカルフォルダーにテスト用にコピーする。
