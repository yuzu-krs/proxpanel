# システム構成設計 (`architecture.md`)

## 1. アーキテクチャ設計原則

1. **単一バイナリ・マルチモード構成 (`all-in-one` / `panel` / `agent`)**
   - 配布・保守コストを最小化するため、1 つの Go バイナリ `proxpanel` に全コンポーネントを統合する。
   - 自宅サーバー 1 台では `proxpanel all-in-one` により Control Plane と Node Agent が同一プロセス内で協調動作し、ノード登録の手間をゼロにする。
   - マシンを増設する際は、コードベースや設計を変えることなく `proxpanel panel`（1 台）と `proxpanel agent`（N 台）へそのまま分割できる。
2. **ゲーム通信のダイレクトルーティング（Control Plane 非経由）**
   - ゲームの TCP/UDP パケットは **プレイヤー ⇄ Proxlane Relay ⇄ 各ノードの Proxlane CLI ⇄ Game Container** の経路で直接流れる。
   - 管理パネル（`panel`）はコントロールメッセージと監視ストリームのみを扱い、ゲームの通信遅延や帯域ボトルネックに一切関与しない。
3. **Proxlane 同梱・隔離ブリッジ構成**
   - Proxlane CLI はコンテナイメージ／ホストセットアップ時にプリインストールされる。
   - ゲームコンテナはホストのポート（`0.0.0.0`）をバインドせず、隔離された Docker ブリッジネットワーク（`proxpanel_games`）上で動作し、Node Agent が管理する `proxlane` プロセスからコンテナ内部 IP へピンポイントで転送する。
4. **疎結合なデータアクセス（Repository パターン）**
   - ビジネスロジック層は SQL 方言を一切知らず、Repository インターフェースのみに依存する。これにより Phase 1 の SQLite（WAL）から将来の PostgreSQL への拡張・データ移行を低コストで実現する。

---

## 2. デプロイメント構成パターン

### 2.1 シングルノード構成（`proxpanel all-in-one`：推奨初期構成）

1 台の物理サーバーまたは VPS 上で管理パネルとゲームサーバーを同居させる構成。
Panel のサービス層は `NodeGateway` インターフェース越しに Node Agent を呼び出すが、`all-in-one` モードではネットワーク通信（mTLS）の代わりに **インメモリ実装（In-Process Adapter）** が注入されるため、設定レスかつ最小オーバーヘッドで動作する。

```mermaid
flowchart LR
    subgraph Host["単一ホストマシン (自宅サーバー / VPS)"]
        subgraph AllInOne["proxpanel all-in-one プロセス"]
            UI["Embedded React SPA"]
            API["Panel HTTP / WS Server<br/>(Client API & External API)"]
            Svc["Domain Services"]
            Repo["SQLite Repository (WAL)"]
            InMem["In-Process NodeGateway"]
            AgentCore["Local Node Agent Engine"]
        end

        DBFile[("proxpanel.db<br/>(WAL)")]
        PxProc["proxlane start プロセス<br/>(サーバーごとに分離起動)"]
        DockerSock["Docker Engine API"]

        subgraph IsolatedBridge["Docker Bridge: proxpanel_games (icc=false)"]
            MC1["Container: mc-survival<br/>172.30.0.11:25565"]
            MC2["Container: mc-modded<br/>172.30.0.12:25565"]
        end
    end

    Browser["管理者/ユーザー (LAN)"] -->|"HTTP/WS :8080"| UI
    UI --> API
    ExtSite["外部契約サイト"] -->|"HTTPS /api/external/v1"| API
    API --> Svc
    Svc --> Repo --> DBFile
    Svc --> InMem --> AgentCore
    AgentCore --> DockerSock
    DockerSock -.-> MC1 & MC2
    AgentCore -->|"生成・監視"| PxProc
    PxProc --> MC1 & MC2
    PxProc <-->|"Outbound Tunnel"| Relay["Proxlane Relay (外部)"]
    Player["プレイヤー"] <-->|"公開アドレス"| Relay
```

### 2.2 マルチノード構成（`proxpanel panel` + 複数 `proxpanel agent`）

