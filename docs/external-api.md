# 外部プロビジョニング API 設計 (`external-api.md`)

## 1. 目的とユースケース

Proxpanel の運営者（鯖主・小規模ホスティング事業者）が、**外部の契約サイト・EC カート・会員ポータル・Discord Bot 等からゲームサーバーの発行・契約管理を完全自動化** するための専用 API（`/api/external/v1`）を定義する。

### 想定する連携シナリオ
1. **新規契約時**: 契約サイトで Stripe 決済が完了 → 外部 API で顧客ユーザーを作成（または既存取得）し、Minecraft サーバーを自動作成＆Proxlane トンネル枠を自動割り当て → 発行された公開アドレスを顧客マイページへ表示。
2. **プラン変更時**: 顧客がメモリ増設オプションを購入 → 外部 API で CPU / RAM / Disk 上限や固定ポート枠を即時変更。
3. **決済失敗・期限切れ時**: サブスクリプション更新失敗 → 外部 API の `suspend` を呼び出し → 稼働中サーバーと Proxlane トンネルを即時停止し、**運営者の Proxlane 同時トンネル枠を即座に回収** しつつワールドデータは保持。
4. **入金再開時**: `unsuspend` を呼び出し、サーバー操作とトンネル公開を再許可。
5. **解約確定時**: 猶予期間経過後に `DELETE` を呼び出し、コンテナ・ワールド・バックアップを完全削除。

### 自宅サーバー運用時の Proxlane HTTP 専用トンネル公開（管理画面非露出設計）
自宅 LAN 内（ポート開放なし）で稼働する Proxpanel に対して、外部クラウド（Vercel / Cloudflare 等）上の契約サイトからリクエストを届けるため、Proxpanel は管理画面用ポート（`:8080`）とは完全に分離された **外部連携 API 専用リスナー（既定 `127.0.0.1:8081`）** を内蔵する。
- `127.0.0.1:8081` は `/api/external/v1/*` 以外のすべてのパス（Web UI・管理者ログイン API 等）に対して `404 EXTERNAL_API_ONLY` を返す。
- 管理画面のスイッチひとつでこの専用リスナーのみを **Proxlane HTTP トンネル（予約サブドメイン推奨）** として外部公開できるため、**管理パネル自体をインターネットへ一切晒さずにポート開放ゼロで外部契約サイト連携が完結** する。

---

## 2. 認証・スコープ・セキュリティ仕様

### 2.1 API キー形式と保管
- キー形式: `pxp_live_<12文字識別子>_<36文字高エントロピー秘密値>`
- 発行時に一度だけ平文を表示し、DB（`external_api_keys`）には `key_prefix` と `SHA-256` ハッシュ値のみを保存する。
- リクエストヘッダ: `Authorization: Bearer pxp_live_...`
- 任意で API キーごとに **送信元 IP / CIDR 制限**（契約サイトのバックエンド IP のみ許可）を設定可能。

### 2.2 権限スコープ一覧
最小権限の原則に基づき、API キーごとに必要なスコープのみを付与できる。

| スコープ | 許可される操作 |
| :--- | :--- |
| `users:read` / `users:write` | 顧客ユーザーの照会・作成・パスワード再設定・無効化 |
| `servers:read` | サーバー状態・公開アドレス・リソース使用量の照会 |
| `servers:write` | サーバー新規作成・スペック変更・環境変数変更・削除 |
| `servers:suspend` | サーバーの Suspend（一時停止）および Unsuspend（再開） |
| `servers:power` | 外部ポータルからの電源操作（起動・停止・再起動） |
| `catalog:read` | 利用可能なゲームテンプレート一覧・ノード空き容量・Proxlane 残り枠数の照会 |

### 2.3 冪等性保証（`Idempotency-Key`）
決済 Webhook のリトライ等によって同一のサーバーが 2 台作成されたりトンネル枠が二重消費されたりする事故を防ぐため、すべての `POST` リクエストで `Idempotency-Key` ヘッダをサポートする。

