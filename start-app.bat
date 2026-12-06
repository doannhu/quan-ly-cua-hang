@echo off
rem Start the store app on the shop's Windows machine.
rem 1. install backend packages, 2. install + build frontend  -- one after the other (two "npm ci" at the same time
rem    fight over npm's cache on Windows and one of them fails), stopping with a message if a step fails;
rem 3. open two windows: Backend (port 4000) and Frontend (vite preview, port 8080).
rem Close a window (or press Ctrl+C in it) to stop that part.

set "APP=C:\Users\HP\Downloads\quan-ly-cua-hang-v2\quan-ly-cua-hang"

echo === 1/3  Backend: npm ci --omit=dev
cd /d "%APP%\backend" || goto :fail
call npm ci --omit=dev || goto :fail

echo === 2/3  Frontend: npm ci + npm run build
cd /d "%APP%\frontend" || goto :fail
call npm ci || goto :fail
call npm run build || goto :fail

echo === 3/3  Mo 2 cua so: Backend va Frontend
start "Backend" /d "%APP%\backend" cmd /k npm run start:env
start "Frontend" /d "%APP%\frontend" cmd /k npx vite preview --host --port 8080

echo.
echo Xong. Mo app tai http://localhost:8080 (may khac trong mang: http://IP-cua-may-nay:8080)
echo Neu cua so Backend bao loi, chup lai noi dung cua so do.
pause
exit /b 0

:fail
echo.
echo *** LOI o buoc tren - xem dong "npm ERR!" phia tren. Chua mo server nao. ***
pause
exit /b 1