1 つの管理パネルから複数の物理サーバーや VPS を束ねる構成。
`In-Process NodeGateway` が **mTLS HTTP/WebSocket クライアント実装（Remote Adapter）** に置き換わるだけで、Panel 側のビジネスロジックはシングルノード時と 100% 同一のコードで動作する。

```mermaid
flowchart TB
    subgraph ControlHost["管理ノード (LAN / 管理VPS)"]
        Panel["proxpanel panel<br/>(Web UI + Client/External API + CA)"]
        DB[("SQLite WAL<br/>※大規模時は PostgreSQL へ移行可能")]
        Panel --> DB
    end

    subgraph Proxlane["Proxlane クラウド"]
        PxAPI["Proxlane Control API"]
        PxRelay["Proxlane Relay Server"]
    end

    subgraph GameNode1["ゲームノード #1 (自宅マシンA)"]
        A1["proxpanel agent"]
        P1["proxlane CLI"]
        C1["Game Containers"]
        A1 --> C1
        A1 --> P1 --> C1
    end

    subgraph GameNode2["ゲームノード #2 (増設VPS B)"]
        A2["proxpanel agent"]
        P2["proxlane CLI"]
        C2["Game Containers"]
        A2 --> C2
        A2 --> P2 --> C2
    end

    Panel <-->|"mTLS (ポート :8443)<br/>制御RPC & 状態ストリーム"| A1
    Panel <-->|"mTLS (ポート :8443)<br/>制御RPC & 状態ストリーム"| A2
    Panel -->|"契約・使用枠・予約同期"| PxAPI

    P1 <-->|"直接トンネル通信"| PxRelay
    P2 <-->|"直接トンネル通信"| PxRelay
    Players["プレイヤー群"] <-->|"ゲーム通信 (Panel非経由)"| PxRelay
```

---

## 3. コンポーネント責務一覧

| コンポーネント | 実装場所 | 主な責務 |
| :--- | :--- | :--- |
| **Web Frontend** | `web/` (`embed` 同梱) | サーバー操作 UI、xterm.js コンソール、ファイル管理、Proxlane 枠可視化、ユーザー・外部 API キー管理画面。 |
| **Backend API (`panel`)** | `internal/api/`, `internal/service/` | 認証・RBAC、サーバー台帳管理、トンネル枠の排他制御・割当調整、外部プロビジョニング API、監査ログ、スケジュール実行、内蔵 CA によるノード証明書発行。 |
| **Database** | `internal/repository/` | ユーザー、サーバー、テンプレート、Proxlane 設定・予約枠、API キー、監査ログ等の永続化。 |
| **Node Agent (`agent`)** | `internal/agent/` | Docker コンテナの作成・起動・停止・リソース制限、ログ・メトリクス収集、安全なホスト側ファイル操作・内蔵 SFTP、`proxlane` プロセスのライフサイクル監視、ローカルバックアップ作成。 |
| **Game Server Container** | Docker Engine 上 | 非 root 権限・隔離ネットワーク内でゲームプロセス（JVM 等）を実行し、永続ボリューム `/data` にワールドデータを保持。 |
| **Proxlane CLI** | OS / コンテナ同梱バイナリ | Node Agent が生成したサーバー専用 `proxlane.yml` を読み込み、`PROXLANE_AGENT_TOKEN` を用いて Proxlane Relay との TCP/UDP トンネルを確立・維持。 |
| **Proxlane API / Relay** | 外部サービス（Proxlane 側） | トークン認証、契約プラン・上限管理、公開アドレス/予約ポート終端、IP/国別保護、プレイヤー通信の中継。 |

---

## 4. 主要シーケンス設計

### 4.1 サーバー作成〜起動〜Proxlane トンネル公開フロー

UI 操作時も外部プロビジョニング API 呼び出し時も、同一の `ServerService` / `TunnelService` フローを通る。

