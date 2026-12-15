#!/usr/bin/env bash
# Script cai dat nhanh Shop Acc Nduc244 tren VPS Ubuntu 22.04 / 24.04
# Cach dung: sudo bash deploy/setup-vps.sh shopnduc244.com

set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Cach dung: sudo bash deploy/setup-vps.sh <ten-mien-cua-ban>"
  echo "Vi du    : sudo bash deploy/setup-vps.sh shopnduc244.com"
  exit 1
fi

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
echo "==> Cai dat Shop Acc Nduc244 tai $APP_DIR cho ten mien: $DOMAIN"

# 1. Cai dat Node.js 22 LTS (ho tro san node:sqlite, khong can bien dich C++)
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 22 ]; then
  echo "==> Cai dat Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# 2. Cai dat PM2
if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> Cai dat PM2..."
  npm install -g pm2
fi

# 3. Cai dat Caddy (tu dong cap SSL HTTPS mien phi)
if ! command -v caddy >/dev/null 2>&1; then
  echo "==> Cai dat Caddy Web Server..."
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update && apt-get install -y caddy
fi

# 4. Cai dat thu vien Node cho shop
echo "==> Cai dat dependencies..."
cd "$APP_DIR"
npm install --omit=optional

# 5. Chay shop 24/7 bang PM2
echo "==> Khoi dong shop voi PM2..."
pm2 delete shop-acc-nduc244 >/dev/null 2>&1 || true
pm2 start ecosystem.config.js
pm2 save
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true

# 6. Cau hinh Caddy HTTPS cho ten mien
echo "==> Cau hinh HTTPS cho $DOMAIN..."
cat >/etc/caddy/Caddyfile <<EOF
$DOMAIN, www.$DOMAIN {
    encode gzip zstd
    reverse_proxy 127.0.0.1:3000
}
EOF
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

# 7. Mo cong tuong lua neu UFW dang bat
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo ""
echo "=========================================================="
echo " HOAN TAT! Website da chay 24/7 tai: https://$DOMAIN"
echo " Trang Chu Shop (Admin)           : https://$DOMAIN/admin/login"
echo ""
echo " LUU Y QUAN TRONG:"
echo " 1. Vao Google Cloud Console -> Credentials -> OAuth Client ID"
echo "    them 'https://$DOMAIN' vao Authorized JavaScript origins."
echo " 2. Dang nhap /admin/password de doi mat khau Chu Shop ngay."
echo " 3. Sao luu dinh ky: data.db, .datakey, va thu muc uploads/"
echo "=========================================================="
