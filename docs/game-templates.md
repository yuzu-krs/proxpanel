# ゲームテンプレート（Egg）仕様 (`game-templates.md`)

## 1. 設計コンセプト

Pterodactyl Panel の「Egg」の思想を参考に、**ゲーム固有のインストール手順・Docker イメージ・Java/ランタイム選択・起動コマンド・環境変数・必要ポート・設定ファイル書き換えルールを 1 つの宣言的 YAML ファイルとして分離** する。

### Pterodactyl Egg からの改善点
1. **可読性の高い YAML 形式**: JSON 内にエスケープされた長大なシェルスクリプトを埋め込む形式ではなく、YAML のマルチラインブロック（`|`）で自然に記述・Git 管理・PR レビューできる構造にする。
2. **起動コマンドの配列・プレースホルダ安全展開**: シェル文字列結合によるコマンドインジェクションを防ぎ、定義済みバリデーションを通過した変数のみを展開する。
3. **Proxlane トンネル前提のポート定義**: 各ポートが `tcp` / `udp` どちらを必要とし、必須（`primary`）か任意追加（Mod ボイスチャット等）かを宣言できる。

---

## 2. テンプレート YAML スキーマ仕様 (`v1`)

ネイティブの Linux ゲームには `runtime.docker_only: true` を指定します。x86-64 用の配布物を使う場合は `runtime.architecture: amd64` を指定します。この形式の起動定義は配列の要素をそれぞれ 1 引数として渡し、インストールと実行はいずれも Docker コンテナで行われます。

### 同梱テンプレート

サーバーの作成時に配布元からゲーム本体を取得します。表のポートはゲーム側のポートです。

| ゲーム | 実行環境 | ゲーム側のポート |
| --- | --- | --- |
| Minecraft Java（Paper / Purpur / Vanilla / Fabric / Forge / NeoForge） | Windows ホスト / Linux Docker | TCP 25565 |
| Minecraft Java - Mohist（1.16.5 / 1.20.1 / 1.20.2） | Windows ホスト / Linux Docker | TCP 25565 |
| Minecraft Bedrock | Linux Docker（amd64） | UDP 19132 |
| Terraria | Linux Docker（amd64） | TCP 7777 |
| Factorio | Linux Docker（amd64） | UDP 34197 |
| Luanti - Minetest Game | Linux Docker | UDP 30000 |
| OpenTTD | Linux Docker | TCP 3979、任意で検索用 UDP 3979 |
| Teeworlds | Linux Docker（amd64） | UDP 8303 |
| Vintage Story | Linux Docker（amd64） | TCP 42420、任意で UDP 42420 |

