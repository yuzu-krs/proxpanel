# 技術選定書 (`tech-stack.md`)

## 1. 選定方針と評価軸

本プロジェクトは以下の前提条件を満たすため、**「過剰なマイクロサービス化や外部ミドルウェア依存（Redis / RabbitMQ 等）を避け、個人開発でも長期維持でき、かつ OSS コミュニティがコントリビュートしやすい構成」** を基準に選定する。

### 評価観点（9項目）
1. **パフォーマンス**: WebSocket コンソール配信・ファイル転送・API 応答の低遅延性
2. **メモリ消費量**: 自宅サーバー（4GB〜8GB RAM 等）でゲーム本体を圧迫しない省メモリ性
3. **保守性**: 型安全性、破壊的変更の少なさ、レイヤー境界の明確さ
4. **開発効率**: AI 支援・エコシステム・ボイラープレートの少なさ
5. **インストールの容易さ**: 依存ランタイムの少なさ、Docker Compose / 単一バイナリ配布の容易さ
6. **OSS コミュニティ参加のしやすさ**: 言語・フレームワークの普及度と学習コスト
7. **クロスプラットフォーム対応**: Linux 本番稼働を軸にしつつ Windows / macOS でも開発可能なこと
8. **将来的な拡張性**: マルチノード・PostgreSQL 移行・対応ゲーム追加への耐性
9. **個人開発での維持コスト**: ビルド時間、依存パッケージ更新頻度、運用トラブルの少なさ

---

## 2. レイヤー別候補比較

### 2.1 Frontend 比較

| 観点 | React + Vite + TypeScript (採用) | Next.js (App Router) | Vue 3 / Nuxt |
| :--- | :--- | :--- | :--- |
| **パフォーマンス** | ◎ SPA として軽快、WS 常時接続と相性抜群 | ○ 管理画面用途では SSR の恩恵が薄い | ◎ 軽量で高速 |
| **メモリ消費量** | ◎ 静的ビルド後は Go に `embed` され Node プロセス不要 | △ SSR 運用時は Node サーバーが常駐しメモリ消費増 | ◎ SPA モードなら静的配信可能 |
| **保守性 / 開発効率** | ◎ 型エコシステム・UI ライブラリ（Tailwind / Radix 等）が最充実 | △ バージョン間の仕様変化が大きく個人保守負荷が高め | ○ シンプルだが周辺ターミナル系資産は React が優勢 |
| **インストールの容易さ** | ◎ ビルド済みアセットを Go 1 バイナリに完全内包可能 | △ Static Export 制約に縛られるか別コンテナが必要 | ◎ SPA ビルドなら内包可能 |
| **OSS 参加しやすさ** | ◎ 最も競技人口が多くコントリビューターを集めやすい | ◎ 人気は高いが RSC 周りの設計議論が複雑化しやすい | ○ アジア圏で人気が高い |

**選定結果**: **React 19 + TypeScript + Vite + Tailwind CSS v4**
- **選定理由**: 管理パネルは SEO が不要なプライベートネットワーク向けアプリケーションであり、SSR ランタイムは不要である。Vite でビルドした静的ファイルを Go の `embed.FS` でバイナリに埋め込むことで、**「Node.js ランタイムなしで動く単一バイナリ配布」** を実現できる。

---

### 2.2 Backend 比較

