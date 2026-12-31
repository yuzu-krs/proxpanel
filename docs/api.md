# API 設計 (`api.md`)

## 1. API 全体構成（3 系統の分離）

Proxpanel は利用主体と信頼境界に応じて API を明確に 3 系統へ分離する。

| API 系統 | ベースパス | 利用主体 | 認証方式 | 詳細ドキュメント |
| :--- | :--- | :--- | :--- | :--- |
| **1. Client API** | `/api/v1` | Web UI（管理者・一般ユーザー）および個人スクリプト | HttpOnly セッション Cookie (+ CSRF) または個人トークン (`pxp_pat_...`) | 本ドキュメント |
| **2. External Provisioning API** | `/api/external/v1` | 運営者の外部契約サイト・課金基盤・自動販売システム | スコープ付き Application API Key (`pxp_live_...`) | [docs/external-api.md](external-api.md) |
| **3. Internal Agent RPC** | `/internal/agent/v1` | リモートホスト上の `proxpanel agent`（※`all-in-one` 時はプロセス内直結） | mTLS クライアント証明書（初回登録時のみワンタイム Enrollment Token） | 本ドキュメント 第5章 |

---

## 2. 共通仕様

### 2.1 レスポンス・エラー形式
すべての JSON エラーレスポンスは以下の統一エンベロープで返却する。

```json
{
  "error": {
    "code": "PROXLANE_QUOTA_EXCEEDED",
    "message": "利用可能なProxlane同時トンネル枠（上限 3 枠）に達しています。",
    "details": {
      "limit": 3,
      "active": 3
    },
    "request_id": "req_0195b2e0a4c1"
  }
}
```

### 2.2 ページネーション
一覧取得系エンドポイントはカーソルまたはページ指定（`?page=1&per_page=25`、最大 `100`）に対応し、`meta` フィールドに総件数を付与する。

```json
{
  "data": [ ... ],
  "meta": {
    "page": 1,
    "per_page": 25,
    "total": 42
  }
}
```

### 2.3 レート制限
- 未認証エンドポイント（`/api/v1/auth/login` 等）: IP 単位で **10 req / min**（ブルートフォース防止）
- Client API 通常操作: ユーザー単位で **300 req / min**
- External Provisioning API: API キー単位で **600 req / min**（レスポンスヘッダ `X-RateLimit-Remaining` 付与）

---

## 3. Client API エンドポイント一覧 (`/api/v1`)

### 3.1 初期セットアップ & 認証

| メソッド | パス | 権限 | 説明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/setup/status` | Public | 初期セットアップ未完了かどうかを返す |
| `POST` | `/api/v1/setup/initialize` | Public (初回のみ) | 初期管理者アカウントを作成しセットアップを完了（完了後は 403 固定） |
| `POST` | `/api/v1/auth/login` | Public | メール/ユーザー名＋パスワード認証（2FA 有効時は `mfa_required` トークン返却） |
| `POST` | `/api/v1/auth/login/2fa` | MFA Pending | TOTP コードまたはリカバリーコード検証・セッション確立 |
| `POST` | `/api/v1/auth/logout` | Authenticated | 現在セッション破棄 |
| `GET` | `/api/v1/auth/me` | Authenticated | ログイン中ユーザー情報・保持権限一覧取得 |
| `POST` | `/api/v1/auth/totp/setup` | Session | TOTP の初期登録。すでに有効な場合は再登録を拒否 |
| `POST` | `/api/v1/auth/totp/enable` | Session | 確認コードを検証して二要素認証を有効化 |
| `POST` | `/api/v1/auth/totp/disable` | Session | 現在のパスワードを確認して二要素認証を無効化 |
| `POST` | `/api/v1/auth/password` | Session | `current_password` と `new_password` を指定。成功すると全セッションと個人アクセストークンが失効し、再ログインが必要 |
| `GET` / `POST` / `DELETE` | `/api/v1/auth/tokens` | Session | 個人用アクセストークン（PAT）の一覧・発行・失効 |

`Session` の操作にはログイン時のセッションが必要です。パスワード変更後は全端末で再ログインしてください。個人アクセストークンを使うスクリプトには新しいトークンを発行してください。

### 3.2 Proxlane 連携・トンネル管理

| メソッド | パス | 権限 | 説明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/proxlane/overview` | Authenticated | プラン、同時トンネル使用数/上限、固定枠空き数、月間帯域使用率を返す（※一般ユーザーにはトークン情報を隠蔽し枠状況のみ返却可、詳細管理は Admin 限定） |
| `PUT` | `/api/v1/proxlane/token` | Admin | `PROXLANE_AGENT_TOKEN` の登録・疎通検証・即時同期 |
| `DELETE` | `/api/v1/proxlane/token` | Admin | Proxlane トークン連携解除（稼働中トンネルがある場合は確認フラグ必須） |
| `POST` | `/api/v1/proxlane/sync` | Admin | Proxlane API から最新の契約プラン・予約固定エンドポイント一覧を再取得 |
| `GET` | `/api/v1/proxlane/endpoints` | Admin | 同期済み予約固定エンドポイント（TCP/UDP）一覧と割当先サーバー表示 |
| `POST` | `/api/v1/proxlane/endpoints` | Admin | 固定エンドポイントの新規予約（※Proxlane P1 API 対応時）または手動予約枠登録 |

