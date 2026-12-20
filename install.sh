#!/bin/sh
# Proxpanel かんたんインストーラー (Linux: Ubuntu / Debian 等)
# 使い方: curl -fsSL https://raw.githubusercontent.com/yuzu-krs/proxpanel/main/install.sh | sudo sh

set -eu

echo ""
echo "===================================================="
echo "  Proxpanel かんたんセットアップ (Linux)"
echo "===================================================="

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64) BIN_ARCH="amd64" ;;
  aarch64|arm64) BIN_ARCH="arm64" ;;
  *) echo "未対応のCPUアーキテクチャです: $ARCH" >&2; exit 1 ;;
esac

# 1. Proxlane CLI の確認・自動インストール
if ! command -v proxlane >/dev/null 2>&1; then
  echo "[1/3] Proxlane CLI をインストールしています..."
  curl -fsSL https://proxlane.com/install.sh | sh
else
  echo "[1/3] Proxlane CLI 検出済み"
fi

# 2. Docker または Java 21 の確認
if ! command -v docker >/dev/null 2>&1 && ! command -v java >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then
    echo "[2/3] Java 21 ランタイムを自動インストールしています..."
    apt-get update -qq
    apt-get install -y -qq ca-certificates curl openjdk-21-jre-headless
  else
    echo "[2/3] 注意: Docker または Java 21 以上を別途インストールしてください。"
  fi
else
  echo "[2/3] サーバー実行環境 (Docker / Java) 検出済み"
fi

# 3. Proxpanel バイナリのダウンロードと systemd 常駐登録
echo "[3/3] Proxpanel 最新版を配置しています..."
mkdir -p /var/lib/proxpanel
if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet proxpanel; then
  systemctl stop proxpanel || true
fi
curl -fsSL "https://github.com/yuzu-krs/proxpanel/releases/latest/download/proxpanel-linux-${BIN_ARCH}" -o /usr/local/bin/proxpanel.tmp
chmod +x /usr/local/bin/proxpanel.tmp
mv -f /usr/local/bin/proxpanel.tmp /usr/local/bin/proxpanel

if command -v systemctl >/dev/null 2>&1; then
  cat >/etc/systemd/system/proxpanel.service <<'EOF'
[Unit]
Description=Proxpanel Game Server Management Panel
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/proxpanel all-in-one --listen :8080 --data-dir /var/lib/proxpanel
Restart=always
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now proxpanel
fi

LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo '127.0.0.1')"
echo ""
echo "セットアップ完了！"
echo "ブラウザで以下のURLを開いて初期設定を行ってください："
echo "  http://${LAN_IP}:8080"
echo ""