| 観点 | Go (採用) | Java (Spring Boot) | ASP.NET Core (C#) | TypeScript (NestJS) |
| :--- | :--- | :--- | :--- | :--- |
| **パフォーマンス** | ◎ ネイティブコンパイル・goroutine で大量 WS に強い | ◎ JIT 最適化後は高速 | ◎ 非常に高速 | ○ I/O は速いが CPU 処理・ストリーム負荷で劣る |
| **メモリ消費量** | ◎ アイドル 20〜40MB 程度と極めて軽量 | × JVM だけで数百 MB 消費し自宅鯖では重い | ○ 軽量化されたがランタイム同梱サイズが大きめ | △ Node プロセスで 100〜200MB 程度消費 |
| **保守性** | ◎ 後方互換性が極めて高く数年後も壊れにくい | ◎ 堅牢だが記述量が多い | ◎ 言語機能は優秀 | △ npm 依存ツリーの劣化・破壊的変更が早い |
| **インストールの容易さ** | ◎ 静的リンク単一バイナリ、ランタイム不要 | △ JRE 同梱が必要 | ○ 単一実行ファイル化可能だがサイズ大 | △ Node.js + `node_modules` が必要 |
| **Docker / インフラ親和性** | ◎ Docker 公式 SDK が Go 製（Moby）、Pterodactyl Wings も Go | ○ サードパーティ SDK 経由 | ○ Docker.DotNet 利用 | ○ dockerode 利用 |
| **個人開発の維持コスト** | ◎ 最小（コンパイル高速・依存が少ない） | △ 重厚 | ○ 良好 | △ エコシステム更新追従コストが高い |

**選定結果**: **Go (1.24+)**
- **選定理由**: Pterodactyl Wings 等でも実証されている通り、Docker コンテナ操作・WebSocket 多重化・SFTP サーバー内蔵・サブプロセス（`proxlane` CLI）監視のすべてを標準ライブラリ＋薄く安定した公式 SDK で書ける。メモリ消費が極小で、ゲームサーバーにホストメモリを最大限譲れる点が決定打となる。

---

### 2.3 Node Agent 比較

| 観点 | Go (採用) | Rust |
| :--- | :--- | :--- |
| **パフォーマンス / メモリ** | ◎ 十分に高速・十数 MB〜数十 MB で稼働 | ◎ 最速・数 MB〜十数 MB と最小 |
| **開発効率・コード共有** | ◎ **Backend (Panel) と完全同一言語・単一バイナリ化が可能** | △ Panel (Go) と型定義・テンプレートパーサー・暗号処理を二重実装する必要がある |
| **Docker / SFTP 資産** | ◎ Docker Moby 公式クライアント、`pkg/sftp` が成熟 | ○ `bollard` 等はあるが SFTP 仮想 FS 構築の工数が大きい |
| **OSS 参加・維持コスト** | ◎ 学習曲線が緩やかで個人でも高速に機能追加できる | △ 非同期ライフタイム周りの複雑性により開発速度が落ちやすい |

**選定結果**: **Go（Panel と統合した単一バイナリ構成）**
- **選定理由**: Agent はパケットそのものをユーザースペースで中継するわけではなく（中継は Proxlane CLI とカーネルのブリッジが担当）、Docker 制御とプロセス監視が主責務であるため Go で性能上のボトルネックは一切生じない。それ以上に **「Panel と Agent でドメイン型・テンプレートエンジン・Proxlane 設定生成ロジックを 100% 共有し、`proxpanel` 単一バイナリとして配布できるメリット」** が圧倒的に大きい。

---

### 2.4 Database 比較

| 観点 | SQLite (初期採用) + 将来 PostgreSQL 対応 | PostgreSQL 単体固定 | MySQL / MariaDB |
| :--- | :--- | :--- | :--- |
| **インストールの容易さ** | ◎ **Pure Go 実装により DB コンテナすら不要**、1 ファイルで完結 | △ 別コンテナの起動・ヘルスチェック・永続ボリューム管理が必須 | △ 別コンテナ必須 |
| **メモリ消費量** | ◎ 数 MB〜十数 MB（プロセス内動作） | △ DB サーバーだけで 100MB〜数百 MB 消費 | △ DB サーバーだけで数百 MB 消費 |
| **パフォーマンス** | ◎ WAL + 適切な接続プール分離でシングル〜中規模パネルには十分高速 | ◎ 高並行書き込み・大規模マルチノードに最強 | ○ 高速だが JSON・型表現で Postgres に劣る |
| **将来拡張性** | ◎ Repository 層分離＋データ移行機能で大規模化時に PostgreSQL へ昇格可能 | ◎ 最初から大規模対応 | ○ 標準的 |
| **個人開発の維持コスト** | ◎ 初期は SQLite のみに集中でき、SQL 二重保守コストが発生しない | ○ 単一 DB だがローカル開発でも常時 DB 起動が必要 | △ 今から新規採用する優位性が薄い |

**選定結果**: **初期リリースは SQLite（Pure Go 実装・WAL モード）のみ実装 ＋ Repository 層分離による将来の PostgreSQL 対応 & データ移行設計**
- **選定理由**:
  1. `modernc.org/sqlite`（Pure Go）を採用することで `CGO_ENABLED=0` のまま Linux (`amd64` / `arm64`) や Windows 向けに単一バイナリをクロスコンパイルできる。
  2. `WAL (Write-Ahead Logging)` モードと「Writer 1 コネクション / Reader 複数コネクション」のプール分離を行うことで、SQLite 特有の `SQLITE_BUSY` ロック競合を解消し高い並行読み取り性能を確保できる。
  3. 初期から SQLite と PostgreSQL の 2 つの SQL を同時に書いて保守コストを倍増させるのではなく、**Phase 1 では SQLite 実装に集中しつつ、Repository インターフェースと移植性の高いスキーマ規約（UUIDv7 / 標準型 / JSON カラム抽象化）を徹底** し、将来 `proxpanel db migrate-engine` で既存データを無損失で PostgreSQL へ移行できる構造にする。

---

## 3. 採用技術スタック一覧（確定構成）

### 3.1 Backend & Node Agent (`Go 1.24+`)

| 分類 | 採用ライブラリ / 技術 | 用途・選定理由 |
| :--- | :--- | :--- |
| **CLI / サブコマンド** | `github.com/spf13/cobra` | `all-in-one` / `panel` / `agent` / `db` サブコマンドの構造化 |
| **HTTP Router** | 標準 `net/http` + `github.com/go-chi/chi/v5` | 軽量・標準 `http.Handler` 完全互換、ミドルウェア構成が明快 |
| **WebSocket** | `github.com/coder/websocket` (旧 `nhooyr.io/websocket`) | Context 対応・バックプレッシャー制御に優れたモダン WS 実装 |
| **SQLite Driver** | `modernc.org/sqlite` | CGO 不要の Pure Go SQLite ドライバ（クロスコンパイル完全対応） |
| **DB Migration** | `embed.FS` + 軽量マイグレータ（バージョン管理テーブル） | 外部 CLI 不要でバイナリ起動時および `proxpanel db migrate` で確実適用 |
| **Docker 制御** | `github.com/docker/docker/client` (Moby SDK) | コンテナ作成・cgroups 制限・ログアタッチ・Stats 取得の公式 SDK |
| **内蔵 SFTP** | `golang.org/x/crypto/ssh` + `github.com/pkg/sftp` | パス閉じ込め（chroot 相当の SafeFS）を施した安全な内蔵 SFTP サーバー |
| **暗号・認証** | `golang.org/x/crypto/argon2`, 標準 `crypto/aes` (GCM), `crypto/tls`, `github.com/pquerna/otp` | Argon2id パスワードハッシュ、トークン暗号化保管、ノード間 mTLS、TOTP 2FA |
| **ID 生成** | `github.com/google/uuid` (UUIDv7) | 時系列ソート可能で SQLite (`TEXT`) と PostgreSQL (`UUID`) 双方で高効率な主キー |
| **設定 / テンプレート** | `gopkg.in/yaml.v3` | ゲームテンプレート（Egg）および `proxlane.yml` の厳密なパース・生成 |
| **構造化ログ** | 標準 `log/slog` | 外部ロガー依存なしで JSON / Text 出力を切り替え可能 |

### 3.2 Frontend (`web/`)

| 分類 | 採用ライブラリ / 技術 | 用途・選定理由 |
| :--- | :--- | :--- |
| **Framework / Build** | React 19 + TypeScript 5 + Vite 6 | 高速ビルド、型安全、静的出力の `go:embed` 統合 |
| **Styling / UI** | Tailwind CSS v4 + Radix UI Primitives + Lucide Icons | アクセシビリティを担保しつつ、ダーク/ライト対応の洗練された UI を構築 |
| **Routing** | React Router v7 (SPA Mode) | クライアントサイドルーティング |
| **Server State** | TanStack Query v5 | API キャッシュ、楽観的更新、ポーリングと WebSocket 更新の統合 |
| **Terminal** | `@xterm/xterm` + `@xterm/addon-fit` | ゲームサーバーコンソールの ANSI カラー・高速スクロール描画 |
| **Code Editor** | CodeMirror 6 (`@uiw/react-codemirror`) | Monaco より圧倒的にバンドルサイズが小さく、YAML/JSON/Properties 編集に最適 |
| **i18n** | `i18next` + `react-i18next` | 日本語・英語の軽量リソース切り替え |

### 3.3 導入しないもの（アンチオーバーエンジニアリング宣言）

- **Redis / Memcached**: セッション管理・レート制限・Pub/Sub は Go プロセス内メモリ＋SQLite 永続化で完結させる。
- **外部メッセージキュー（Kafka / RabbitMQ / NATS）**: Panel ⇄ Agent 間は mTLS 上の双方向 WebSocket ストリーム＋冪等 REST RPC でシンプルに通信する。
- **重量級 ORM（GORM 等）**: 暗黙的なクエリ生成や SQLite/PostgreSQL 間での予期せぬ挙動差を避け、Repository 層に明示的な SQL を閉じ込める。
