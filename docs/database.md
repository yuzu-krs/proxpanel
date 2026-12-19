# データベース設計 (`database.md`)

## 1. データベース基本方針

### 1.1 段階的ストレージ戦略
- **初期リリース（Phase 1）**: **SQLite のみ実装** する。ドライバには CGO 不要の Pure Go 実装（`modernc.org/sqlite`）を採用し、単一バイナリと 1 つのデータファイルだけで即座に稼働できる構成とする。
- **将来拡張（PostgreSQL 対応）**: ドメイン層・サービス層から SQLite 固有の仕様を排除し、`internal/repository` インターフェース越しにデータアクセスを行う。これにより、将来マルチノード・高負荷運用が必要になった際、`internal/repository/postgres` アダプタの追加と内蔵データ移行コマンド（`proxpanel db migrate-engine`）のみで PostgreSQL へ無損失移行できる設計とする。

### 1.2 SQLite チューニング設計（WAL + Read/Write プール分離）
SQLite を本番の Web API + バックグラウンド監視で安定稼働させるため、初期化時に以下の PRAGMA とコネクションプール分離を必須適用する。

```sql
PRAGMA journal_mode = WAL;          -- 読み取りと書き込みの並行実行を許可
PRAGMA synchronous = NORMAL;        -- WAL下での安全性とI/O性能の最適バランス
PRAGMA busy_timeout = 5000;         -- 競合時に最大5秒待機
PRAGMA foreign_keys = ON;           -- 外部キー制約を強制
PRAGMA temp_store = MEMORY;         -- 一時テーブルをメモリ配置
PRAGMA cache_size = -32000;         -- ページキャッシュ約32MB確保
```

- **コネクションプール分離**:
  - `writeDB (*sql.DB)`: `SetMaxOpenConns(1)` に固定。Go ランタイム側で書き込みを直列化し、`SQLITE_BUSY` エラーを根本から防ぐ。
  - `readDB (*sql.DB)`: `SetMaxOpenConns(max(4, runtime.NumCPU()))` に設定。WAL モードのスナップショット読み取りを並列処理する。

### 1.3 DB 方言への依存を最小化するスキーマ規約
将来の PostgreSQL 対応およびデータ移行を容易にするため、以下の規約を全テーブルで統一する。

| 要素 | 設計ルール | SQLite 表現 | 将来の PostgreSQL 表現 |
| :--- | :--- | :--- | :--- |
| **主キー (PK)** | アプリ側（Go）で **UUIDv7**（時系列ソート可能）を生成。DB 側の `AUTOINCREMENT` / `SERIAL` 連番に依存しない | `TEXT PRIMARY KEY` | `UUID PRIMARY KEY` |
| **日時** | すべて UTC で扱い、Repository 層で `time.Time` と変換 | `TEXT` (`RFC3339Nano` 固定幅または統一形式) | `TIMESTAMPTZ` |
| **真偽値** | Repository 層で `bool` にマッピング | `INTEGER NOT NULL CHECK (col IN (0, 1))` | `BOOLEAN NOT NULL` |
| **JSON 構造データ** | SQL 関数（`json_extract` 等）で検索せず、検索対象項目は正規化カラムに切り出す | `TEXT NOT NULL` (JSON 文字列) | `JSONB NOT NULL` |
| **大文字小文字無視の一意制約** | `COLLATE NOCASE` や `CITEXT` に頼らず、アプリ側で小文字正規化した値を格納 | `TEXT NOT NULL UNIQUE` | `TEXT NOT NULL UNIQUE` |

---

## 2. ER 図

