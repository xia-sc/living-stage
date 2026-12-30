@echo off
setlocal EnableExtensions
title Living Stage
cd /d "%~dp0"

rem ============================================================
rem  Living Stage - Windows launcher
rem  Usage: double-click start.bat, or run "start.bat" in a terminal.
rem  Optional environment variables:
rem    PORT                      server port (default 4173)
rem    LIVING_STAGE_NO_BROWSER   set to 1 to skip opening the browser
rem    LIVING_STAGE_DATA_DIR     data directory (default: ./data)
rem    LIVING_STAGE_LLM=scripted offline scripted model (demo mode)
rem ============================================================

if not defined PORT set "PORT=4173"
set "APP_URL=http://127.0.0.1:%PORT%/"

echo.
echo ============================================
echo   Living Stage
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 goto :no_node
for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VER=%%v"
node -e "const [a,b]=process.versions.node.split('.').map(Number); process.exit((a>22||(a===22&&b>=18))?0:1)"
if errorlevel 1 goto :old_node
echo [1/4] Node.js %NODE_VER% is ready.

where npm >nul 2>nul
if errorlevel 1 goto :no_npm

if not exist "node_modules\fflate\package.json" goto :install_deps
if not exist "node_modules\vite\package.json" goto :install_deps
if not exist "node_modules\react\package.json" goto :install_deps
echo [2/4] Dependencies are ready.
goto :deps_ok

:install_deps
echo [2/4] Dependencies are missing; running npm install...
call npm install
if errorlevel 1 goto :npm_fail

:deps_ok
if not exist "packages\web\dist\index.html" goto :build_web
echo [3/4] Web build is ready.
goto :web_ok

:build_web
echo [3/4] Web build not found; running npm run build:web...
call npm run build:web
if errorlevel 1 goto :build_fail

:web_ok
echo [4/4] Starting server at %APP_URL%
echo       The browser opens automatically when the server is ready.
echo       Press Ctrl+C to stop the server.
echo       First launch seeds the demo script; model settings come from .env.local or environment.
echo.

if defined LIVING_STAGE_NO_BROWSER goto :skip_browser
rem Poll /api/health in the background, then open the default browser.
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "for($i=0;$i -lt 90;$i++){ try { $r=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%/api/health' -TimeoutSec 1; if($r.StatusCode -eq 200){ Start-Process 'http://127.0.0.1:%PORT%/'; exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }"
:skip_browser

node "packages\server\src\server.ts"
set "EXIT_CODE=%ERRORLEVEL%"
echo.
if not "%EXIT_CODE%"=="0" (
  echo [ERROR] Server exited with code %EXIT_CODE%.
  echo         If port %PORT% is already in use, close the program using it, or run:
  echo             set PORT=4180
  echo         then run start.bat again.
  echo         See the output above for other errors.
) else (
  echo Server stopped.
)
pause
exit /b %EXIT_CODE%

:no_node
echo [ERROR] Node.js was not found.
echo         Please install Node.js 22.18 or newer: https://nodejs.org/
echo.
pause
exit /b 1

:old_node
echo [ERROR] Node.js %NODE_VER% is too old; 22.18 or newer is required.
echo         Please upgrade Node.js: https://nodejs.org/
echo.
pause
exit /b 1

:no_npm
echo [ERROR] npm was not found. Please reinstall Node.js (npm is included).
echo.
pause
exit /b 1

:npm_fail
echo [ERROR] npm install failed. Check your network and Node.js/npm installation.
echo.
pause
exit /b 1

:build_fail
echo [ERROR] npm run build:web failed. See the output above.
echo.
pause
exit /b 1
