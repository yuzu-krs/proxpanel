<p align="left">
  <img src="docs/assets/logo.png" width="72" height="72" alt="Proxpanel Logo" />
</p>

# Proxpanel

**ルーターのポート開放なし**で、誰でもかんたんに Minecraft サーバーを立てて友達に公開できる管理パネルです。  
[Proxlane](https://proxlane.com) とネイティブ連携しており、難しいコマンド操作や設定ファイル編集なしでブラウザから直感的に操作できます。

---

## 特徴

- **ポート開放・固定IP不要**: Proxlane トークンを貼り付けるだけで、友達がすぐ参加できる公開アドレスを自動発行
- **1画面でかんたん作成**: Minecraft Java（Paper / Purpur / Vanilla / Fabric / Forge / NeoForge / Mohist）、Minecraft Bedrock、Terraria、Factorio、Luanti、OpenTTD、Teeworlds、Vintage Story をテンプレートから作成
- **初心者でも迷わない管理画面**: ゲームモード・難易度・最大人数の変更、OP付与、ホワイトリスト追加、自動バックアップまでボタン操作で完結
- **1人の Proxlane 契約でシェア可能**: 運営者1人が Proxlane を契約していれば、保有しているトンネル枠で複数のサーバーを公開可能

---

## かんたんインストール

### Windows（自宅PCで手軽に立てる場合）

**PowerShell** を開いて、下の1行をコピー＆ペーストして Enter を押すだけです。  
（必要な Proxlane CLI・Java 21・Proxpanel 本体の導入とデスクトップアイコン作成まで全自動で行われます）

```powershell
irm https://raw.githubusercontent.com/yuzu-krs/proxpanel/main/install.ps1 | iex
```

- インストールが終わると、自動でブラウザが開いて初期設定画面が表示されます。
- 初期設定後は、インストールしたユーザーが **Windows にサインイン**すると Proxpanel が自動起動します。デスクトップの「Proxpanel」アイコンから管理画面を開けます。
- 管理者は **「起動設定」** で、Windows サインイン時の Proxpanel の起動と、Proxpanel 起動時に立ち上げるゲームサーバーを個別に変更できます。Windows の設定は標準インストール先（`%USERPROFILE%\proxpanel`）で利用できます。
- 新規ゲームサーバーの自動起動は既定でオンです。既存サーバーは以前の設定を引き継ぎます。オンにすると、手動で停止したサーバーや前回異常終了したサーバーも次回の Proxpanel 起動時に起動を試みます。利用停止中やインストール未完了のサーバーは対象外です。

---

### Linux（Ubuntu / Debian 等の自宅サーバー・VPS）

ターミナルで下の1行を実行すると、必要な環境の準備と常駐サービス登録（`systemd`）まで自動で行われます。

```bash
curl -fsSL https://raw.githubusercontent.com/yuzu-krs/proxpanel/main/install.sh | sudo sh
```

完了後に表示される URL（`http://<サーバーのIP>:8080`）を同じネットワーク内のブラウザで開いてください。

#### Docker Compose で動かしたい場合（Linux）

```bash
git clone https://github.com/yuzu-krs/proxpanel.git
cd proxpanel
docker compose up -d --build
```

---

## はじめての使い方（3ステップ）

### ステップ 1：初期設定（1分）
1. ブラウザの初期設定画面で、管理者アカウントを作成します。
2. 外部公開を使う場合は、作成後に **「パネル設定 → Proxlane 連携」** を開き、発行した **Automation Token** を登録します。[Proxlane のトークン発行画面](https://proxlane.com/app/tokens#automation)

### ステップ 2：サーバーを作成
1. 右上の **「新規サーバー作成」** ボタンを押します。
2. テンプレート（迷ったら **`Minecraft Java - Paper`** がおすすめ）とメモリ量・公開設定を選んで作成します。
3. ゲームサーバー本体のダウンロードと初回起動が行われます。

Minecraft Java は Windows のホスト実行と Linux の Docker に対応します。同梱テンプレートでは Minecraft とローダーのバージョンに合う Java をサーバーごとに自動選択します。Mohist、Purpur、Bedrock の作成時は Minecraft EULA への同意が必要です。Luanti と OpenTTD は Linux の Docker、Bedrock・Terraria・Factorio・Teeworlds・Vintage Story は **x86-64 Linux の Docker** で動作します。各ゲームの通信方式とポートは [同梱テンプレート一覧](docs/game-templates.md#同梱テンプレート) を参照してください。

「リソース・公開」でゲーム側のプロトコルとポートを確認し、公開ポートの割り当て方法を選びます。通常は「動的ポート」でそのまま公開できます。同じ公開ポートを使い続ける場合は「予約済みの固定ポート」を選びます。

管理画面の「ゲームテンプレート管理」で読み込める Egg は [Proxpanel の GameTemplate YAML](docs/game-templates.md) 形式です。Pterodactyl の Egg JSON は YAML へ移植してから登録します。

### ステップ 3：公開アドレスを共有して遊ぶ！
1. サーバーが `RUNNING`、トンネルが `CONNECTED` になると **公開アドレス**（例: `proxlane.com:18281`）が表示されます。
2. コピーボタンを押して、そのまま Minecraft の「マルチプレイ → サーバーを追加」に貼り付ければすぐに参加できます！

定期バックアップや再起動は、サーバー詳細の「スケジュール」で登録できます。「毎日」「曜日を選ぶ」「毎時ちょうど」から選び、時刻は日本時間または UTC で入力できます。Cron 式は「詳細設定」で入力できます。

---

## よくある質問・困ったとき

### ログインパスワードを忘れてしまった場合
パソコンのターミナル（PowerShell 等）で以下のコマンドを実行すると、データを消さずに新しいパスワードへ変更できます。

```powershell
# Windows（かんたんインストーラーで導入した場合）
& "$HOME\proxpanel\proxpanel.exe" admin reset-password --data-dir "$HOME\proxpanel\data" --user admin --password "新しいパスワード8文字以上"
```

```bash
# Linux（かんたんインストーラーで導入した場合）
sudo proxpanel admin reset-password --data-dir /var/lib/proxpanel --user admin --password "新しいパスワード8文字以上"
```

### Proxpanel を最新版にアップデートするには？
インストール時と同じ1行コマンド（Windows は `install.ps1`、Linux は `install.sh`）をもう一度実行するだけで、ワールドデータや設定を残したまま最新版へ更新されます。

---

<details>
<summary><b>上級者・サーバー事業者・開発者向け情報（外部API / 環境変数 / ソースビルド）</b></summary>

### 外部プロビジョニング API（契約サイト・決済システム連携）
自身の Web サイトや課金基盤からサーバーの自動作成・一時停止（Suspend）・削除を行える事業者向け API（`/api/external/v1`）と、管理画面を公開せずに外部 API だけを安全にトンネル公開できる専用リスナーを搭載しています。
- 仕様詳細: [docs/external-api.md](docs/external-api.md)

### 起動オプション / 環境変数

| フラグ | 環境変数 | 既定値 | 説明 |
| :--- | :--- | :--- | :--- |
| `--listen` | `PROXPANEL_LISTEN` | `:8080` | 管理画面（Web UI / API）の待受アドレス |
| `--external-api-listen` | `PROXPANEL_EXTERNAL_LISTEN` | `127.0.0.1:8081` | 外部契約サイト連携 API 専用の隔離待受アドレス |
| `--data-dir` | `PROXPANEL_DATA_DIR` | `./data` | データベース・ワールド・バックアップ保存先 |
| `--runtime` | `PROXPANEL_RUNTIME` | `auto` | 実行ランタイム（`auto` / `docker` / `host`） |
| `--open` | - | Windows直起動時 `true` | 起動時に既定のブラウザを自動で開く |
| - | `PROXPANEL_APP_KEY` | 自動生成 (`data/app.key`) | トークン等を AES-256-GCM 暗号化するマスターキー |

### ソースコードからビルドする場合（Go 1.26+ / Node.js 22+）

```bash
git clone https://github.com/yuzu-krs/proxpanel.git
cd proxpanel

npm --prefix web ci
npm --prefix web run build
CGO_ENABLED=0 go build -o bin/proxpanel ./cmd/proxpanel
```

詳細な設計ドキュメントは [docs/](docs/) ディレクトリを参照してください。

</details>

---

## ライセンス

[MIT License](LICENSE)
