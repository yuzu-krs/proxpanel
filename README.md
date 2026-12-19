<p align="left">
  <img src="docs/assets/logo.png" width="72" height="72" alt="ProxPanel Logo" />
</p>

# ProxPanel

**Proxlane ネイティブ連携・セルフホスト型オープンソース ゲームサーバー管理パネル**

ProxPanel は、自宅サーバーや VPS 上で動作し、[Proxlane](https://proxlane.com) のトンネル基盤とネイティブに連携して**ルーターのポート開放不要でゲームサーバーを外部公開できる** OSS のゲームサーバー管理パネルです。

管理パネル自体は安全なプライベートネットワーク内に閉じたまま、運営者 1 アカウント分の Proxlane トンネル枠を複数のゲームサーバーやユーザーへ柔軟に割り当てることができます。個人・コミュニティの自宅鯖から、外部の契約サイトと API 連携する小規模ホスティング事業者まで対応できる設計を目指しています。

> **現在のステータス**: 要件定義・アーキテクチャ設計フェーズ（実装開始前）

---

## コンセプト・特徴

- **Proxlane 前提のシンプルな外部公開**
  - ポート開放・DDNS・リバースプロキシ構築なしで、パネル上のスイッチひとつで TCP / UDP ゲームサーバーを公開
  - 運営者（パネルオーナー）1 人の Proxlane 契約枠（同時トンネル枠・予約固定ポート枠）をサーバー単位で配分・共有可能
  - 管理パネルの公開範囲（LAN / Tailscale 等）とゲーム通信の公開範囲（Proxlane Relay 経由）を完全に分離
- **単一バイナリ & オールインワン起動からマルチノードまで拡張**
  - フロントエンド（React SPA）を Go バイナリへ `embed` し、`proxpanel all-in-one` で 1 台のマシンに即座に構築可能
  - 将来台数が増えた際は同じバイナリを `proxpanel panel` と `proxpanel agent` に分離するだけでマルチノード構成へ移行可能
  - Proxlane CLI は公式コンテナ / セットアップスクリプトに標準同梱され、手動ダウンロード不要
- **ゼロ設定で始められる DB 設計と将来拡張**
  - 初期リリースは Pure Go 実装の **SQLite（WAL モード）** を採用し、外部 DB コンテナすら不要で軽快に動作
  - Repository 層でデータアクセスを抽象化し、将来の **PostgreSQL 対応** および **SQLite → PostgreSQL データ移行コマンド** を見据えた設計
- **コミュニティ拡張可能なゲームテンプレート（Egg 互換思想）**
  - 初期対応は **Minecraft Java Edition**（Vanilla / Paper / Fabric / Forge / NeoForge）
  - YAML テンプレートで Docker イメージ・起動変数・インストール手順・必要ポートを宣言的に定義し、将来的に Bedrock / Palworld / Rust / SteamCMD 系ゲームへ拡張可能
- **外部プロビジョニング API 標準搭載**
  - 自身の契約サイト・課金システムからサーバー自動作成・トンネル割当・一時停止（Suspend / Unsuspend）・削除を行える管理者向け外部 REST API と Webhook を標準提供

---

## アーキテクチャ概要

管理パネル（Control Plane）はゲーム通信の中継経路に入らず、プレイヤーの通信は **Proxlane Relay と各ノード（Game Container）間で直接処理** されます。

```mermaid
flowchart TB
    subgraph Internet["インターネット"]
        Player["プレイヤー<br/>(Minecraft Client 等)"]
        Store["外部契約サイト / 課金システム<br/>(任意・API連携)"]
        subgraph ProxlaneCloud["Proxlane (外部サービス)"]
            PxAPI["Proxlane Control API"]
            PxRelay["Proxlane Relay Server<br/>(TCP / UDP 転送・保護)"]
        end
    end

    subgraph PrivateNet["運営者環境 (自宅サーバー / VPS / LAN)"]
        Admin["管理者・サブユーザー<br/>(ブラウザ)"]

        subgraph ControlPlane["Control Plane (proxpanel panel / all-in-one)"]
            WebUI["Embedded Web UI<br/>(React + Vite + Tailwind)"]
            PanelAPI["Backend API<br/>(Client API / External API)"]
            DB[("SQLite (WAL)<br/>※将来 PostgreSQL 対応")]
        end

        subgraph DataPlane["Node (proxpanel agent / all-in-one 内蔵)"]
            Agent["Node Agent<br/>(Docker 制御・監視・SFTP)"]
            PxCLI["Proxlane CLI Process<br/>(セットアップ時同梱)"]
            subgraph DockerNet["隔離 Docker Bridge Network (icc=false)"]
                GS1["Game Container #1<br/>(Paper 1.21.4)"]
                GS2["Game Container #2<br/>(Fabric 1.21.1)"]
            end
        end
    end

    Admin -->|"HTTP / WebSocket (LAN内)"| WebUI
    WebUI --> PanelAPI
    Store -->|"HTTPS + Scoped API Key<br/>(/api/external/v1)"| PanelAPI
    PanelAPI --> DB
    PanelAPI <-->|"in-process (all-in-one)<br/>または mTLS (マルチノード)"| Agent
    PanelAPI -->|"プラン・枠・予約照会"| PxAPI

    Agent -->|"Docker Engine API"| GS1
    Agent -->|"Docker Engine API"| GS2
    Agent -->|"proxlane.yml 生成・プロセス管理"| PxCLI
    PxCLI <-->|"Outbound Tunnel"| PxRelay
    PxCLI -->|"内部ブリッジIP宛転送"| GS1
    PxCLI -->|"内部ブリッジIP宛転送"| GS2
    Player <-->|"公開アドレス接続 (TCP/UDP)"| PxRelay
```

---

## バイナリ・サブコマンド構成

ProxPanel は単一の `proxpanel` バイナリで運用形態に応じたサブコマンドを提供します。

| コマンド | 用途 | 説明 |
| :--- | :--- | :--- |
| `proxpanel all-in-one` | シングルノード運用（推奨初期構成） | Panel（Web UI + API + SQLite）とローカル Node Agent を 1 プロセスで統合起動します。ノード登録作業は自動で完了します。 |
| `proxpanel panel` | マルチノード時の管理パネル単体起動 | Control Plane（Web UI + API + DB + スケジューラ）のみを起動し、複数台の `agent` を統括します。 |
| `proxpanel agent` | マルチノード時のゲームホスト側起動 | リモートマシン上で Docker コンテナ・ファイル・バックアップ・Proxlane トンネルを制御し、mTLS で `panel` と通信します。 |
| `proxpanel db` | DB マイグレーション・データ移行 | スキーマ適用（`migrate`）、バックアップ検証、将来の `SQLite → PostgreSQL` データ移行（`migrate-engine`）を実行します。 |

---

## 技術スタック（概要）

選定理由と比較の詳細は [docs/tech-stack.md](docs/tech-stack.md) を参照してください。

| レイヤー | 採用技術 | 選定のポイント |
| :--- | :--- | :--- |
| **Frontend** | React 19 + TypeScript + Vite + Tailwind CSS v4 | 軽量 SPA としてビルド成果物を Go バイナリに単一 `embed` 可能。xterm.js による高速コンソール描画と好相性 |
| **Backend / Agent** | Go (1.24+) | 単一バイナリ配布、低メモリ消費、Docker SDK・並行プロセス管理・WebSocket ストリーミングにおける高い保守性 |
| **Database** | SQLite (`modernc.org/sqlite`, Pure Go, WAL) | CGO 不要でクロスコンパイル容易、DB コンテナ不要で即稼働。Repository 層分離により将来の PostgreSQL 追加とデータ移行に対応 |
| **Container Runtime** | Docker Engine (Linux 優先) | ゲームサーバーごとのプロセス・ファイル・ネットワーク・CPU/RAM 隔離と公式イメージ資産の活用 |
| **Tunneling** | Proxlane CLI + Proxlane Control API | コンテナ/ホストへ標準同梱し、サーバー単位の `proxlane.yml` 自動生成と構造化監視でシームレスに外部公開 |

---

## リポジトリ構造（予定）

詳細なパッケージ責務と依存ルールは [docs/directory-structure.md](docs/directory-structure.md) を参照してください。

```text
proxpanel/
├── cmd/
│   └── proxpanel/            # 単一バイナリのエントリポイント (all-in-one / panel / agent / db)
├── internal/
│   ├── domain/               # ドメインモデル・エンティティ・エラー型 (外部依存ゼロ)
│   ├── repository/           # Repository インターフェース定義 + SQLite実装 (将来 postgres/ 追加)
│   ├── service/              # ビジネスロジック (Server, Proxlane, User, Provisioning, Backup 等)
│   ├── api/                  # HTTP ルーター・ハンドラ (Client API / External API / Agent RPC / WS)
│   ├── agent/                # Node Agent 実装 (Docker runtime, Proxlane supervisor, File/SFTP, Metrics)
│   ├── proxlane/             # Proxlane Control API クライアント & proxlane.yml ジェネレーター
│   ├── template/             # ゲームテンプレート (Egg) パーサー・バリデーター・レンダラー
│   └── datamigrator/         # SQLite → PostgreSQL ストレージ移行エンジン（将来拡張用基盤）
├── migrations/
│   └── sqlite/               # SQLite 用マイグレーション SQL (embed 対象)
├── templates/
│   └── official/             # 公式同梱ゲームテンプレート (Minecraft Java: Vanilla/Paper/Fabric/Forge/NeoForge)
├── web/                      # React + TypeScript + Vite + Tailwind CSS フロントエンド
├── deploy/                   # Dockerfile (Proxlane CLI 同梱) / docker-compose.yml / install.sh
└── docs/                     # 設計ドキュメント一式
```

---

## 設計ドキュメント一覧

実装に先立ち、すべての要件・アーキテクチャ・仕様を `docs/` 配下に定義しています。

1. [要件定義 (`docs/requirements.md`)](docs/requirements.md) — コンセプト、ユースケース、機能要件・非機能要件、MVP スコープ
2. [システム構成 (`docs/architecture.md`)](docs/architecture.md) — `all-in-one` / マルチノード構成、通信経路、障害分離設計
3. [技術選定 (`docs/tech-stack.md`)](docs/tech-stack.md) — 各レイヤーの候補比較、推奨スタック、採用ライブラリと選定理由
4. [ディレクトリ構成 (`docs/directory-structure.md`)](docs/directory-structure.md) — モノレポ構造、レイヤー間の依存方向、拡張ポイント
5. [データベース設計 (`docs/database.md`)](docs/database.md) — ER 図、全テーブル定義、SQLite WAL 設定、Repository 抽象化と PostgreSQL 移行設計
6. [API 設計 (`docs/api.md`)](docs/api.md) — Client API・WebSocket・Internal Agent RPC のエンドポイントと認証設計
7. [外部プロビジョニング API (`docs/external-api.md`)](docs/external-api.md) — 契約サイト・課金システム連携用の API キー・冪等制御・Suspend・Webhook 仕様
8. [Node Agent 設計 (`docs/node-agent.md`)](docs/node-agent.md) — Docker コンテナ制御、メトリクス監視、ファイル/SFTP、自律稼働設計
9. [Proxlane 連携設計 (`docs/proxlane-integration.md`)](docs/proxlane-integration.md) — トークン管理、枠共有、`proxlane.yml` 自動生成、Proxlane 側拡張 API 提案
10. [ゲームテンプレート仕様 (`docs/game-templates.md`)](docs/game-templates.md) — YAML テンプレート仕様、Minecraft Java 5 種の構成、将来の多ゲーム対応
11. [セキュリティ設計 (`docs/security.md`)](docs/security.md) — コンテナ隔離、内部ネットワーク保護、mTLS、認証認可、監査ログ
12. [UI/UX 設計 (`docs/ui-ux.md`)](docs/ui-ux.md) — 画面一覧、画面遷移、Proxlane 状態表示、シンプル設計原則
13. [インストール・運用設計 (`docs/deployment.md`)](docs/deployment.md) — Docker Compose 導入、初期セットアップ、更新、バックアップ、DB 移行手順
14. [開発ロードマップ (`docs/roadmap.md`)](docs/roadmap.md) — MVP から段階的な開発計画、テスト戦略、CI/CD パイプライン

---

## ライセンス

本プロジェクトは [MIT License](LICENSE) のもとで公開されています。Fork・改造・商用利用・再配布を歓迎します。