```http
POST /api/external/v1/servers HTTP/1.1
Authorization: Bearer pxp_live_a1b2c3d4e5f6_...
Idempotency-Key: stripe_evt_1Qx92KLkdIwHu7ix
Content-Type: application/json
```

- 同一キーで 24 時間以内に再送されたリクエストには、処理を再実行せず初回と同一のステータスコード・レスポンス JSON を返す。
- 初回の処理結果が未確定の場合は `409 IDEMPOTENCY_IN_PROGRESS` を返す。同じキーで再試行できる。プロセスの中断などで未確定状態が続く場合は、別のキーを発行する前に対象リソースの状態を照会する。
- 同一キーで URL またはリクエストボディが異なる場合は `422 IDEMPOTENCY_KEY_CONFLICT` を返す。

---

## 3. 契約サイト連携シーケンス

```mermaid
sequenceDiagram
    autonumber
    actor Customer as 契約者 (プレイヤー)
    participant Store as 外部契約サイト (鯖主運営)
    participant Panel as Proxpanel (/api/external/v1)
    participant Agent as Node Agent + Proxlane CLI

    Customer->>Store: プラン申込・決済完了 (sub_9981)
    Store->>Panel: POST /users (external_id="cus_4410")
    Panel-->>Store: 201 Created (user_id)

    Store->>Panel: POST /servers (Idempotency-Key 付き)<br/>external_id="sub_9981", template="minecraft-java-paper",<br/>tunnel={enabled: true, mode: "reserved"}
    Panel-->>Store: 202 Accepted (server_id, status="installing")

    Panel->>Agent: コンテナ構築 & Proxlane 固定トンネル起動
    Agent-->>Panel: 構築完了 & 公開アドレス確定 (play1.proxlane.com:12001)

    Panel->>Store: Outbound Webhook (HMAC署名付き)<br/>event="server.tunnel_ready", external_id="sub_9981",<br/>public_address="play1.proxlane.com:12001"
    Store-->>Customer: マイページに公開アドレスとパネルログイン情報を表示
```

---

## 4. エンドポイント詳細仕様

### 4.1 カタログ・キャパシティ照会（在庫確認用）

契約サイト側で「現在新規申込を受け付けられるか（ノードの空きメモリと Proxlane トンネル枠に余裕があるか）」を事前確認するための API。

- **`GET /api/external/v1/capacity`** (`catalog:read`)
  ```json
  {
    "proxlane": {
      "plan": "pro",
      "udp_allowed": true,
      "concurrent_tunnels": { "used": 4, "limit": 10, "available": 6 },
      "reserved_tcp": { "assigned": 2, "total": 5, "available": 3 },
      "reserved_udp": { "assigned": 0, "total": 5, "available": 5 }
    },
    "nodes": [
      {
        "node_id": "0195b2...",
        "name": "local-node",
        "status": "online",
        "memory_allocated_mb": 12288,
        "memory_total_mb": 32768,
        "disk_allocated_mb": 51200,
        "disk_total_mb": 512000
      }
    ]
  }
  ```
- **`GET /api/external/v1/templates`** (`catalog:read`): 利用可能なテンプレート `slug` と変数定義一覧を返す。

### 4.2 顧客ユーザー管理

- **`POST /api/external/v1/users`** (`users:write`): 顧客用アカウントを作成（既存 `external_id` がある場合は Upsert または `GET /api/external/v1/users/by-external-id/{external_id}` で取得）。
  ```json
  {
    "external_id": "cus_4410",
    "email": "player@example.com",
    "username": "player4410",
    "display_name": "Player 4410",
    "password": null
  }
  ```
  ※ `password: null` の場合は安全なランダム初期パスワードまたは初回パスワード設定トークンを生成してレスポンスに含める。

### 4.3 サーバープロビジョニング・変更・ライフサイクル