### 3.3 ゲームサーバー管理・電源・トンネル割当

| メソッド | パス | 権限 | 説明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/servers` | Authenticated | アクセス権のあるサーバー一覧（公開アドレス・稼働状態・トンネル状態含む） |
| `POST` | `/api/v1/servers` | Admin | サーバー新規作成（テンプレート選択・リソース設定・Proxlane 公開設定） |
| `GET` | `/api/v1/servers/{id}` | `server:view` | サーバー詳細・ポート割当・現在のリソース統計 |
| `PATCH` | `/api/v1/servers/{id}` | `settings.manage` | サーバー名、環境変数、起動コマンド、自動起動/クラッシュ復旧設定の更新 |
| `PATCH` | `/api/v1/servers/{id}/resources` | Admin | CPU / メモリ / ディスク上限・最大バックアップ世代数の変更 |
| `POST` | `/api/v1/servers/{id}/reinstall` | `settings.manage` | テンプレートのインストールスクリプトを再実行 |
| `POST` | `/api/v1/servers/{id}/suspend` | Admin | サーバーの一時停止（コンテナ・トンネル強制停止＆一般操作ロック） |
| `POST` | `/api/v1/servers/{id}/unsuspend` | Admin | 一時停止の解除 |
| `DELETE` | `/api/v1/servers/{id}` | Admin | サーバー削除（コンテナ・ボリューム・トンネル設定の完全クリーンアップ） |
| `POST` | `/api/v1/servers/{id}/power` | `power.manage` | `{"action": "start" \| "stop" \| "restart" \| "kill"}` |
| `POST` | `/api/v1/servers/{id}/command` | `console.write` | コンソールコマンド送信（REST 経由） |
| `PUT` | `/api/v1/servers/{id}/ports/{portId}/tunnel` | `tunnel.manage` | 外部公開の ON/OFF 切替、動的／予約固定エンドポイントの変更 |

### 3.4 ファイル管理・バックアップ・スケジュール・サブユーザー

| メソッド | パス | 権限 | 説明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/servers/{id}/files/list` | `files.read` | 指定パス（`?path=/plugins`）配下のエントリ一覧 |
| `GET` | `/api/v1/servers/{id}/files/content` | `files.read` | テキストファイル本文取得（サイズ上限超過時は拒否） |
| `PUT` | `/api/v1/servers/{id}/files/content` | `files.write` | テキストファイル保存 |
| `POST` | `/api/v1/servers/{id}/files/upload` | `files.write` | マルチパート／ストリームアップロード |
| `GET` | `/api/v1/servers/{id}/files/download` | `files.read` | 署名付き短命トークンまたはストリームによるファイルダウンロード |
| `POST` | `/api/v1/servers/{id}/files/mutate` | `files.write` | `mkdir` / `rename` / `move` / `copy` / `delete` |
| `POST` | `/api/v1/servers/{id}/files/compress` | `files.write` | 選択ファイル群を `zip` / `tar.gz` に圧縮 |
| `POST` | `/api/v1/servers/{id}/files/decompress` | `files.write` | アーカイブ展開（Zip Slip 検査・展開サイズ上限チェック付き） |
| `GET` / `POST` | `/api/v1/servers/{id}/backups` | `backups.manage` | バックアップ一覧・手動バックアップ作成 |
| `POST` | `/api/v1/servers/{id}/backups/{bid}/restore` | `backups.manage` | バックアップからの復元（稼働中の場合は停止確認） |
| `PATCH` / `DELETE` | `/api/v1/servers/{id}/backups/{bid}` | `backups.manage` | バックアップのロック切替・削除 |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/servers/{id}/schedules...` | `settings.manage` | Cron スケジュールと配下タスクの CRUD・即時テスト実行 |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/servers/{id}/members...` | `subusers.manage` | サーバー別サブユーザーの追加・ロール権限変更・削除 |

