// Cau hinh chay 24/7 bang PM2 tren VPS:
//   pm2 start ecosystem.config.js
//   pm2 save
module.exports = {
  apps: [
    {
      name: 'shop-acc-nduc244',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '350M',
      env: {
        NODE_ENV: 'production',
        PORT: '3000',
        TRUST_PROXY: '1',
        COOKIE_SECURE: '1',
        SHOP_NAME: 'Shop Acc Nduc244',
      },
    },
  ],
};