```mermaid
erDiagram
    users ||--o{ sessions : "has"
    users ||--o{ personal_access_tokens : "owns"
    users ||--o{ servers : "owns (owner_id)"
    users ||--o{ server_members : "participates"
    users ||--o{ audit_logs : "actor"

    nodes ||--o{ servers : "hosts"

    game_templates ||--o{ servers : "defines"

    proxlane_config ||--o{ proxlane_reserved_endpoints : "manages"
    proxlane_reserved_endpoints |o--o| server_ports : "assigned_to"

    servers ||--|{ server_ports : "exposes"
    servers ||--o{ server_members : "grants"
    servers ||--o{ backups : "stores"
    servers ||--o{ schedules : "automates"

    schedules ||--|{ schedule_tasks : "contains"

    external_api_keys ||--o{ audit_logs : "actor_api_key"
    webhook_endpoints ||--o{ webhook_deliveries : "dispatches"

    users {
        text id PK "UUIDv7"
        text email UK "小文字正規化済"
        text username UK "小文字正規化済"
        text display_name
        text password_hash "Argon2id"
        text global_role "admin | user"
        integer totp_enabled "0 | 1"
        text totp_secret_enc "AES-256-GCM"
        text external_id UK "外部契約サイトの顧客ID(NULL可)"
        integer is_active "0 | 1"
        text created_at
        text updated_at
    }

    nodes {
        text id PK "UUIDv7"
        text name UK
        integer is_local "all-in-one内蔵ノード=1"
        text address "https://ip:8443 または in-process"
        text cert_fingerprint
        text enrollment_token_hash
        text status "online | offline | maintenance"
        integer memory_total_mb
        integer disk_total_mb
        text last_seen_at
        text created_at
    }

    proxlane_config {
        text id PK "固定 'default'"
        text agent_token_enc "AES-256-GCM暗号化トークン"
        text token_masked "表示用マスク値"
        text plan_name "free | plus | pro | unknown"
        integer max_concurrent_tunnels
        integer max_reserved_tcp
        integer max_reserved_udp
        integer udp_allowed "0 | 1"
        integer bandwidth_used_bytes
        integer bandwidth_limit_bytes
        text sync_status "synced | degraded | unconfigured"
        text last_synced_at
        text updated_at
    }

    proxlane_reserved_endpoints {
        text id PK "UUIDv7"
        text remote_endpoint_id UK "Proxlane側の予約ID"
        text protocol "tcp | udp"
        text subdomain "任意サブドメイン"
        integer remote_port "予約固定ポート"
        text public_host "解決後ホスト名"
        text notes
        text synced_at
    }

    game_templates {
        text id PK "UUIDv7"
        text slug UK "例: minecraft-java-paper"
        text name
        text game_category "minecraft-java 等"
        text source_type "official | custom"
        text version
        text raw_yaml "テンプレートYAML全文"
        text parsed_spec_json "検証済み構造JSON"
        text checksum_sha256
        text created_at
        text updated_at
    }

    servers {
        text id PK "UUIDv7"
        text name
        text description
        text owner_id FK
        text node_id FK
        text template_id FK
        text external_id UK "外部契約サイトの契約ID(NULL可)"
        text status "installing | stopped | starting | running | stopping | crashed | install_failed"
        integer is_suspended "0 | 1 (未払い・管理者停止)"
        text suspend_reason
        integer cpu_limit_percent "100 = 1コア"
        integer memory_limit_mb
        integer disk_limit_mb
        integer auto_start "0 | 1"
        integer auto_restart_on_crash "0 | 1"
        integer max_backups "保持世代上限"
        text docker_image
        text env_vars_json "テンプレート変数K/V"
        text startup_command_override "NULL可"
        text container_id "Docker Container ID"
        text created_at
        text updated_at
    }

    server_ports {
        text id PK "UUIDv7"
        text server_id FK
        text name "primary | voicechat | query 等"
        text protocol "tcp | udp"
        integer container_port "例: 25565"
        integer is_primary "0 | 1"
        integer tunnel_enabled "0 | 1 (Proxlane公開ON/OFF)"
        text assignment_mode "dynamic | reserved"
        text reserved_endpoint_id FK "NULL可(UNIQUE)"
        text tunnel_status "stopped | starting | connected | reconnecting | error"
        text public_address "発行された host:port"
        text last_error_code "QUOTA_EXCEEDED 等"
        text updated_at
    }

    server_members {
        text id PK "UUIDv7"
        text server_id FK
        text user_id FK
        text role_preset "operator | developer | viewer | custom"
        text permissions_json "権限配列JSON"
        text created_at
    }

    backups {
        text id PK "UUIDv7"
        text server_id FK
        text name
        text storage_driver "local | s3"
        text storage_path
        integer size_bytes
        text checksum_sha256
        integer is_locked "0 | 1 (自動削除保護)"
        text status "creating | completed | failed | restoring"
        text created_at
        text completed_at
    }

    schedules {
        text id PK "UUIDv7"
        text server_id FK
        text name
        text cron_expr "5フィールドCron"
        integer only_when_online "0 | 1"
        integer is_active "0 | 1"
        text last_run_at
        text next_run_at
        text created_at
    }

    schedule_tasks {
        text id PK "UUIDv7"
        text schedule_id FK
        integer sequence_order
        text action_type "command | power | backup"
        text payload_json
        integer delay_seconds
    }

    external_api_keys {
        text id PK "UUIDv7"
        text name
        text key_prefix "pxp_live_xxxx"
        text key_hash UK "SHA-256"
        text scopes_json "許可スコープ配列"
        text allowed_ips_json "CIDR制限(空配列=無制限)"
        text expires_at "NULL可"
        text last_used_at
        integer is_revoked "0 | 1"
        text created_by FK
        text created_at
    }

    webhook_endpoints {
        text id PK "UUIDv7"
        text name
        text target_url
        text signing_secret_enc "HMAC署名用秘密鍵"
        text events_json "購読イベント配列"
        integer is_active "0 | 1"
        text created_at
    }

    webhook_deliveries {
        text id PK "UUIDv7"
        text endpoint_id FK
        text event_type
        text payload_json
        integer http_status
        integer attempt_count
        text next_retry_at
        text status "pending | delivered | dead"
        text created_at
    }

    audit_logs {
        text id PK "UUIDv7"
        text actor_type "user | external_api_key | system"
        text actor_id "NULL可"
        text server_id "NULL可"
        text action "server.create, tunnel.enable 等"
        text target_type
        text target_id
        text ip_address
        text metadata_json
        text created_at
    }
```

---

## 3. 主要テーブル制約・インデックス設計

データの整合性とトンネル枠の二重割り当て防止を DB 制約レベルでも保証する。