- **`POST /api/external/v1/servers`** (`servers:write`)
  ```json
  {
    "external_id": "sub_9981",
    "name": "Player4410 Paper Server",
    "owner_user_id": "0195b2a1...",
    "template_slug": "minecraft-java-paper",
    "node_id": "auto",
    "limits": {
      "cpu_percent": 200,
      "memory_mb": 4096,
      "disk_mb": 20480,
      "max_backups": 3
    },
    "variables": {
      "MC_VERSION": "1.21.4",
      "EULA": "true",
      "MAX_PLAYERS": "20"
    },
    "tunnel": {
      "enabled": true,
      "assignment_mode": "reserved"
    },
    "auto_start": true,
    "start_on_completion": true
  }
  ```

  `auto_start` は Proxpanel 起動時の自動起動設定です。省略時は `true`、自動起動を止める場合は `false` を指定します。`start_on_completion` はインストール直後の起動を制御します。
  - `node_id: "auto"` を指定すると、必要メモリ・ディスクを満たすオンラインノードを自動選択する。
  - `assignment_mode: "reserved"` の場合、未割当の Proxlane 予約固定エンドポイント（該当プロトコル）を自動で 1 枠確保してロックする。空きがなければ `409 PROXLANE_RESERVED_SLOT_EXHAUSTED` を即座に返し、不完全な契約成立を防ぐ。

- **`GET /api/external/v1/servers/{id}`** / **`GET /api/external/v1/servers/by-external-id/{external_id}`** (`servers:read`)
  - 外部契約 ID（`sub_9981` 等）をそのままキーにして現在の稼働状態・公開アドレス・Suspend 状態を取得可能。

- **`PATCH /api/external/v1/servers/{id}/build`** (`servers:write`)
  - 契約プラン変更に伴う CPU / RAM / Disk / バックアップ世代数 / トンネル種別（`dynamic` ⇄ `reserved`）の変更。

- **`POST /api/external/v1/servers/{id}/suspend`** (`servers:suspend`)
  - リクエスト: `{"reason": "payment_past_due"}`
  - 動作: `is_suspended = true` に更新 → 稼働中のコンテナをグレースフル停止 → 稼働中の Proxlane トンネルを停止して同時接続枠を解放 → オーナー・サブユーザーによる起動やファイル変更をブロック。

- **`POST /api/external/v1/servers/{id}/unsuspend`** (`servers:suspend`)
  - 動作: `is_suspended = false` に戻す。オプション `{"auto_start": true}` 指定時は即座にサーバーとトンネルを再開する。

- **`DELETE /api/external/v1/servers/{id}`** (`servers:write`)
  - 動作: トンネル解除・予約枠返却・コンテナ削除・データボリューム削除を実行し、完了後に `server.deleted` Webhook を通知。

---

## 5. Outbound Webhook 仕様（Proxpanel → 外部契約サイト）

非同期処理（インストール完了、公開アドレス確定、異常停止など）を外部サイトへリアルタイム通知する。

### 5.1 イベント種別
- `server.provisioned`: 初期インストールが完了したとき
- `server.install_failed`: インストールが失敗したとき
- `server.tunnel_ready`: Proxlane 公開アドレスが確定または変更されたとき
- `server.tunnel_error`: 枠超過・帯域上限等でトンネルが停止したとき
- `server.suspended` / `server.unsuspended`: 一時停止状態が変化したとき
- `server.deleted`: 削除が完了したとき

### 5.2 署名検証（HMAC-SHA256）
なりすましやリプレイ攻撃を防ぐため、以下のヘッダを付与する。

```text
X-Proxpanel-Event: server.tunnel_ready
X-Proxpanel-Delivery: whd_0195b2f8...
X-Proxpanel-Timestamp: 1797760000
X-Proxpanel-Signature: sha256=<HMAC-SHA256(secret, "{timestamp}.{raw_body}")>
```

- 配信失敗時（タイムアウトまたは非 2xx 応答）は、指数バックオフ（10秒 → 1分 → 5分 → 30分 → 2時間、最大 5 回）で自動再送し、管理画面から手動再送も可能とする。
