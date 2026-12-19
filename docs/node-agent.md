# Node Agent 設計 (`node-agent.md`)

## 1. 概要と動作モード

Node Agent（`internal/agent`）は、ゲームサーバーコンテナの実行ホスト上で動作するデータプレーン・エンジンである。
単一バイナリアーキテクチャにより、以下の 2 つの形態で同一のコアロジックが動作する。

1. **`proxpanel all-in-one` 内蔵モード（シングルノード）**
   - Panel と同一プロセス内で起動し、`inprocess.NodeGateway` を介して関数呼び出しで連携する。
   - 初回起動時に自動的にローカルノード（`local-node`）として DB へ自己登録する。
2. **`proxpanel agent` 単体デーモンモード（マルチノード）**
   - 増設した物理サーバーや VPS 上で独立プロセスとして動作し、Panel の `/internal/agent/v1` と **mTLS（相互 TLS 認証）** で通信する。

---

## 2. ホスト上のディレクトリ構造

Node Agent はホスト上の単一ベースディレクトリ（デフォルト `/var/lib/proxpanel`）配下のみを操作する。

```text
/var/lib/proxpanel/
├── agent/
│   ├── config.yaml                 # Agent 設定 (Node ID, Panel URL 等)
│   ├── certs/                      # mTLS クライアント証明書・秘密鍵・CA 証明書 (0600)
│   └── runtime-state.json          # Panel 停止中も自律稼働・再同期するためのローカル台帳
├── servers/
│   └── <server_uuid>/
│       └── data/                   # ゲームコンテナの /data にバインドマウントされるワールドデータ
├── tunnels/
│   └── <server_uuid>/
│       └── proxlane.yml            # Agent が自動生成するサーバー専用トンネル構成 (0600)
└── backups/
    └── <server_uuid>/
        └── <backup_uuid>.tar.zst   # ローカル世代管理バックアップアーカイブ
```

> **重要（Docker-outside-of-Docker 配慮）**: `proxpanel all-in-one` 自体を Docker コンテナで動かす場合、ホスト側とコンテナ内で `/var/lib/proxpanel/servers` のパスを同一パスでマウントすることで、兄弟コンテナ（Game Container）へのバインドマウントパス解決ズレを防止する。

---

## 3. Docker コンテナ制御と隔離設計

### 3.1 専用隔離ネットワーク (`proxpanel_games`)
Agent 起動時に以下のカスタム Docker ブリッジネットワークを作成・検証する。

- ネットワーク名: `proxpanel_games`
- オプション: `com.docker.network.bridge.enable_icc = "false"`（**ゲームコンテナ間の横方向通信を遮断**）
- ホストポートバインドなし: `HostConfig.PortBindings` は原則空とする。コンテナの待受ポートへは同じホストネットワーク空間または専用接続経路上の `proxlane` プロセスからのみ、コンテナの内部ブリッジ IP（例: `172.30.0.11:25565`）宛に接続する。

### 3.2 コンテナセキュリティ・リソース制限パラメータ
すべてのゲームコンテナ作成時に以下の制限を強制適用する。

| 項目 | Docker API 設定 | 目的 |
| :--- | :--- | :--- |
| **実行ユーザー** | `User: "1000:1000"` (`proxpanel` 非特権 UID/GID) | コンテナ内 root 権限の排除 |
| **Linux Capabilities** | `CapDrop: ["ALL"]` | 不要なカーネル特権操作の全面禁止 |
| **特権昇格防止** | `SecurityOpt: ["no-new-privileges:true"]` | SUID バイナリ等による権限昇格防止 |
| **PID 制限** | `PidsLimit: 512` | フォークボムや暴走スレッドによるホスト枯渇防止 |
| **メモリ制限** | `Memory: limitMB * 1024 * 1024`, `MemorySwap: limitMB * 1024 * 1024` | 契約/設定メモリ超過の厳格な制限 |
| **CPU 制限** | `NanoCPUs: cpuPercent * 10_000_000` (`200%` = 2.0 コア相当) | 特定サーバーによるホスト CPU 独占防止 |
| **ログローテーション** | `json-file` (`max-size=20m`, `max-file=2`) | コンテナ標準出力肥大化によるホストディスク枯渇防止 |

