#!/bin/bash
set -e

APP_DIR="/opt/crmnexus"
cd "$APP_DIR"

if command -v ufw &> /dev/null; then
  ufw allow 80/tcp 2>/dev/null || true
  ufw allow 443/tcp 2>/dev/null || true
fi

echo "==> Instalando Docker se necessario..."
if ! command -v docker &> /dev/null; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable docker
  systemctl start docker
fi

echo "==> Configurando Nginx..."
cp scripts/nginx-crm.conf /etc/nginx/sites-available/crmnexus
ln -sf /etc/nginx/sites-available/crmnexus /etc/nginx/sites-enabled/crmnexus
nginx -t && systemctl reload nginx

echo "==> Parando containers antigos..."
docker compose -f docker-compose.prod.yml down 2>/dev/null || true
docker rm -f crmnexus-web 2>/dev/null || true

echo "==> Build e start..."
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d

echo "==> Aguardando servicos..."
sleep 25

echo "==> SSL com Certbot (se DNS configurado)..."
if command -v certbot &> /dev/null; then
  certbot --nginx -d crm.sapphiredev.com.br --non-interactive --agree-tos --email admin@sapphiredev.com.br --redirect 2>/dev/null || echo "Certbot: configure DNS crm.sapphiredev.com.br -> 212.85.19.210"
  if [ -f /etc/letsencrypt/live/crm.sapphiredev.com.br/fullchain.pem ]; then
    sed -i 's|http://crm.sapphiredev.com.br|https://crm.sapphiredev.com.br|g' backend/.env.production
    docker compose -f docker-compose.prod.yml up -d api
  fi
fi

echo "==> Status:"
docker compose -f docker-compose.prod.yml ps

echo "==> Health:"
curl -sf http://127.0.0.1:3100/ > /dev/null && echo " Web OK" || echo " Web FAIL"
curl -sf http://127.0.0.1:3001/api/health && echo " API OK" || echo " API FAIL"

echo ""
echo "============================================"
echo " CRM Nexus online!"
echo " http://crm.sapphiredev.com.br"
echo " http://212.85.19.210:3100 (direto)"
echo "============================================"
