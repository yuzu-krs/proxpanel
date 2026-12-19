# 開発ロードマップ & テスト・CI/CD 戦略 (`roadmap.md`)

## 1. 開発方針

- **スモールスタート & 段階的リリース**: 最初から全ゲーム・全機能を詰め込まず、まずは **「シングルノード × Minecraft Java × Proxlane 自動公開 × 外部プロビジョニング API」** が実用品質で心地よく動く Phase 1 (MVP) を確実に完成させる。
- **将来の手戻りを防ぐ骨格先行**: Phase 1 のコードを書く段階から、`Repository` インターフェース（PostgreSQL 拡張余地）と `NodeGateway` インターフェース（マルチノード拡張余地）の境界だけは最初から守る。
- **モック駆動による並行開発**: Proxlane 本体側の拡張 API（P0/P1）や Linux 実機の Docker Engine が手元にない環境（Windows ローカル開発等）でも全フローを開発・自動テストできるよう、リアルなモックアダプタを整備する。

---

## 2. フェーズ別ロードマップ

```mermaid
flowchart LR
    P1["Phase 1: MVP<br/>シングルノード完結<br/>Minecraft Java 5種<br/>Proxlane連携 & 外部API"] --> P2["Phase 2: 運用強化<br/>SFTP / 定期タスク<br/>世代バックアップ & S3<br/>2FA & Discord通知"]
    P2 --> P3["Phase 3: スケール拡張<br/>mTLS マルチノード<br/>PostgreSQL対応 &<br/>データ移行ツール"]
    P3 --> P4["Phase 4: エコシステム<br/>Bedrock / Palworld /<br/>SteamCMD 多ゲーム対応<br/>コミュニティEgg共有"]
```

### Phase 1: MVP（初期リリース目標）
個人から小規模レンタル事業者まで、Minecraft Java サーバーの本番運用を開始できる最小完成形。

- **M1. コア基盤・DB 層**
  - Cobra サブコマンド骨格（`all-in-one` / `panel` / `agent` / `db`）
  - Pure Go SQLite（WAL・Read/Write プール分離）＋マイグレータ＋各 Repository 実装
  - AES-256-GCM 暗号器、Argon2id 認証、初期セットアップ処理
- **M2. ゲームテンプレート & Node Agent コア**
  - YAML テンプレートパーサー・バリデーター＋Minecraft Java 公式 5 種（Vanilla / Paper / Fabric / Forge / NeoForge）
  - Docker 隔離ブリッジ実行エンジン（cgroups CPU/RAM 制限、非特権コンテナ、インストールコンテナ、クラッシュ自動復旧）
  - `SafeFS`（`os.Root` ベース）ファイル操作・アーカイブ圧縮展開・手動ローカルバックアップ
  - Proxlane CLI スーパーバイザー（`proxlane.yml` 自動生成、プロセス監視、モック API / CLI 同梱）
- **M3. API 層（Client API / WebSocket / 外部プロビジョニング API）**
  - Client REST API 一式、サーバー別 RBAC・サブユーザー管理、監査ログ
  - WebSocket 多重ストリーム（リアルタイムコンソール・リソース監視・トンネル状態通知）
  - External Provisioning API（`/api/external/v1`、スコープ付き API キー、`Idempotency-Key`、Suspend/Unsuspend、Outbound Webhook）
- **M4. Web フロントエンド & パッケージング**
  - React + TypeScript + Vite + Tailwind CSS v4 による全主要画面（日英切替・ダーク/ライト対応）
  - `go:embed` 単一バイナリ統合、Proxlane CLI 同梱 `Dockerfile` & `docker-compose.yml`

### Phase 2: 運用自動化・セキュリティ強化
- 内蔵 SFTP サーバー（`pkg/sftp` + `SafeFS` 統合）
- Cron スケジュールタスクエンジン（定期コマンド・定期再起動・定期バックアップ）
- バックアップ世代ローテーション & S3 互換ストレージ（Cloudflare R2 / MinIO / AWS S3）対応
- TOTP 二要素認証（2FA）＋リカバリーコード、個人用アクセストークン（PAT）
- Discord Webhook アラート通知（クラッシュ・バックアップ完了・Proxlane 帯域 80% 警告）

### Phase 3: マルチノード & PostgreSQL スケール対応
- 内蔵 CA によるワンタイム Enrollment & mTLS リモート `NodeGateway` 実装（`proxpanel panel` + 複数 `proxpanel agent`）
- `internal/repository/postgres` 実装の追加
- `proxpanel db migrate-engine`（SQLite → PostgreSQL 無損失データ移行・チェックサム検証ツール）
- Proxlane 側の本番拡張 API（P0/P1）との実結合・固定エンドポイント即時予約連携

### Phase 4: 多ゲーム展開 & OSS コミュニティ拡張
- Minecraft Bedrock Edition（UDP `19132`）公式テンプレート
- SteamCMD 共通インストーラー基盤と Palworld / Valheim / ARK / Rust / Terraria / Project Zomboid 公式テンプレート
- リポジトリ URL からのコミュニティテンプレート取り込み・更新チェック機能
- ノード間のサーバーデータ移転（マイグレーション）機能

---

## 3. テスト戦略

個人開発でもリグレッション（デグレード）を出さずに安心して機能追加できるよう、テストピラミッドを明確化する。

| レイヤー | 対象 | 手法・ツール |
| :--- | :--- | :--- |
| **Unit Tests** | `domain`, `template`, `security`, `SafeFS` | 標準 `go test -race`。特にパストラバーサル・Symlink 脱出・コマンド引数展開・変数正規表現の境界値テストを網羅する。 |
| **Repository Contract Tests** | `repository/sqlite` (将来 `postgres` も共通実行) | `repository.Store` インターフェースに対する共通テストスイートを作成。将来 PostgreSQL 実装を追加した際、同じテストスイートをそのまま流して 100% 互換性を保証する。 |
| **Service & API Integration Tests** | トンネル枠排他制御・外部 API 冪等性・RBAC | インメモリ/一時 SQLite + Mock NodeGateway + Mock Proxlane Server を用い、並行リクエスト下でのトンネル枠上限超過防止や `Idempotency-Key` 動作を自動検証する。 |
| **Frontend & E2E Tests** | `web/` + API 結合 | TypeScript 型検査（`tsc --noEmit`）、Vitest コンポーネント検証、および主要導線（初期セットアップ → トークン設定 → サーバー作成 → コンソール確認 → Suspend）の自動 E2E テスト。 |

---

## 4. CI / CD パイプライン設計（GitHub Actions）

1. **Pull Request / Push CI (`ci.yml`)**
   - **Backend Job**: `gofmt` チェック、`golangci-lint`、`go test -race ./...`
   - **Frontend Job**: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run build`
   - **Embed Build Check**: フロントエンド成果物を埋め込んだ `proxpanel` 単一バイナリが Linux / Windows 向けに `CGO_ENABLED=0` で正常クロスコンパイルできることを毎回検証。
2. **Release Pipeline (`release.yml` — `v*` タグ Push 時)**
   - **GoReleaser**: `linux/amd64`, `linux/arm64`, `windows/amd64`, `darwin/arm64` 向け単一バイナリと SHA-256 チェックサムを GitHub Releases に自動公開。
   - **Docker Buildx**: Proxlane CLI を同梱したマルチアーキテクチャイメージ（`linux/amd64`, `linux/arm64`）をビルドし、`ghcr.io/yuzu-krs/proxpanel` へ自動 Push。
