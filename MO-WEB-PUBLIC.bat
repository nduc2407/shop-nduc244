@echo off
chcp 65001 >nul
title Shop Acc Nduc244 - Web Public (shopnduc244)
cd /d "%~dp0"

echo ============================================================
echo   DANG KHOI DONG SHOP ACC NDUC244 (shopnduc244)
echo ============================================================
echo.

start "Shop Acc Nduc244 Server" /min cmd /c "node server.js"
timeout /t 2 /nobreak >nul

echo Dang mo link ten mien dep shopnduc244 qua Serveo...
echo (Luu y: Giu cua so nay mo de web public hoat dong!)
echo.
ssh -i .serveo_key -o StrictHostKeyChecking=no -o ServerAliveInterval=30 -R shopnduc244:80:127.0.0.1:3000 serveo.net
pause