Mohist、Purpur、Bedrock を作成する際は Minecraft EULA に同意してください。Luanti は [公式コンテナ](https://docs.luanti.org/for-server-hosts/setup/containers/) と [Minetest Game](https://github.com/luanti-org/minetest_game) を使います。OpenTTD は [コミュニティの専用コンテナ](https://github.com/ropenttd/docker_openttd) を使います。Teeworlds と Vintage Story はそれぞれの専用サーバー配布元から取得します。 [Teeworlds](https://www.teeworlds.com/?page=downloads) [Vintage Story](https://www.vintagestory.at/selfhosting/)

Mohist では Forge MOD と Bukkit / Spigot プラグインを併用できます。テンプレートは 1.16.5 のビルド 362、1.20.1 のビルド 1060、1.20.2 のビルド 174 を取得して SHA-256 を確認します。 [Mohist の配布ページ](https://www.mohistmc.com/downloadSoftware?project=mohist)

### Minecraft Java の実行環境

同梱テンプレートでは Minecraft とローダーのバージョンに合う Java を自動選択します。たとえば Mohist 1.16.5 は Java 11、Mohist 1.20.1 と 1.20.2 は Java 17、Vanilla 1.21.11 は Java 21、Vanilla 26.1 系は Java 25 です。Paper は公式の推奨バージョンに合わせます。新規作成時の `latest` は実際のリリース番号で保存されます。 [Paper の Java 対応表](https://docs.papermc.io/paper/getting-started/#requirements)

Windows では指定された Java があれば再利用し、見つからなければ Eclipse Temurin をユーザーのキャッシュに取得します。手動で指定する場合は `PROXPANEL_JAVA17_HOME` のようにメジャーバージョンを含む環境変数を使えます。Linux Docker では対象の Java イメージを使います。インストール済みサーバーのゲームやローダーのバージョンを編集した場合は、停止してバックアップを取った上で再インストールしてください。

### YAML の例

```yaml
apiVersion: proxpanel.io/v1
kind: GameTemplate

metadata:
  slug: minecraft-java-paper
  name: "Minecraft Java - Paper"
  game_category: minecraft-java
  version: "1.0.0"
  author: "Proxpanel Official"
  description: "高速・軽量でプラグインに対応する定番の Minecraft Java サーバー (PaperMC)"
  tags: ["minecraft", "java", "paper", "plugin"]

runtime:
  # バージョン変数に応じた Docker イメージ自動選択ルール
  default_image: "eclipse-temurin:21-jre-jammy"
  image_rules:
    - match_variable: "MC_VERSION"
      pattern: "^(1\\.20\\.[5-9]|1\\.21(\\.\\d+)?)$"
      image: "eclipse-temurin:21-jre-jammy"
    - match_variable: "MC_VERSION"
      pattern: "^(1\\.17|1\\.18|1\\.19|1\\.20(\\.[0-4])?)(\\.\\d+)?$"
      image: "eclipse-temurin:17-jre-jammy"
    - match_variable: "MC_VERSION"
      pattern: "^1\\.(8|12|16)(\\.\\d+)?$"
      image: "eclipse-temurin:8-jre-jammy"

  workdir: "/data"
  # シェルを介さず安全に引数分割・変数展開される起動定義
  command:
    - "java"
    - "-Xms128M"
    - "-Xmx{{SERVER_MEMORY_MB}}M"
    - "{{JVM_FLAGS}}"
    - "-jar"
    - "{{SERVER_JARFILE}}"
    - "--nogui"

  stop:
    type: "stdin"                 # stdin | signal
    command: "stop"
    timeout_seconds: 30

  startup_detection:
    # この正規表現に一致したコンソール行が出力された時点で starting -> running に遷移
    done_regex: "\\)! For help, type \"help\""

  backup_hooks:
    pre_command: "save-off\nsave-all flush"
    post_command: "save-on"

ports:
  - key: "game"
    name: "Minecraft Game Port"
    protocol: "tcp"
    container_port: 25565
    primary: true
    default_tunnel_enabled: true
  - key: "voicechat"
    name: "Simple Voice Chat (Optional)"
    protocol: "udp"
    container_port: 24454
    primary: false
    default_tunnel_enabled: false

variables:
  - key: "MC_VERSION"
    name: "Minecraft バージョン"
    description: "インストールする Minecraft バージョン（latest または 1.21.4 等）"
    type: "string"
    default: "latest"
    required: true
    validation_regex: "^(latest|[0-9]+\\.[0-9]+(\\.[0-9]+)?)$"
    user_viewable: true
    user_editable: true

  - key: "PAPER_BUILD"
    name: "Paper ビルド番号"
    description: "latest で最新安定ビルドを自動取得します"
    type: "string"
    default: "latest"
    required: true
    validation_regex: "^(latest|[0-9]+)$"
    user_viewable: true
    user_editable: true

  - key: "SERVER_JARFILE"
    name: "サーバー JAR ファイル名"
    type: "string"
    default: "server.jar"
    required: true
    validation_regex: "^[a-zA-Z0-9._-]+\\.jar$"
    user_viewable: true
    user_editable: false

  - key: "EULA"
    name: "Minecraft EULA 同意"
    description: "Mojang の EULA に同意する場合は true"
    type: "boolean"
    default: "true"
    required: true
    user_viewable: true
    user_editable: true

  - key: "MAX_PLAYERS"
    name: "最大プレイヤー数"
    type: "integer"
    default: "20"
    min: 1
    max: 500
    user_viewable: true
    user_editable: true

  - key: "JVM_FLAGS"
    name: "追加 JVM フラグ (Aikar's Flags 等)"
    type: "string"
    default: "-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200"
    required: false
    validation_regex: "^[a-zA-Z0-9=+:,./_ -]*$"
    user_viewable: true
    user_editable: true

config_files:
  - path: "eula.txt"
    format: "properties"
    create_if_missing: true
    set:
      eula: "{{EULA}}"
  - path: "server.properties"
    format: "properties"
    create_if_missing: true
    set:
      server-port: "25565"
      max-players: "{{MAX_PLAYERS}}"

install:
  image: "debian:bookworm-slim"
  packages: ["curl", "jq", "ca-certificates"]
  timeout_seconds: 600
  script: |
    #!/bin/sh
    set -eu
    cd /mnt/server
    # PaperMC Fill API から指定バージョン・ビルドの server.jar を取得し SHA-256 を検証
    ...
```

---

## 3. 初期同梱テンプレート（Minecraft Java 5 種類）

Phase 1 で `templates/official/` に埋め込み同梱する 5 種類の構成仕様は以下の通り。

| スラッグ | 対象 | インストール処理概要 | 起動方式 |
| :--- | :--- | :--- | :--- |
| `minecraft-java-vanilla` | Vanilla | Mojang 公式 `version_manifest_v2.json` から該当バージョンの `server.jar` URL と SHA1 を取得・検証配置 | `java -Xmx... -jar server.jar --nogui` |
| `minecraft-java-paper` | Paper | PaperMC API v2 から対象 MC バージョンのビルド番号・SHA256 を取得し検証配置 | `java -Xmx... -jar server.jar --nogui` |
| `minecraft-java-fabric` | Fabric | Fabric Meta API から単体実行可能な Server Launcher JAR を取得し配置 | `java -Xmx... -jar fabric-server-launch.jar nogui` |
| `minecraft-java-forge` | Forge | Maven から `forge-<mc>-<ver>-installer.jar` を取得し `--installServer` 実行、生成された `unix_args.txt` または起動 JAR を構成 | `@user_jvm_args.txt @libraries/.../unix_args.txt nogui` |
| `minecraft-java-neoforge` | NeoForge | NeoForged Maven から `neoforge-<ver>-installer.jar` を取得し `--installServer` 実行 | `@user_jvm_args.txt @libraries/.../unix_args.txt nogui` |

---

## 4. 将来の多ゲーム対応に向けた拡張性検証

本スキーマは以下の通り、コアエンジンを書き換えずに他ジャンルのゲームをそのまま表現できる。

1. **Minecraft Bedrock Edition**
   - `ports`: `protocol: udp`, `container_port: 19132`
   - `config_files`: `server.properties` の `server-port=19132`
   - Proxlane 連携: `udp` プロトコルを自動検知し、Plus / Pro プラン確認と `proxlane.yml` の `protocol: udp` 生成がそのまま動作する。
2. **SteamCMD 系ゲーム（Palworld / Valheim / ARK / Rust / Project Zomboid / Terraria）**
   - `install.image`: `"cm2network/steamcmd:root"` 等の共通 SteamCMD インストーラーイメージを指定し、`steamcmd +force_install_dir /mnt/server +login anonymous +app_update <APP_ID> validate +quit` を実行。
   - **Rust** のようにゲーム UDP (`28015`)・Query UDP (`28016`)・RCON TCP (`28017`)・Rust+ App TCP (`28082`) の複数ポートを同時に使うタイトルも、`ports` 配列への列挙だけで単一の `proxlane.yml` に複数トンネル定義として自動展開される。

---

## 5. コミュニティ共有とテンプレート信頼性管理

1. **インポート / エクスポート機能**
   - 管理画面から 1 ファイルの `.yaml` をアップロード（または URL 取り込み）するだけで新規ゲームテンプレートを追加可能。
   - 登録前にスキーマバリデータ（`internal/template`）が必須項目、正規表現の妥当性、危険なホスト設定要求（特権フラグ等はスキーマ上そもそも記述不可）を静的検査する。
2. **インストールコンテナのサンドボックス化**
   - コミュニティ製テンプレートの `install.script` はホスト OS 上では絶対に実行しない。
   - サーバー専用の `/data`（`/mnt/server`）のみをマウントした使い捨ての非特権 Docker コンテナ内で実行し、タイムアウト（既定 10 分）超過時は自動強制終了・破棄する。