### 3.5 管理機能（ユーザー・ノード・テンプレート・外部連携・監査ログ）

| メソッド | パス | 権限 | 説明 |
| :--- | :--- | :--- | :--- |
| `GET` / `PUT` | `/api/v1/admin/startup` | Admin（変更にはログインセッションが必要） | Windows サインイン時の自動起動。更新時は `{"enabled":true}` または `{"enabled":false}` を送信。応答は `supported` と `enabled` の真偽値 |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/admin/users...` | Admin | 全ユーザーアカウントの作成・ロール変更・有効/無効化 |
| `GET` / `POST` / `DELETE` | `/api/v1/admin/nodes...` | Admin | ノード一覧・新規リモートノード追加トークン発行・削除 |
| `GET` | `/api/v1/templates` | Authenticated | 利用可能なゲームテンプレート一覧・入力変数スキーマ取得 |
| `POST` / `PUT` / `DELETE` | `/api/v1/admin/templates...` | Admin | カスタム YAML テンプレートのバリデーション・登録・更新・削除 |
| `GET` / `POST` / `DELETE` | `/api/v1/admin/external-keys...` | Admin | 外部プロビジョニング用 API キーの発行・スコープ設定・失効 |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/v1/admin/webhooks...` | Admin | Outbound Webhook 通知先の管理・テスト送信・配信履歴確認 |
| `GET` | `/api/v1/admin/audit-logs` | Admin | システム全体の操作監査ログ検索・フィルタリング |

---

## 4. WebSocket プロトコル設計 (`/api/v1/servers/{id}/ws`)

1 本の WebSocket 接続上で、コンソール出力・リソース統計・サーバーステータス・Proxlane トンネル状態変化をリアルタイム多重配信する。

### 4.1 認証と認可
- 同一オリジン UI からは HttpOnly セッション Cookie + Origin 検証でハンドシェイク。
- 接続後も 60 秒ごとにユーザーのサーバー権限（アクセス剥奪・サーバー Suspend 有無）を再評価し、失効時は即時切断する。

### 4.2 Server → Client メッセージ例

```json
// 1. コンソール出力
{ "type": "console.output", "lines": ["[00:12:01 INFO]: Done (4.128s)! For help, type \"help\""] }

// 2. リソース統計 (2秒間隔)
{
  "type": "server.stats",
  "state": "running",
  "cpu_percent": 38.4,
  "memory_bytes": 2415919104,
  "memory_limit_bytes": 4294967296,
  "disk_bytes": 1288490188,
  "net_rx_bytes": 18452910,
  "net_tx_bytes": 54219022,
  "uptime_seconds": 3620
}

// 3. Proxlane トンネル状態更新
{
  "type": "tunnel.state",
  "port_id": "0195b2...",
  "status": "connected",
  "public_address": "mc1.proxlane.com:12001",
  "error_code": null
}
```

### 4.3 Client → Server メッセージ例

```json
{ "type": "console.command", "command": "say Server restarting in 5 minutes" }
{ "type": "power.action", "action": "restart" }
```

---

## 5. Internal Agent RPC 設計 (`/internal/agent/v1`)

マルチノード構成において `proxpanel panel` とリモート `proxpanel agent` が通信するための内部インターフェース（`all-in-one` 時は同一インターフェースを Go メソッド呼び出しで実行）。

1. **初回登録 (`POST /internal/agent/v1/enroll`)**
   - 管理者が発行した有効期限 15 分・1 回限りの Enrollment Token と Agent 生成 CSR（証明書署名要求）を送信。
   - Panel 内蔵 CA がクライアント証明書を署名返却し、以降は **mTLS 相互認証** のみで通信する。
2. **双方向制御ストリーム (`GET /internal/agent/v1/stream`)**
   - Agent から Panel へ常時 WebSocket over mTLS を張ることで、Agent 側が NAT 配下にある構成でも Panel からコンテナ制御コマンドをプッシュ可能とする。
   - ハートビート（10 秒間隔）、各コンテナ状態・メトリクス、トンネルの `public_address` 確定通知を非同期報告する。
3. **SFTP 認証照会 (`POST /internal/agent/v1/sftp/authorize`)**
   - ユーザーが SFTP クライアントで Agent へ接続した際、ユーザー名（`<username>.<short_server_id>`）とパスワード／SSH 公開鍵を検証し、`files.read` / `files.write` の許可レベルを返す。
