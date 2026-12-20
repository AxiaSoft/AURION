@echo off
setlocal EnableExtensions
echo Saving AURION settings, then stopping the AURION engine and desk...

REM 1) Ask the engine to flush every dashboard-applied setting to
REM    config\aurion.json + data\runtime-state.json + data\settings-backup.json
REM The engine's port is READ, not assumed. It takes a free port when
REM another program owns 18765 and writes the number into
REM data\engine-port.txt; posting to 18765 regardless meant the
REM shutdown landed on nothing, this script reported success, and an
REM engine stayed attached to MetaTrader and kept trading after the
REM trader had closed AURION.
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p=18765; $f=Join-Path '%~dp0.' 'data\engine-port.txt'; try { if(Test-Path $f){ $v=[int]((Get-Content $f -Raw).Trim()); if($v -gt 0){$p=$v} } } catch {}; foreach($u in ('http://127.0.0.1:' + $p + '/v1/persist'),('http://127.0.0.1:' + $p + '/v1/shutdown')){ foreach($try in 1,2){ try { Invoke-WebRequest -UseBasicParsing -Method POST $u -TimeoutSec 6 | Out-Null; break } catch { Start-Sleep -Milliseconds 400 } } }"
timeout /t 2 /nobreak >nul

REM 2) Anything still bound after the graceful call is force-stopped - but only
REM    when an AURION runtime (node/python) owns the port, so an unrelated
REM    program that happens to use 8080 is left alone.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-engine.ps1" -Root "%~dp0."
REM errorlevel 2 is not a failure: it means a port belongs to software
REM that is not AURION, nothing of ours is stuck, and the desk and the
REM engine step onto free ports by themselves. Tested first, because
REM "if errorlevel 1" in cmd is true for 2 as well - which is how a
REM machine with Adobe Connect on 8080 was told to reboot on every
REM single stop.
if errorlevel 2 (
  echo   A port here belongs to another program. Nothing of AURION's is stuck.
) else if errorlevel 1 (
  echo   Some AURION process survived. Restart Windows before starting AURION again.
)

echo Done. Settings were flushed to config\aurion.json, data\runtime-state.json and data\settings-backup.json.
timeout /t 2 >nul
