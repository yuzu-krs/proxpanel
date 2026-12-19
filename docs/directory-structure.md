# ディレクトリ構成設計 (`directory-structure.md`)

## 1. モノレポ全体構造

単一リポジトリ内で Backend / Node Agent（Go）、Frontend（React + Vite）、マイグレーション、公式ゲームテンプレート、デプロイ構成、設計ドキュメントを一元管理する。

```text
proxpanel/
├── cmd/
│   └── proxpanel/                  # 単一バイナリ エントリポイント
│       ├── main.go                 # Cobra ルートコマンド起動
│       ├── cmd_all_in_one.go       # `proxpanel all-in-one` (Panel + 内蔵Agent統合起動)
│       ├── cmd_panel.go            # `proxpanel panel` (Control Plane 単体起動)
│       ├── cmd_agent.go            # `proxpanel agent` (Node Agent 単体起動・enroll)
│       ├── cmd_db.go               # `proxpanel db` (migrate / backup / migrate-engine)
│       └── cmd_admin.go            # `proxpanel admin` (初期パスワードリセット等の緊急保守CLI)
│
├── internal/
│   ├── domain/                     # 【最内層】ビジネスエンティティ・値オブジェクト・共通エラー型
│   │   ├── user.go                 # User, Role, Permission, TwoFactorSecret
│   │   ├── server.go               # Server, ServerStatus, ResourceLimits, ServerPort
│   │   ├── node.go                 # Node, NodeResources, EnrollmentToken
│   │   ├── proxlane.go             # ProxlaneAccount, TunnelAllocation, ReservedEndpoint
│   │   ├── template.go             # GameTemplate, TemplateVariable, InstallScriptSpec
│   │   ├── backup.go               # Backup, BackupTarget (Local / S3)
│   │   ├── schedule.go             # Schedule, ScheduleTask
│   │   ├── apikey.go               # ExternalAPIKey, PersonalAccessToken, WebhookEndpoint
│   │   ├── audit.go                # AuditLog
│   │   └── errors.go               # ドメインエラー定義 (ErrQuotaExceeded, ErrSuspended 等)
│   │
│   ├── repository/                 # 【データ抽象層】DB 非依存の Repository インターフェース群
│   │   ├── interfaces.go           # Store, TxManager, 各エンティティ Repository 定義
│   │   ├── sqlite/                 # Phase 1 実装: Pure Go SQLite (WAL 最適化)
│   │   │   ├── db.go               # Writer(1) / Reader(N) コネクションプール・PRAGMA 初期化
│   │   │   ├── tx.go               # トランザクション制御
│   │   │   ├── user_repo.go
│   │   │   ├── server_repo.go
│   │   │   ├── node_repo.go
│   │   │   ├── proxlane_repo.go
│   │   │   ├── template_repo.go
│   │   │   ├── backup_repo.go
│   │   │   ├── schedule_repo.go
│   │   │   ├── apikey_repo.go
│   │   │   └── audit_repo.go
│   │   └── postgres/               # 将来拡張用予約: PostgreSQL 実装差し替えパッケージ
│   │       └── doc.go              # PostgreSQL アダプタ実装規約
│   │
│   ├── datamigrator/               # ストレージエンジン間データ移行基盤 (SQLite -> PostgreSQL)
│   │   ├── migrator.go             # トポロジカル順テーブル読出・バッチ書込・整合性検証
│   │   └── checksum.go             # 行数・正規化レコードハッシュ照合ロジック
│   │
│   ├── service/                    # 【アプリケーション層】ユースケース・ビジネスロジック
│   │   ├── setup_service.go        # 初期セットアップ判定・初期管理者作成・ローカルノード自動登録
│   │   ├── auth_service.go         # ログイン、セッション、TOTP 2FA、パスワード変更
│   │   ├── user_service.go         # ユーザー管理、サブユーザー招待、サーバー別 RBAC 評価
│   │   ├── server_service.go       # サーバー作成・電源操作・Suspend/Unsuspend・再インストール
│   │   ├── proxlane_service.go     # トークン連携、プラン枠照会、トンネル割当排他制御
│   │   ├── provisioning_service.go # 外部API向けプロビジョニング・冪等キー管理・Outbound Webhook配信
│   │   ├── template_service.go     # 公式テンプレート同期、カスタムYAML検証・インポート
│   │   ├── backup_service.go       # バックアップ指示、世代ローテーション、復元調整
│   │   ├── schedule_service.go     # Cron スケジューラエンジン
│   │   └── audit_service.go        # 監査ログ記録・検索
│   │
│   ├── nodegateway/                # Panel ⇄ Node Agent 通信の抽象境界
│   │   ├── gateway.go              # NodeGateway インターフェース定義
│   │   ├── inprocess/              # `all-in-one` 用: 同一プロセス内 Agent を直接呼び出すアダプタ
│   │   └── remotemtls/             # マルチノード用: mTLS HTTP + WebSocket クライアントアダプタ
│   │
│   ├── api/                        # HTTP / WebSocket プレゼンテーション層
│   │   ├── router.go               # ルーティング統合・SPA フォールバック配信
│   │   ├── middleware/             # 認証、RBAC、レート制限、CSRF、セキュリティヘッダ、監査証跡
│   │   ├── clientv1/               # `/api/v1/*` (Web UI・一般ユーザー・管理者向け API)
│   │   ├── externalv1/             # `/api/external/v1/*` (契約サイト連携用 Application API)
│   │   ├── agentrpcv1/             # `/internal/agent/v1/*` (リモート Agent 接続・mTLS エンドポイント)
│   │   └── ws/                     # WebSocket Hub (コンソール・メトリクス・トンネル状態配信)
│   │
│   ├── agent/                      # 【Node Agent 実装】各ゲームホスト上で動作するコアエンジン
│   │   ├── engine.go               # Agent ライフサイクル・起動時 Reconcile (状態再同期)
│   │   ├── runtime/                # コンテナランタイム制御
│   │   │   ├── docker.go           # Docker Engine 実装 (隔離ブリッジ、cgroups、非特権実行)
│   │   │   ├── installer.go        # インストール専用一時コンテナ実行制御
│   │   │   └── mock.go             # Docker 未稼働の開発環境・単体テスト用モックランタイム
│   │   ├── tunnel/                 # Proxlane CLI プロセス管理
│   │   │   ├── supervisor.go       # サーバー別 `proxlane start` 起動・死活監視・指数バックオフ再接続
│   │   │   ├── configgen.go        # コンテナ内部IP宛て `proxlane.yml` 生成
│   │   │   └── parser.go           # Proxlane 出力 (JSONL / 標準ログ) パーサー
│   │   ├── files/                  # パストラバーサル・Symlink 脱出防止付き SafeFS 操作・圧縮展開
│   │   ├── sftp/                   # 内蔵 SFTP サーバー (Panel 認証連携 + SafeFS マウント)
│   │   ├── backup/                 # ボリュームアーカイブ作成・リストア・S3 マルチパート転送
│   │   └── state/                  # ローカル状態キャッシュ (Panel 停止中の自律稼働・復旧用)
│   │
│   ├── proxlane/                   # Proxlane Control API クライアント & モックサーバー
│   │   ├── client.go               # プラン・使用枠・予約エンドポイント API クライアント
│   │   └── mockserver.go           # 開発・E2E テスト用 Proxlane API シミュレータ
│   │
│   ├── template/                   # ゲームテンプレート (Egg) 仕様パーサー・バリデーター・変数展開
│   ├── security/                   # AES-256-GCM 暗号器、内蔵 mTLS CA 証明書発行器、トークン生成
│   └── webui/                      # `web/dist` を `go:embed` で保持し配信するラッパー
│
├── migrations/
│   ├── embed.go                    # マイグレーション SQL の `embed.FS` 定義
│   ├── sqlite/                     # Phase 1: SQLite スキーマ定義
│   │   └── 0001_initial_schema.sql
│   └── postgres/                   # 将来拡張用: PostgreSQL スキーマ配置予定ディレクトリ
│
├── templates/
│   ├── embed.go                    # 公式ゲームテンプレートの `embed.FS` 定義
│   └── official/
│       ├── minecraft-java-vanilla.yaml
│       ├── minecraft-java-paper.yaml
│       ├── minecraft-java-fabric.yaml
│       ├── minecraft-java-forge.yaml
│       └── minecraft-java-neoforge.yaml
│
├── web/                            # フロントエンド (React + TypeScript + Vite + Tailwind CSS v4)
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   └── src/
│       ├── api/                    # 型付き API クライアント & TanStack Query hooks
│       ├── components/
│       │   ├── layout/             # サイドバー、ヘッダ、テーマ・言語切替
│       │   ├── ui/                 # 共通プリミティブ (Button, Dialog, Badge, Table, Toast)
│       │   ├── server/             # コンソール、リソースグラフ、ファイル管理、バックアップUI
│       │   └── proxlane/           # Proxlane プラン枠ゲージ、トンネルスイッチ、公開アドレスカード
│       ├── pages/                  # ルート単位の画面コンポーネント
│       ├── hooks/                  # WebSocket 購読・権限判定カスタムフック
│       ├── i18n/                   # `ja.json` / `en.json`
│       └── types/                  # API レスポンス・ドメイン型定義
│
├── deploy/
│   ├── Dockerfile                  # マルチステージビルド (Frontend + Go + Proxlane CLI 同梱)
│   ├── docker-compose.yml          # シングルノード標準導入用 Compose 定義
│   ├── docker-compose.agent.yml    # マルチノード増設時の Agent 専用 Compose 定義
│   └── scripts/
│       └── install.sh              # Linux ワンライナーセットアップ補助スクリプト
│
├── docs/                           # 設計ドキュメント一式
├── LICENSE                         # MIT License
└── README.md                       # プロジェクト概要
```

---

## 2. レイヤー間の依存方向ルール

パッケージ間の循環参照を防ぎ、DB 差し替えやシングル／マルチノード切替をクリーンに保つため、依存方向を厳格に単一方向へ制限する。

```mermaid
flowchart TD
    CMD["cmd/proxpanel<br/>(DI 組み立て・起動設定)"]
    API["internal/api<br/>(HTTP / WS / Middleware)"]
    SVC["internal/service<br/>(ユースケース・トランザクション境界)"]
    GW["internal/nodegateway<br/>(Interface)"]
    REPO["internal/repository<br/>(Interface)"]
    DOM["internal/domain<br/>(純粋な構造体・ビジネスルール)"]

    SQLITE["internal/repository/sqlite<br/>(SQLite 実装)"]
    PG["internal/repository/postgres<br/>(将来: Postgres 実装)"]
    INPROC["internal/nodegateway/inprocess<br/>(all-in-one アダプタ)"]
    MTLS["internal/nodegateway/remotemtls<br/>(マルチノード mTLS アダプタ)"]
    AGENT["internal/agent<br/>(Docker / Proxlane CLI / SafeFS)"]

    CMD --> API & SVC & SQLITE & INPROC & MTLS & AGENT
    API --> SVC & DOM
    SVC --> REPO & GW & DOM
    REPO --> DOM
    GW --> DOM

    SQLITE -.->|"implements"| REPO
    PG -.->|"implements"| REPO
    INPROC -.->|"implements"| GW
    MTLS -.->|"implements"| GW
    INPROC --> AGENT
```

### 設計上の鉄則

1. **`internal/domain` はいかなる外部パッケージ（SQL ドライバ、HTTP、Docker SDK）にも依存しない。**
2. **`internal/service` に生の SQL 文を一切書かない。** すべての永続化操作は `internal/repository.Store` インターフェース経由で行う。
3. **`internal/service` は Agent が同一プロセスかリモートかを意識しない。** すべて `internal/nodegateway.NodeGateway` インターフェース経由で呼び出す。
4. **`go:embed` による完全自己完結バイナリを維持する。** `web/dist`・`migrations/sqlite`・`templates/official` はビルド時にバイナリへ埋め込まれ、外部アセットファイルの配置ミスによる起動失敗を起こさない。
