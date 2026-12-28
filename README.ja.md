# Avatar Message Hook

[English](README.md) | 日本語

アバター名とアイコンを上書きできる Sharkord 用 WebHook プラグインです。

このプラグインは外部からHTTPS経由でSharkord Serverにメッセージを送れるようにします。
投稿ごとに表示名とアバターを指定できます。
投稿の所有者は常にプラグインで、BOT バッジも付きます。

## 前提条件

投稿者の表示名とアバターを上書きできる Sharkord サーバーとクライアントが必要です。
対応版の例は [sharkordJa の 2586f40a](https://github.com/jinz9jinz8/sharkordJa/tree/2586f40a) です。

## ライセンス

[MIT](LICENSE)。同梱の `entities` デコーダーに適用される BSD-2-Clause の表示は、配布物の `LICENSE.entities` に収録しています。

## 導入

1. 管理画面から `avatar-message-hook-v<version>.tar.gz` をアップロードし、プラグインを有効化します。ソースからのビルド方法は[開発](#開発)を参照してください。
2. **Token Generator** タブで **Generate Token** を押し、タブを離れる前に **Copy** でコピーします。Bot 側の秘密情報ストアに保管し、**Settings → Webhook token** に貼り付けて保存します。保存すると以前のトークンは無効になります。`openssl rand -hex 32` でも生成できます。
3. **Allowed channels**（許可チャンネル）と **Allowed categories**（許可カテゴリー）の一方または両方を設定します。それぞれ複数選択できます。
4. 両ルートを HTTPS で公開します。リバースプロキシを使う場合はパスと `Authorization` ヘッダーを転送してください。閲覧者が外部アバターの配信元に直接接続するのを防ぐには、Sharkord のメディアプロキシを有効にします。

個別に許可したテキストチャンネルと、許可カテゴリーに属するテキストチャンネルのどちらにも投稿できます。両方に一致しても投稿は 1 回です。個別許可はチャンネルの移動後も有効です。カテゴリーを許可すると、**非公開を含む配下の全テキストチャンネル**が対象になります。チャンネルの新設と移動は即時反映されます。カテゴリーの選択肢を更新するにはプラグインを再読み込みしてください。

管理用の **Token Generator** タブでは、ブラウザの Web Crypto API で生成した 32 バイトの乱数を 64 桁の 16 進数で表示します。このタブから保存済みトークンの読み取りや変更は行いません。クリップボードへのアクセスが許可されていない場合は、選択された文字列を手動でコピーしてください。

両ルートとも、トークンと少なくとも 1 件の許可設定が必要です。DM と音声チャンネルには投稿できません。

## Webhook API

### 認証

両ルートで同じ **Webhook token** を使います。Sharkord へのログインや常時接続は不要です。リクエストごとに次のどちらか一方を使ってください。

| 方式 | 投稿先 URL | アップロード先 URL | ヘッダー |
| --- | --- | --- | --- |
| Bearer（既定） | `/plugins/avatar-message-hook/send` | `/plugins/avatar-message-hook/upload` | `Authorization: Bearer <token>` |
| URL（要有効化） | `/plugins/avatar-message-hook/send/<token>` | `/plugins/avatar-message-hook/upload/<token>` | `Authorization` を省略 |

送信側で認証ヘッダーを設定できない場合は、管理画面の **Allow token in URL** を有効にします。Bearer 認証も引き続き使えます。トークンには上記の生成例のような 16 進文字列を推奨します。空白、スラッシュ、バックスラッシュ、制御文字を含めず、パスの末尾に 1 区切りで指定してください。クエリパラメーターでは認証できません。本文形式、アップロード時のファイル名ヘッダー、投稿先の許可条件はどちらの方式でも共通です。

> **URL 全体を秘密情報として扱ってください。** プラグインのログには固定のルート名だけを使いますが、Sharkord 本体がプラグイン呼び出し前にデバッグログへパス全体を記録する場合があります。URL 認証の利用前に HTTP デバッグログを無効化し、プロキシのアクセスログでもトークン部分を伏せてください。URL が漏れた場合は **Webhook token** を交換してください。URL 認証だけを無効化しても同じトークンで Bearer 認証が可能です。

### メッセージを送る

`POST /plugins/avatar-message-hook/send` に `Content-Type: application/json` を付け、UTF-8 の JSON オブジェクトを送ります。リクエスト本文全体の上限は 64 KiB です。

```json
{
  "channelId": 123,
  "content": "こんにちは！\n2行目",
  "authorName": "Alice",
  "authorAvatarUrl": "https://example.org/alice.png"
}
```

| 項目 | 型 | 必須 | 条件 |
| --- | --- | --- | --- |
| `channelId` | number | はい | 許可されたテキストチャンネル 1 件を表す正の安全な整数。 |
| `content` | string | はい | 添付があっても空白だけの本文は不可。入力と変換後の HTML がそれぞれ 10,000 文字以内。 |
| `format` | string | いいえ | `text`（既定）または `html`。 |
| `authorName` | string | いいえ | 前後の空白を除去する前に 1～80 文字。空白のみ、制御文字、双方向制御文字は不可。 |
| `authorAvatarUrl` | string | いいえ | 2,048 文字以内の HTTPS URL。認証情報、空白、制御文字、バックスラッシュは不可。 |
| `files` | string[] | いいえ | `/upload` が返した ID を添付順に指定。重複は不可。 |

文字数は UTF-16 コード単位で数えます。使わない項目は省略してください。未知のキーと明示的な `null` は拒否します。プレーンテキストは特殊文字をエスケープして段落で囲み、改行を保持します。リンクプレビューは無効です。

`format: "html"` では `<p>`、`<strong>`、`<br>`、`<a href="https://example.org">リンク名</a>` を使えます。開始タグと終了タグを対応させてください。リンク先は認証情報を含まない HTTP(S) URL を二重引用符で囲みます。`href` の後に `target="_blank"` を指定できます。省略時は自動で追加します。本文中の特殊文字は HTML エスケープし、URL 中の & は `&amp;` と書きます。

成功時は HTTP 201 と `{"messageId":45678}` が返ります。Bot 側で元の投稿 ID と対応付けてください。**タイムアウトや HTTP 500 でも投稿済みの場合があります。** 二重投稿を避けるため、再送前に投稿先を確認してください。

### ファイルを添付する

1. `POST /plugins/avatar-message-hook/upload` に `Content-Type: application/octet-stream` と `X-File-Name: photo.jpg` を付け、空でないファイルのバイト列を 1 件ずつ送ります。ファイル名は UTF-8 で 255 バイト以内。空白のみ、`.`、`..`、パス区切り文字、制御文字、双方向制御文字は不可です。
2. HTTP 201 で `fileId` と `expiresAt`（Unix 時刻、ミリ秒）が返ります。各 ID を `/send` の JSON に指定します。

```json
{
  "channelId": 123,
  "format": "html",
  "content": "<p><strong>Alice</strong><br>散歩中に撮った写真です</p>",
  "files": ["<fileId>"]
}
```

1 投稿につき最大 20 件、合計 64 MiB です。Sharkord のアップロード設定、件数、ファイル単位の容量上限も適用します。一時領域はファイル名の保存分を含めて合計 512 MiB です。

ID は**アップロード完了から 30 分**で失効します。通常の送信失敗時は元の期限まで再利用できます。送信成功時は ID を消費し、保存された添付を Sharkord が管理します。期限切れの ID は即時無効になり、ファイルは起動時と毎分の回収対象になります。送信中に異常終了した場合、二重使用を防ぐため、処理中だったファイルを再起動時に破棄します。再アップロード前に投稿結果を確認してください。

### エラー

プラグインは `{"error":"invalid_author_name"}` のように固定のエラーコードを返します。ホストやプロキシが独自の応答を返す場合もあります。HTTP 429 で `Retry-After` が指定された場合は、その時間を待ってください。

| HTTP | コード | 意味 |
| --- | --- | --- |
| 400 | `invalid_json`、`invalid_payload` | UTF-8、JSON、オブジェクトの形式または項目名が不正。 |
| 400 | `invalid_channel_id`、`invalid_content`、`invalid_format`、`invalid_html` | 投稿先 ID、本文、形式、HTML のいずれかが不正。 |
| 400 | `invalid_author_name`、`invalid_avatar_url` | 投稿者の表示名または画像 URL が不正。 |
| 400 | `invalid_filename`、`invalid_attachments` | ファイル名が不正、空ファイル、ID 配列の形式不正または ID の重複。 |
| 401 | `unauthorized` | トークンの欠落・不一致、URL 認証が無効、または両方式の併用。 |
| 403 | `destination_forbidden`、`uploads_disabled` | 投稿先が存在しないか許可外、またはアップロードが無効。 |
| 409 | `attachment_busy` | 別の送信処理が同じ ID を使用中。 |
| 410 | `attachment_unavailable` | 不明、失効済み、使用済みなどで ID を利用できない。 |
| 413 | `request_too_large`、`content_too_long` | リクエストのバイト数または本文の文字数が上限を超過。 |
| 413 | `too_many_attachments`、`attachment_too_large` | 添付の件数、個別容量または合計容量が上限を超過。 |
| 415 | `unsupported_media_type` | 投稿は JSON、アップロードはファイル本体を指定。 |
| 500 | `internal_error` | 予期しない失敗。投稿済みの可能性あり。 |
| 503 | `not_configured`、`settings_changed` | 設定不足、個別許可に一致せず許可カテゴリーがすべて削除済み、または処理中に認証・許可設定が変更された。 |
| 507 | `temporary_storage_full` | 一時領域の容量不足。 |

## 開発

Bun 1.5.0 と GNU tar（`tar` コマンド）を用意し、プロジェクトのルートで実行します。

```sh
bun install --frozen-lockfile
bun run package
```

`manifest.json` のバージョンを使い、配布物は `dist/avatar-message-hook-v<version>.tar.gz` に出力されます。HTML 文字参照のデコーダーはビルド時に組み込まれるため、プラグイン導入時の追加パッケージは不要です。

ビルドと `bun test` には SDK サブモジュールは不要です。テストはループバック HTTP と模擬 SDK を使います。

型チェックやエディターの型補完を使う場合は、初回の clone 後と SDK の参照先を更新したときに次のコマンドを実行します。

```sh
bun run setup:sdk
bun run check
```

`setup:sdk` は、このリポジトリで固定した公式 [Sharkord](https://github.com/Sharkord/sharkord) のコミットを `sharkord-sdk/` に展開し、SDK とサーバーの依存関係をインストールします。[tsconfig.json](tsconfig.json) は両方の型宣言を参照します。

[smoke.ts](smoke.ts) で表示の組み合わせを試すには、`WEBHOOK_URL`（トークンを含まない送信用の完全な HTTPS URL）、`WEBHOOK_TOKEN`、`CHANNEL_ID`、`AVATAR_URL`（HTTPS 画像）を設定します。**`bun smoke.ts` を実行すると、指定したチャンネルに実際に 4 件投稿します。**

## 付録：このプラグインからの Sharkord SDK の利用

### 投稿ごとに表示名とアバターを指定する

プラグインの有効化時に、Sharkord は [index.ts](src/index.ts) の `onLoad(ctx)` を呼び出します。引数 `ctx` の型は `PluginContext` です。次の例では、投稿を許可されたチャンネルの ID を `channelId` として、`ctx.messages.send` で 1 件投稿します。

```ts
const options = {
  previews: false,
  authorName: "Alice",
  authorAvatarUrl: "https://example.org/alice.png",
};
const { messageId } = await ctx.messages.send(channelId, "<p>Hello!</p>", options);
```

`authorName` と `authorAvatarUrl` は個別に省略できます。省略した項目にはプラグインの表示が使われます。たとえば、上の例から `authorAvatarUrl` を省くと、表示名は Alice のまま、画像はプラグインのものになります。

| `authorName` | `authorAvatarUrl` | 表示名 | アバター |
| --- | --- | --- | --- |
| 省略 | 省略 | プラグイン名 | プラグイン画像 |
| Alice | 省略 | Alice | プラグイン画像 |
| 省略 | 画像 URL | プラグイン名 | 指定画像 |
| Alice | 画像 URL | Alice | 指定画像 |

表示の上書きはその投稿にだけ適用されます。投稿者ごとにユーザーを作成する必要はありません。`previews: false` は本文のリンクプレビューを無効にする設定です。

### Webhook から SDK 呼び出しまでをたどる

1. [webhook.ts](src/webhook.ts) の `registerWebhooks` が `ctx.http.post` で `/send` を登録します。認証を通ったリクエストは `sendMessage` が処理します。
2. [message.ts](src/message.ts) の `displayOptions` は、投稿ごとに新しいオプションを作り、検証した表示名と画像 URL だけを追加します。[sharkordJa PR #2](https://github.com/jinz9jinz8/sharkordJa/pull/2) で追加された 2 項目の型は、このファイルの `DisplayOptions` に定義しています。
3. [settings.ts](src/settings.ts) の `authorizeDestination` は `ctx.channels.get` で投稿先を取得し、チャンネルまたは所属カテゴリーに送信許可があるかを確認します。
4. 添付がある場合、[uploads.ts](src/uploads.ts) の `withFiles` が、このプラグインで発行した一時 ID を `{ name, data }` の配列に変換します。添付を読み込んだ後、`sendMessage` は投稿先の許可を再確認し、この配列を送信オプションの `files` に指定します。
5. `sendMessage` は `ctx.messages.send` を呼び出します。投稿に成功すると、プラグインは SDK が返した `messageId` を HTTP 201 のレスポンスで送信元に返します。