### 3.3 ディスク容量クォータ監視
- Linux XFS（`pquota` 有効環境）では Docker `--storage-opt size=<disk_limit_mb>M` を利用。
- 一般的な `ext4` 環境でも動作するよう、Agent 内のバックグラウンドスキャナと SafeFS 書き込みフックが各サーバーの `data/` 使用量を追跡し、上限超過時は新規ファイルアップロード展開を拒否するとともに警告イベントを発火する。

---

## 4. サーバー状態遷移とクラッシュ自動復旧

```mermaid
stateDiagram-v2
    [*] --> installing : 新規作成 / 再インストール
    installing --> stopped : インストール完了
    installing --> install_failed : 非0終了 / タイムアウト

    stopped --> starting : Start 指示
    starting --> running : startup_done_regex 一致 または ヘルス確認成功
    running --> stopping : Stop 指示 (stop_command 送信)
    stopping --> stopped : 正常終了 (exit 0) または タイムアウト後 SIGKILL

    starting --> crashed : 起動途中での異常終了
    running --> crashed : 予期せぬコンテナ終了
    crashed --> starting : auto_restart_on_crash=true (最大3回まで指数バックオフ)
    crashed --> stopped : 手動 Reset / Stop
```

- **グレースフル停止**: テンプレート定義の `stop_command`（Minecraft なら `stop\n`）をコンテナ標準入力へ送信し、ワールド保存完了を最大 `stop_timeout_seconds`（既定 30 秒）待機する。超過した場合のみ `SIGTERM` → 5 秒後に `SIGKILL` を送る。
- **クラッシュループ防止**: 直近 5 分以内に 3 回連続でクラッシュした場合は自動再起動を打ち切り、`crashed` 状態で停止させて Discord / Webhook 通知を送る。

---

## 5. ファイルエンジン (`SafeFS`) と内蔵 SFTP サーバー

### 5.1 パストラバーサル・Symlink 脱出の完全防止
Go 1.24 の `os.Root`（ディレクトリ境界閉じ込め API）を基盤とした `SafeFS` ラッパーを実装し、Web ファイルマネージャーと SFTP の両方で共通利用する。

- `/var/lib/proxpanel/servers/<server_uuid>/data` より上位への `../` 参照や、コンテナ内プロセスが作成した悪意あるシンボリックリンク（例: `/etc/shadow` やホストルートへのリンク）の解決・読み書きをカーネル／ランタイムレベルで拒否する。
- アーカイブ展開（`unzip` / `tar`）時は以下を強制する:
  1. エントリパスの正規化検査（Zip Slip 防止）
  2. シンボリックリンク・ハードリンク・デバイスノードエントリのスキップまたは拒否
  3. 展開後の合計バイト数監視（Zip Bomb 防止、サーバーの残りディスク上限で強制中断）

### 5.2 内蔵 SFTP サーバー
- ポート: デフォルト `2022`（LAN 内待受、必要に応じて設定変更可）
- ユーザー名形式: `<username>.<server_short_id>`
- 認証: Panel の `/internal/agent/v1/sftp/authorize`（`all-in-one` 時は内部サービス直結）でパスワードおよび `files.read` / `files.write` 権限をリアルタイム照合。`files.write` がないサブユーザーは読み取り専用マウントとなる。

---

## 6. Panel 停止時の自律稼働と Reconcile（再同期）

1. **Panel 停止・再起動中**:
   - Agent は `runtime-state.json` に保持された期待状態に基づき、稼働中のゲームコンテナ・自動復旧監視・`proxlane` トンネルプロセスを止めずに維持する。
2. **Agent 自身の再起動時（Reconcile ループ）**:
   - Docker Engine 上の `proxpanel.server_id` ラベル付き既存コンテナを列挙し、すでに `running` のコンテナには停止させずにログストリームとメトリクス監視を再アタッチする。
   - トンネルが有効な稼働中サーバーに対し、対象 `proxlane` プロセスが生存していなければ即座に再起動して外部公開を復帰させる。
