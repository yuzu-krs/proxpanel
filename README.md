<p align="left">
  <img src="docs/assets/logo.png" width="72" height="72" alt="Proxpanel Logo" />
</p>

# Proxpanel

[Proxlane](https://proxlane.com) とネイティブ連携し、**ルーターのポート開放不要でゲームサーバーを構築・外部公開できる** セルフホスト型のゲームサーバー管理パネルです。

管理画面自体は安全なローカルネットワーク（LAN / Tailscale 等）内に閉じたまま、運営者 1 人の Proxlane アカウント枠を複数のゲームサーバーへ割り当てて公開できます。

---

## 主な機能

- **Proxlane ネイティブ連携**: トグル 1 つで TCP / UDP 公開（動的ポート / 予約固定エンドポイント切替・枠上限の自動管理）
- **Minecraft Java 公式テンプレート同梱**: Paper / Vanilla / Fabric / Forge / NeoForge（カスタム YAML テンプレート追加にも対応）
- **サーバー管理一式**: リアルタイムコンソール、リソース監視、Web ファイルマネージャー（編集・圧縮展開・アップロード）、世代管理バックアップ
- **運用・セキュリティ**: Cron 定期スケジュール（自動バックアップ・定期再起動）、TOTP 二要素認証（2FA）、Discord Webhook 通知、サブユーザー権限管理
- **外部プロビジョニング API**: 自身の契約サイト・決済システムからサーバー自動作成・Suspend・削除を行える `/api/external/v1` と専用公開トンネルを搭載

---

## 事前準備

1. [Proxlane](https://proxlane.com) のアカウントを作成します。
2. [認証情報 → Automation Token](https://proxlane.com/app/tokens#automation) から **`PROXLANE_AGENT_TOKEN`** を 1 つ発行して控えておきます。

---

## セットアップ方法 A：Docker Compose で導入（Linux 推奨）

Docker が動作する Linux サーバー（Ubuntu / Debian 等）であれば、Proxlane CLI やデータベース設定を含めて以下のコマンドだけで起動できます。

```bash
git clone https://github.com/yuzu-krs/proxpanel.git
cd proxpanel
docker compose up -d --build
```

起動後、同じネットワーク内のブラウザから `http://<サーバーのIPアドレス>:8080` にアクセスしてください。

---

## セットアップ方法 B：単一バイナリで起動（Windows / Linux）

Docker を使わず、ホスト上の Java 環境で直接 Minecraft サーバーを動かすことも可能です。

### 1. 必要なツールの準備

- **Java 21 以上**（Temurin / OpenJDK 等）または **Docker Engine**
- **Proxlane CLI**（未インストールの場合のみ実行）
  - **Linux**:
    ```bash
    curl -fsSL https://proxlane.com/install.sh | sh
    ```
  - **Windows (PowerShell)**:
    ```powershell
    irm https://proxlane.com/install.ps1 | iex
    ```
- ソースからビルドする場合は **Go 1.26+** と **Node.js 22+**

### 2. ビルドと起動

**Linux / macOS:**

```bash
git clone https://github.com/yuzu-krs/proxpanel.git
cd proxpanel

npm --prefix web ci && npm --prefix web run build
CGO_ENABLED=0 go build -o bin/proxpanel ./cmd/proxpanel

./bin/proxpanel all-in-one --listen 127.0.0.1:8080 --data-dir ./data
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/yuzu-krs/proxpanel.git
cd proxpanel

npm --prefix web ci
npm --prefix web run build
$env:CGO_ENABLED="0"; go build -o bin/proxpanel.exe ./cmd/proxpanel

.\bin\proxpanel.exe all-in-one --listen 127.0.0.1:8080 --data-dir .\data
```

ブラウザで `http://127.0.0.1:8080` を開きます。

---

## 初期設定〜サーバー公開までの手順

1. **初期管理者アカウントの作成**
   - 初回アクセス時にセットアップ画面が表示されます。管理者ユーザー名・メールアドレス・パスワードと、事前準備で発行した `PROXLANE_AGENT_TOKEN` を入力して初期化します（トークンは後から「Proxlane 連携」画面でも設定・変更できます）。
2. **固定アドレスを使う場合（任意・Plus / Pro プラン）**
   - [Proxlane エンドポイント画面](https://proxlane.com/app/endpoints) で固定 TCP / UDP ポートを予約し、Proxpanel の「Proxlane 連携」画面で **「同期」** を押すとパネル側に取り込まれます。
3. **ゲームサーバーの作成**
   - ダッシュボード右上の **「新規サーバー作成」** を押し、テンプレート（例: `Minecraft Java - Paper`）、メモリ量、公開設定（動的ポートまたは予約固定エンドポイント）を選んで作成します。
4. **接続アドレスの共有**
   - サーバーが `RUNNING` になり、トンネル状態が `CONNECTED` になると公開アドレス（例: `proxlane.com:14465` や `my-mc.tcp.proxlane.com:12001`）が表示されます。コピーしてそのまま Minecraft クライアントから参加できます。

---

## 運用コマンド・設定

### パスワードを忘れた場合（ローカルリセット）

サーバー稼働中でも以下のコマンドでパスワードを再設定できます。

```bash
proxpanel admin reset-password --data-dir ./data --user admin --password "新しいパスワード"
```

### データベースのオンラインバックアップ

```bash
proxpanel db backup --data-dir ./data --output ./proxpanel-backup.sqlite
```

### バージョンアップ手順

- **Docker Compose の場合**:
  ```bash
  git pull
  docker compose up -d --build
  ```
- **単一バイナリの場合**: プロセスを停止し、最新コードをビルドして同じ `--data-dir` を指定して再起動します（DB マイグレーションは起動時に自動適用されます）。

### 主な起動オプション / 環境変数

| フラグ | 環境変数 | 既定値 | 説明 |
| :--- | :--- | :--- | :--- |
| `--listen` | `PROXPANEL_LISTEN` | `:8080` | 管理画面（Web UI / Client API）の待受アドレス |
| `--external-api-listen` | `PROXPANEL_EXTERNAL_LISTEN` | `127.0.0.1:8081` | 外部契約サイト連携 API（`/api/external/v1`）専用の隔離待受アドレス |
| `--data-dir` | `PROXPANEL_DATA_DIR` | `./data` | DB・サーバーデータ・バックアップの保存先ディレクトリ |
| `--runtime` | `PROXPANEL_RUNTIME` | `auto` | 実行ランタイム（`auto` / `docker` / `host`） |
| - | `PROXPANEL_APP_KEY` | 自動生成 (`data/app.key`) | トークン等を AES-256-GCM 暗号化するマスターキー（本番では任意の長い文字列の指定を推奨） |

---

## 外部システム連携・詳細ドキュメント

- 外部の契約サイト・課金システムから API 経由でサーバーを自動構築・一時停止（Suspend）する仕様は [docs/external-api.md](docs/external-api.md) を参照してください。
- システム構成・セキュリティ・ゲームテンプレート作成仕様などの詳細資料は [docs/](docs/) 配下にまとめています。

## ライセンス

[MIT License](LICENSE)