```mermaid
sequenceDiagram
    autonumber
    actor Caller as 管理者UI / 外部契約サイト
    participant Panel as Panel Service
    participant DB as Repository (SQLite)
    participant Agent as Node Agent
    participant Docker as Docker Engine
    participant PxCLI as Proxlane CLI
    participant PxRelay as Proxlane Relay

    Caller->>Panel: サーバー作成 & トンネル公開要求
    Panel->>DB: トランザクション開始: トンネル空き枠・予約枠ロック確保
    DB-->>Panel: サーバーレコード (status=installing) & 割当枠確定
    Panel-->>Caller: 201 Created (server_id, status=installing)

    Panel->>Agent: InstallAndStartServer(serverSpec, templateSpec, tunnelSpec)
    Agent->>Docker: インストール用一時コンテナでサーバーJAR/初期構成を生成
    Docker-->>Agent: インストール完了 (exit 0)
    Agent->>Docker: 本番ゲームコンテナ起動 (network=proxpanel_games, 非特権)
    Docker-->>Agent: コンテナ稼働開始 (ContainerIP = 172.30.0.11)

    Agent->>Agent: /var/lib/proxpanel/tunnels/{id}/proxlane.yml を生成<br/>(target = 172.30.0.11:25565)
    Agent->>PxCLI: proxlane start --config proxlane.yml (PROXLANE_NO_AUTO_UPDATE=1)
    PxCLI->>PxRelay: トンネル接続確立 (TCP/UDP)
    PxRelay-->>PxCLI: 公開アドレス確定 (例: mc1.proxlane.com:12001)
    PxCLI-->>Agent: tunnel_ready イベント出力

    Agent-->>Panel: 状態通知 (server=running, tunnel=connected, public_addr)
    Panel->>DB: 状態・公開アドレス更新
    Panel-->>Caller: WebSocket push / Outbound Webhook (server.tunnel_ready)
```

### 4.2 リアルタイムコンソール & リソース監視フロー

```mermaid
sequenceDiagram
    autonumber
    actor User as ブラウザ (xterm.js)
    participant Panel as Panel WS Handler
    participant Agent as Node Agent
    participant Docker as Game Container

    User->>Panel: WS 接続 (/api/v1/servers/{id}/ws) + セッション/権限検証
    Panel->>Agent: ストリーム購読開始 (同一サーバーに複数閲覧者がいても1本に多重化)
    Agent->>Docker: ContainerAttach (stdout/stderr/stdin) & ContainerStats
    Agent-->>Panel: 直近リングバッファ (最大500行) 送信
    Panel-->>User: 初期ログ描画

    loop 稼働中ストリーム
        Docker-->>Agent: コンソール出力行 / 2秒間隔メトリクス (CPU, RAM, Disk, Net, Tunnel状態)
        Agent-->>Panel: イベントフレーム配信
        Panel-->>User: WebSocket JSON / Binary フレーム配信
    end

    User->>Panel: コマンド送信 {"type": "command", "command": "whitelist add Steve"}
    Panel->>Panel: RBAC 検証 (console.write 権限 & 監査ログ記録)
    Panel->>Agent: WriteStdin("whitelist add Steve\n")
    Agent->>Docker: コンテナ標準入力へ書き込み
```

---

## 5. 障害分離と縮退運転設計

| 障害シナリオ | 挙動と保護メカニズム |
| :--- | :--- |
| **Proxlane Control API が一時障害** | Panel は最後に同期したプラン・予約エンドポイント情報のキャッシュ（DB 保存値）を参照して動作継続。ローカルのサーバー操作・ファイル編集・バックアップは 100% 利用可能。 |
| **Proxlane Relay の瞬断** | 各サーバーの `proxlane` プロセス、または Node Agent の Supervisor が指数バックオフ（1s → 2s → 4s ... 最大 30s）で自動再接続。ゲームコンテナ自体は再起動せずワールド状態を維持する。 |
| **Panel 再起動 / バージョンアップ** | マルチノード時は `proxpanel agent` とゲームコンテナ・トンネルは完全無停止で稼働継続。`all-in-one` でもゲームコンテナは Docker デーモン上で稼働継続し、プロセス再起動後に Node Agent がローカル状態ストアから既存コンテナとトンネルを再同期（Reconcile）する。 |
| **Node Agent クラッシュ / ホスト再起動** | Agent 起動時の Reconcile ループが DB / ローカル状態の `auto_start=true` サーバーと有効トンネルを照合し、自動的にコンテナと Proxlane トンネルを復旧させる。 |
