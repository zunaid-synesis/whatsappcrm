@echo off
title WACRM
cd /d "%~dp0"

rem If the app is already running, just open it in the browser.
powershell -NoProfile -Command "try { Invoke-WebRequest http://localhost:3000/api/health -UseBasicParsing -TimeoutSec 3 | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  start "" http://localhost:3000
  exit /b
)

rem Open the browser once the server answers (runs in the background).
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 120;$i++){ try { Invoke-WebRequest http://localhost:3000/api/health -UseBasicParsing -TimeoutSec 2 | Out-Null; Start-Process http://localhost:3000; break } catch { Start-Sleep 1 } }"

echo Starting WACRM at http://localhost:3000 ...
echo Close this window to stop the app.
echo.
call npm run dev
pause