1. **`server_ports`（トンネル・予約枠の一意性保証）**
   - `UNIQUE (server_id, protocol, container_port)`: 同一コンテナの同一プロトコル・ポートの重複定義を禁止。
   - `UNIQUE (reserved_endpoint_id)`: `reserved_endpoint_id` が非 NULL の場合、1 つの Proxlane 予約固定エンドポイントを 2 つのサーバーに同時割り当てすることを DB 制約で完全に防ぐ（SQLite / PostgreSQL ともに複数 `NULL` は許容される標準仕様に合致）。
2. **`users` / `servers` の `external_id`**
   - `UNIQUE (external_id)`: 外部契約サイトの顧客 ID・サブスクリプション ID との 1 対 1 紐付けを保証（未連携レコードの `NULL` は複数許容）。
3. **`idempotency_keys` テーブル（外部 API 冪等制御）**
   - カラム: `key_hash TEXT PRIMARY KEY`, `api_key_id TEXT NOT NULL`, `request_fingerprint TEXT NOT NULL`, `response_status INTEGER`, `response_body_json TEXT`, `expires_at TEXT NOT NULL`。
   - インデックス: `idx_idempotency_expires_at (expires_at)` により期限切れキー（24時間経過）を定期パージする。
4. **検索用複合インデックス**
   - `servers (owner_id, created_at DESC)`
   - `servers (node_id, status)`
   - `server_members (user_id, server_id)` — `UNIQUE (server_id, user_id)`
   - `backups (server_id, created_at DESC)`
   - `audit_logs (server_id, created_at DESC)` および `audit_logs (created_at DESC)`

---

## 4. Repository インターフェース設計 (`internal/repository`)

ビジネスロジック（`internal/service`）は、以下のインターフェースのみを参照する。

```go
type Store interface {
    // WithTx はトランザクション境界を提供する。
    // トンネル枠チェック＋割当確定などの排他制御は必ず WithTx 内で実行する。
    WithTx(ctx context.Context, fn func(tx Store) error) error

    Settings() SettingsRepository
    Users() UserRepository
    Nodes() NodeRepository
    Proxlane() ProxlaneRepository
    Templates() TemplateRepository
    Servers() ServerRepository
    Backups() BackupRepository
    Schedules() ScheduleRepository
    APIKeys() APIKeyRepository
    Webhooks() WebhookRepository
    AuditLogs() AuditLogRepository
}
```

### トンネル枠割り当て時の排他制御パターン
- **SQLite 時**: `writeDB`（単一コネクション）上で `BEGIN IMMEDIATE` トランザクションを開始し、現在の有効トンネル数を集計して上限未満であることを確認してから `server_ports` を更新する。
- **将来の PostgreSQL 時**: `proxlane_config` の `'default'` 行に対する `SELECT ... FOR UPDATE` 行ロックを `ProxlaneRepository` 実装内部に隠蔽することで、サービス層のコードを 1 行も変更せずにマルチプロセス排他制御を実現する。

---

## 5. SQLite → PostgreSQL データ移行設計 (`proxpanel db migrate-engine`)

将来ユーザーの環境が成長し SQLite から PostgreSQL へ移行する際、安全かつワンコマンドで移行できる仕組みを設計しておく。

### 5.1 コマンドインターフェース（予定）

```bash
proxpanel db migrate-engine \
  --from "sqlite:///var/lib/proxpanel/proxpanel.db" \
  --to   "postgres://proxpanel:secret@db.internal:5432/proxpanel?sslmode=require" \
  --verify
```

### 5.2 移行アルゴリズムと整合性検証

```mermaid
flowchart LR
    A["1. 事前検査<br/>SQLiteロック確認 &<br/>空のPostgres接続確認"] --> B["2. スキーマ同期<br/>Postgres側へ同一Versionの<br/>Migrationを適用"]
    B --> C["3. 読取スナップショット<br/>SQLiteでRead-Only Tx開始"]
    C --> D["4. トポロジカル転送<br/>外部キー親→子の順序で<br/>500件ずつバッチ挿入"]
    D --> E["5. 完全性検証<br/>全テーブルの件数と<br/>正規化SHA-256を比較"]
    E -->|"完全一致"| F["6. Commit & 完了レポート出力"]
    E -->|"不一致"| G["6'. Rollback & エラー中断<br/>(元SQLiteは無傷)"]
```

1. **トポロジカル順序**: 外部キー制約を無効化する危険な手法は使わず、依存グラフの親テーブル（`users`, `nodes`, `game_templates`, `proxlane_config` 等）から子テーブル（`servers` → `server_ports` → `backups` 等）の順に正規投入する。
2. **非破壊保証**: 移行元 SQLite は `mode=ro`（読み取り専用）で開くため、万一ネットワークエラー等で途中失敗しても既存データは 1 バイトも破損しない。
3. **型マッピング吸収**: `datamigrator` が `domain` 型を経由して読み書きを行うため、`0/1` ⇄ `BOOLEAN` や `TEXT` ⇄ `UUID` / `TIMESTAMPTZ` / `JSONB` の型変換が自動的に検証・適用される。
