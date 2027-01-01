# インストール・運用設計 (`deployment.md`)

## 1. 対応環境と前提条件

- **優先対応 OS**: Linux（Ubuntu 22.04 / 24.04 LTS, Debian 12+, Rocky / AlmaLinux 9+）
- **対応アーキテクチャ**: `linux/amd64` (x86_64) および `linux/arm64` (Raspberry Pi 5 / Oracle Cloud Ampere / Apple Silicon Linux VM 等)
- **必須ソフトウェア**: Docker Engine 24.0 以降 + Docker Compose v2
- **ネットワーク要件**:
  - ルーターのポート開放（Inbound ポート転送）は **一切不要**。
  - コンテナからインターネットへの Outbound HTTPS (`443`) および Proxlane Relay 接続のみ通信可能であること。
  - 管理パネル（既定 `:8080`）へは LAN 内または Tailscale / WireGuard 経由でブラウザアクセスすること。

---

## 2. Docker Compose による標準導入（シングルノード `all-in-one`）

### 2.1 コンテナイメージ構成（Proxlane CLI プリインストール）
公式イメージ `ghcr.io/yuzu-krs/proxpanel:latest` はビルド時に以下をすべて内包する。
- フロントエンドビルド済みアセットを `embed` した `proxpanel` 単一バイナリ
- 公式マイグレーション SQL および公式ゲームテンプレート一式
- 検証済みの `proxlane` CLI 実行バイナリ（`/usr/local/bin/proxlane`）

そのため、ユーザーは別途 Node.js や PostgreSQL や Proxlane CLI をホストへ手動インストールする必要がない。

### 2.2 `docker-compose.yml` 構成例

リポジトリ直下の Compose では、管理データとバックアップを既存の `proxpanel_data` ボリュームに保持し、ゲームのファイルをホストの `/var/lib/proxpanel/servers` で共有します。既存環境の初回起動では、ボリュームに残っているゲームファイルを共有先にコピーします。同名のファイルがある場合は現在のホスト側を優先し、ボリューム側のファイルも保持します。

```yaml
services:
  proxpanel:
    image: ghcr.io/yuzu-krs/proxpanel:latest
    container_name: proxpanel
    restart: unless-stopped
    command: ["all-in-one"]
    ports:
      # 安全のため LAN IP または VPN インターフェースへのバインドを推奨
      - "8080:8080"
      - "2022:2022"   # 内蔵 SFTP サーバー
    environment:
      - TZ=Asia/Tokyo
      - PROXPANEL_DATA_DIR=/var/lib/proxpanel
      # 初回起動時に未指定なら data ディレクトリ内に自動生成・永続化されるが、本番では明示指定推奨
      - PROXPANEL_APP_KEY=${PROXPANEL_APP_KEY:-}
    volumes:
      # ゲームコンテナへのバインドマウント整合性のためホストと同一パスでマウント
      - /var/lib/proxpanel:/var/lib/proxpanel
      - /var/run/docker.sock:/var/run/docker.sock
```

### 2.3 初期セットアップ手順（3 ステップ・約 2 分）
1. `docker compose up -d` を実行する（起動時に内蔵 SQLite DB 作成・WAL 設定・マイグレーション・公式テンプレート同期・ローカルノード登録が自動完了）。
2. ブラウザで `http://<サーバーのLAN_IP>:8080` を開くと自動で初期セットアップ画面（`/setup`）が表示される。
3. 初期管理者アカウントを作成する。外部公開を使う場合は、作成後に「パネル設定 → Proxlane 連携」で Proxlane ダッシュボードから発行した `Automation Token` を登録する。

---

## 3. マルチノードへの拡張手順

自宅サーバー 1 台から始めて、後から 2 台目のマシン（増設 PC や VPS）を追加する場合の手順。

1. **既存マシン**: そのまま稼働（`all-in-one` はリモート `agent` の受け入れもそのままサポート、またはゲーム実行を分離したい場合は `command: ["panel"]` に変更）。
2. **管理画面操作**: `ノード管理` → `ノードを追加` を押し、表示された 1 回限りの登録コマンドをコピーする。
3. **2 台目のマシン**: Docker と `proxpanel` コンテナ（`agent` モード）を用意し、コピーした登録コマンドを実行する。
   ```bash
   docker compose -f docker-compose.agent.yml run --rm agent \
     agent enroll --panel-url https://192.168.1.10:8443 --token pxp_enroll_...
   docker compose -f docker-compose.agent.yml up -d
   ```
4. 自動で mTLS 証明書が発行・保存され、管理画面のノード一覧で `Online` になる。

---

## 4. バージョンアップとマイグレーション

```bash
docker compose pull
docker compose up -d
```

1. 新バージョンの `proxpanel` 起動時に `migrations/` 内の未適用マイグレーションがトランザクション内で自動適用される。
2. マイグレーション適用前に自動で SQLite DB ファイルの世代スナップショット（`proxpanel.db.bak.<version>`）を作成するため、万一失敗しても即座に切り戻せる。
3. 更新中も稼働中のゲームコンテナは Docker Engine 上で動き続け、起動完了後の Reconcile ループで自動的に再アタッチされる。

---

## 5. バックアップ・リストア・移行運用

### 5.1 パネル設定・DB のバックアップと別マシンへの移行
すべての状態は `/var/lib/proxpanel` 配下に集約されている。

- **オンライン DB バックアップ**: `docker exec proxpanel proxpanel db backup --output /var/lib/proxpanel/panel-db-backup.sqlite`（SQLite Online Backup API を使用するため、稼働中でも破損のない一貫したスナップショットを取得可能）。
- **重要保護対象**: DB バックアップとあわせてマスター暗号鍵（`PROXPANEL_APP_KEY` または `/var/lib/proxpanel/app.key`）を必ず安全な別拠点へ保管する。

### 5.2 将来の SQLite → PostgreSQL 移行手順
管理サーバー数・ノード数が増加し PostgreSQL へ切り替える場合の手順:

1. PostgreSQL コンテナ（またはマネージド DB）を起動する。
2. パネルをメンテナンス停止した状態でデータ移行コマンドを実行する:
   ```bash
   proxpanel db migrate-engine \
     --from sqlite:///var/lib/proxpanel/proxpanel.db \
     --to   postgres://proxpanel:password@postgres:5432/proxpanel?sslmode=disable \
     --verify
   ```
3. 全テーブルの件数・チェックサム一致を確認後、環境変数 `PROXPANEL_DB_URL=postgres://...` を設定して `docker compose up -d` で再起動する。
