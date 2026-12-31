@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo.
echo   AURION starting engine + desk in the background
echo   No extra terminal windows. Logs live inside the dashboard.
echo.

if not exist "data\logs" mkdir "data\logs"
if not exist "data\exports" mkdir "data\exports"
if not exist "data\uploads" mkdir "data\uploads"
if not exist "data\archive" mkdir "data\archive"
if not exist "data\ea-inbox" mkdir "data\ea-inbox"
if not exist "engine\models" mkdir "engine\models"
if defined APPDATA if not exist "%APPDATA%\MetaQuotes\Terminal\Common\Files" mkdir "%APPDATA%\MetaQuotes\Terminal\Common\Files" 2>nul

if not exist "backend\src\index.js" goto :NOTREE

REM ---------------------------------------------------------------------------
REM Prerequisites.
REM engine\main.py aborts on CPython 3.13+ and numpy 1.26.4 has no 3.13 wheels,
REM so only 3.10 / 3.11 / 3.12 are accepted - 3.12 first, because that is what
REM the supported baseline.
REM ---------------------------------------------------------------------------
REM Pick up PATH changes a previous setup made. This console inherited its
REM environment when it started, so a Python or Node installed since then is
REM invisible to it - which used to send a perfectly prepared machine round
REM the setup loop and out the other side with "prerequisites missing".
REM :REFRESHPATH existed for this and was never called. It is now.
REM Windows' own tools, by full path.
REM
REM A broken PATH made powershell.exe unfindable and the launcher exited
REM 9009. Nothing here should ever depend on the PATH to locate a program
REM that ships with the operating system.
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=powershell"
set "CSCRIPT=%SystemRoot%\System32\cscript.exe"
if not exist "%CSCRIPT%" set "CSCRIPT=cscript"

call :REFRESHPATH
call :LOADRUNTIME

REM Say what was decided, as it is decided.
REM
REM Everything below can fail without the engine or the desk ever starting,
REM and when that happens neither writes a log - so there was nothing to
REM read afterwards. A failure reported "neither wrote anything", printed
REM data\runtime.env, and left it ambiguous whether that stale file was
REM what had actually been used. These lines are the answer to that: they
REM record the choice at the moment it is made, in the log the desk window
REM already reads back when the other two are empty.
if not exist "data\logs" mkdir "data\logs" >nul 2>nul
set "TRAIL=data\logs\setup.log"
echo.>>"%TRAIL%"
echo [%DATE% %TIME%] launcher starting in "%CD%">>"%TRAIL%"

call :FINDPY
if not defined PYCMD echo [launcher] no usable Python found>>"%TRAIL%"
if not defined PYCMD set "PYPROBLEM=1"
if defined PYCMD echo [launcher] python: %PYCMD%>>"%TRAIL%"

REM The engine's libraries are a separate question from "is there a Python",
REM and the two used to be reported as one: a single line naming three
REM modules, in a console nobody reads, with nothing anywhere saying that
REM setup was about to install them. It now names the ones actually absent -
REM find_spec imports nothing, so this costs milliseconds even on a machine
REM where importing numpy takes a minute - and records them where the failure
REM window quotes them back.
set "LIBSPROBLEM="
set "MISSINGLIB="
if not defined PYCMD goto :AFTERLIBS
%PYCMD% -c "import fastapi,numpy,sklearn,cryptography" >nul 2>nul
if errorlevel 1 set "LIBSPROBLEM=1"
if defined LIBSPROBLEM call :NAMEMISSINGLIBS
if defined LIBSPROBLEM echo [launcher] the engine's libraries are not installed: %MISSINGLIB% >>"%TRAIL%"
:AFTERLIBS

call :FINDNODE
if not defined NODECMD echo [launcher] no usable Node found>>"%TRAIL%"
if not defined NODECMD goto :NEEDINSTALL
echo [launcher] node: %NODECMD%>>"%TRAIL%"

if not exist "backend\node_modules\express" echo [launcher] backend\node_modules\express is missing>>"%TRAIL%"
if not exist "backend\node_modules\express" goto :NEEDINSTALL

REM Python is the ENGINE's prerequisite, not the desk's.
REM
REM These two checks used to jump straight to :NEEDINSTALL, which
REM starts nothing at all. So a machine with a Python problem - a PATH
REM entry removed, a half-reinstalled runtime, a missing numpy - got no
REM desk either, although the desk is pure Node, needs no interpreter to
REM boot, and is the only part of the product that can SHOW a trader
REM what is wrong, read the logs back and offer to repair it. Reported
REM exactly that way: "the engine runs but the desk will not come up",
REM and then a reinstall of the runtime and of the whole application
REM because nothing on screen said what was missing.
REM
REM Setup is still attempted, and the desk still starts afterwards
REM whether it succeeded or not.
if defined PYPROBLEM goto :PYFIRST
if defined LIBSPROBLEM goto :PYFIRST
echo [launcher] prerequisites satisfied, starting>>"%TRAIL%"
goto :LAUNCH

:PYFIRST
if defined AURION_SETUP_DONE goto :DESKONLY
echo [launcher] python is not ready - running setup, then starting the desk anyway>>"%TRAIL%"
if not exist "scripts\provision.ps1" goto :DESKONLY
echo The engine's Python is missing or incomplete - installing it now.
echo The desk will open either way, and will say what is still missing.
echo.
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\provision.ps1"
set "SETUPCODE=%errorlevel%"
if not "%SETUPCODE%"=="0" echo [launcher] setup stopped with code %SETUPCODE% - see data\logs\setup.log>>"%TRAIL%"
REM Re-resolve: setup has just written runtime\python and runtime.env.
call :LOADRUNTIME
call :FINDPY
if defined PYCMD set "PYPROBLEM="
if defined PYCMD %PYCMD% -c "import fastapi,numpy,sklearn,cryptography" >nul 2>nul
if defined PYCMD if not errorlevel 1 set "LIBSPROBLEM="
if not defined PYPROBLEM if not defined LIBSPROBLEM goto :LAUNCH

:DESKONLY
REM Still not ready. Start the desk on its own: it supervises the engine
REM and will start it the moment an interpreter exists, and until then it
REM is the thing that tells the trader why there is no engine.
call :SAYWHATSMISSING
echo [launcher] starting the desk without the engine>>"%TRAIL%"
set "PYCMD="
goto :LAUNCH

:NEEDINSTALL
REM Prerequisites missing. AURION.exe --setup is the same environment check the
REM installer runs: it names what is missing, where it comes from and how big
REM it is, waits for a yes, then downloads it from the vendor and verifies the
REM signature before running anything. Printing instructions and giving up -
REM which is what this used to do - left the user with an error and homework.
REM
REM Guarded against looping: SETUPDONE is set before the hand-off, so if the
REM check runs and the machine still is not ready, the second pass falls
REM through to the manual instructions instead of starting over.
if defined AURION_SETUP_DONE goto :BYHAND

REM scripts\provision.ps1 is preferred over AURION.exe --setup because it needs
REM nobody to be looking at it. The setup window is the same work with a
REM progress list attached; this runs unattended, which is what a machine
REM being started by a shortcut actually needs.
if not exist "scripts\provision.ps1" goto :SETUPWINDOW
echo Prerequisites missing or incomplete - installing them now.
echo This takes a few minutes the first time. Nothing needs an administrator.
echo.
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\provision.ps1"
REM provision.ps1 writes its own reasons into data\logs\setup.log. All this
REM adds is the one fact the script cannot report about itself: how far it
REM got before it stopped.
set "SETUPCODE=%errorlevel%"
if not "%SETUPCODE%"=="0" echo [launcher] setup stopped with code %SETUPCODE% - the reason is in data\logs\setup.log >>"%TRAIL%"
goto :SETUPRETRY

:SETUPWINDOW
if not exist "AURION.exe" goto :BYHAND
echo Prerequisites missing or incomplete - opening the setup window.
echo.
AURION.exe --setup

:SETUPRETRY
REM Setup installs Python with PATH changes that this already-running console
REM cannot see, so re-check in a fresh one rather than reporting a failure
REM that is only stale environment.
set "AURION_SETUP_DONE=1"
cmd /c ""%~f0""
exit /b %errorlevel%

:BYHAND
REM AURION.exe runs this script hidden, so a `pause` here is not a prompt -
REM it is a process that never returns, and the window sits on a progress bar
REM for three minutes before saying something vague about port 8080. Write the
REM reason where the window will read it, and leave.
call :SAYWHATSMISSING
if defined AURION_NO_BROWSER exit /b 1
echo Prerequisites missing or incomplete.
echo.
echo To do it by hand:
echo   Python 3.10 / 3.11 / 3.12  (never 3.13 or newer)  and Node.js 18+
echo   pip install -r engine\requirements.txt
echo   cd backend ^&^& npm install
echo.
pause
exit /b 1

:SAYWHATSMISSING
REM Written into desk.log because that is the file the window quotes when the
REM desk itself never started - so this may be the only account of a first
REM run that failed before anything was listening. It therefore says which
REM prerequisite, where setup wrote its reasons, and what to run.
if not exist "data\logs" mkdir "data\logs" 2>nul
> "data\logs\desk.log" echo AURION: a prerequisite is missing or could not be installed.
>> "data\logs\desk.log" echo The desk is still being started so it can show you this.
if defined LIBSPROBLEM >> "data\logs\desk.log" echo   - the engine's Python libraries are missing: %MISSINGLIB%
if not defined PYCMD   >> "data\logs\desk.log" echo   - Python 3.10, 3.11 or 3.12 was not found.
if defined PYCMD       >> "data\logs\desk.log" echo   - Python: %PYCMD%
if not defined NODECMD >> "data\logs\desk.log" echo   - Node.js 18 or newer was not found.
if defined NODECMD     >> "data\logs\desk.log" echo   - Node: %NODECMD%
if not exist "backend\node_modules\express" >> "data\logs\desk.log" echo   - backend\node_modules is not installed.
>> "data\logs\desk.log" echo.
>> "data\logs\desk.log" echo What setup did, and why it stopped:
>> "data\logs\desk.log" echo   %CD%\data\logs\setup.log
>> "data\logs\desk.log" echo To install it by hand, in %CD%:
>> "data\logs\desk.log" echo   powershell -ExecutionPolicy Bypass -File scripts\provision.ps1
>> "data\logs\desk.log" echo   powershell -ExecutionPolicy Bypass -File scripts\fix-numpy.ps1
goto :eof

:NOTREE
echo backend\src\index.js is missing.
echo This folder is not a complete AURION tree. Copy the full aurion folder to D:\aurion
pause
exit /b 1

:LAUNCH
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\copy-ea.ps1" >nul 2>nul

REM Free the AURION ports, but only when a leftover AURION process owns them.
REM Killing whatever happens to hold 8080 would take down unrelated software.
REM stop-engine.ps1 waits for the ports to actually go quiet and exits
REM non-zero if one is still held. Starting the engine anyway is the bug
REM this replaced: the new process cannot bind, exits, and the surviving
REM old process keeps answering /health - so the launcher below would
REM see 200, report success, and leave the installation running code
REM that is no longer on disk.
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-engine.ps1" -Root "%CD%" >>"%TRAIL%" 2>&1
REM Two outcomes, two meanings - and errorlevel 2 must be tested first,
REM because "if errorlevel 1" is true for 2 as well.
REM
REM   2 - another program owns a port. Reported from the field: Adobe
REM       Connect sits on 8080 from login, so this printed "could not
REM       free these ports" on every single start and advised a reboot
REM       that could never help. The desk steps to the next free port
REM       by itself, so this is a note, not a fault.
REM   1 - one of OUR processes will not die, which is the real warning.
if errorlevel 2 (call :PORTMOVED) else if errorlevel 1 call :PORTHELD

if not defined PYCMD goto :NOENGINE
REM Clear the engine's published port before starting it: a leftover
REM number from the last run would have the desk knocking on a port
REM this engine may not choose.
if exist "data\engine-port.txt" del /q "data\engine-port.txt" >nul 2>nul
"%CSCRIPT%" //nologo "%~dp0scripts\hidden.vbs" "%CD%" "%CD%\data\logs\engine.log" %PYCMD% engine\main.py --host 127.0.0.1 --port 18765

REM Wait for the engine to answer, and start it once more if it did not.
REM
REM This line used to be "time /t >nul", which prints the time and waits
REM for nothing at all - so the desk was started immediately after the
REM engine, and whether the engine had come up was never asked. A restart
REM makes that race real: the engine being replaced can still be holding
REM port 18765 for a moment, the new one fails to bind and exits, and what
REM the user sees is a desk that works with an engine that is not there.
REM Reported exactly that way - "the engine would not start and I had to
REM close the app and open it again".
REM Like the desk's probe: the port is read from the file the engine
REM writes, because another program on 18765 moves the engine up one
REM rather than stopping the product.
"%PS%" -NoProfile -ExecutionPolicy Bypass -Command "$f=Join-Path (Get-Location) 'data\engine-port.txt'; for($i=0;$i -lt 40;$i++){ $p=18765; try { if(Test-Path $f){ $v=[int]((Get-Content $f -Raw).Trim()); if($v -gt 0){$p=$v} } } catch {}; try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ('http://127.0.0.1:' + $p + '/health'); if($r.StatusCode -eq 200){exit 0} } catch {}; Start-Sleep -Milliseconds 700 }; exit 1"
if not errorlevel 1 goto :ENGINEUP
echo [launcher] the engine did not answer in 30s - starting it once more>>"%TRAIL%"
"%CSCRIPT%" //nologo "%~dp0scripts\hidden.vbs" "%CD%" "%CD%\data\logs\engine.log" %PYCMD% engine\main.py --host 127.0.0.1 --port 18765
REM Not waited on a second time: the desk below supervises the engine from
REM here on and will keep trying, which is the part that does not depend on
REM this window still existing.
:ENGINEUP
:NOENGINE

REM The desk's published port goes the same way as the engine's: a
REM number left behind by a desk that was killed rather than closed
REM would send this window, and the shell, to a port nothing serves.
if exist "data\desk-port.txt" del /q "data\desk-port.txt" >nul 2>nul

REM A protected MSI encrypts backend\src\*.js in place. Node cannot execute
REM that ciphertext directly: backend\boot.js is the small generic loader
REM that installs the decrypting module hook before loading src\index.js.
REM Development checkouts deliberately have no protection.json and continue
REM to start the ordinary source entrypoint. Starting src\index.js in both
REM layouts was the installed-only failure: the engine launched, but the desk
REM died before it could supervise or show it.
set "DESKENTRY=src\index.js"
if exist "protection.json" set "DESKENTRY=boot.js"
"%CSCRIPT%" //nologo "%~dp0scripts\hidden.vbs" "%CD%\backend" "%CD%\data\logs\desk.log" %NODECMD% %DESKENTRY%

REM Wait for the desk to answer instead of guessing with a fixed sleep, so the
REM browser never opens onto a connection-refused page.
REM The port is READ, not assumed. The desk takes 8080 when it can and
REM the next free one when another program has it, writing the number it
REM got into data\desk-port.txt - so the probe below re-reads that file
REM on every attempt rather than knocking on a door the desk never
REM opened. Hard-coding 8080 here is how a trader with Adobe Connect on
REM that port waited 45 seconds and was then told the desk had failed,
REM while the desk was up and serving one port higher.
echo   Waiting for the desk ...
"%PS%" -NoProfile -ExecutionPolicy Bypass -Command "$f=Join-Path (Get-Location) 'data\desk-port.txt'; $ok=$false; for($i=0;$i -lt 60;$i++){ $p=8080; try { if(Test-Path $f){ $v=[int]((Get-Content $f -Raw).Trim()); if($v -gt 0){$p=$v} } } catch {}; try { $r=Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 ('http://127.0.0.1:' + $p + '/api/health'); if($r.StatusCode -eq 200){$ok=$true;break} } catch {}; Start-Sleep -Milliseconds 700 }; if($ok){exit 0}else{exit 1}"
if errorlevel 1 goto :NOTREADY

REM Which port it settled on, for the browser and the summary below.
set "DESKPORT=8080"
if exist "data\desk-port.txt" set /p DESKPORT=<"data\desk-port.txt"

REM AURION.exe hosts the desk in its own window and sets AURION_NO_BROWSER,
REM so a browser tab would be a duplicate. Without the variable - double-click
REM on this file, or any older shortcut - the behaviour is unchanged.
if not defined AURION_NO_BROWSER start "" "http://127.0.0.1:%DESKPORT%"

echo.
echo   Desk    http://127.0.0.1:%DESKPORT%
set "ENGPORT=18765"
if exist "data\engine-port.txt" set /p ENGPORT=<"data\engine-port.txt"
echo   Engine  127.0.0.1:%ENGPORT%
echo   EA      file inbox + HTTP on 127.0.0.1:18765
echo   Python  %PYCMD%
echo   Node    %NODECMD%
echo   Logs    dashboard Terminal tabs: Engine / Desk
echo   Stop    double-click stop-aurion.cmd
echo.
timeout /t 4 >nul
exit /b 0

:PORTMOVED
REM Another program owns the desk port. See the note at the stop-engine
REM call: nothing of AURION's is stuck, so this is information and the
REM launch carries straight on.
echo.
echo   Port 8080 belongs to another program on this machine, so the desk
echo   is taking the next free port instead. Nothing is wrong and nothing
echo   needs closing - the window and the browser follow it there.
echo.
goto :eof

:PORTHELD
REM A port is still held by a process we could not stop. Say so, loudly,
REM because every other symptom of this state is misleading: the desk
REM comes up, the engine answers, and the only thing wrong is that the
REM engine is the previous build.
REM
REM This used to "exit /b 1" and start nothing, to stop a stale engine
REM serving unnoticed behind a fresh desk. It cured the wrong thing: a
REM trader whose launcher exits here has no desk, no engine and no
REM window, and no way to be told why. It is now a warning and the
REM launch continues - safely, because the engine claims its port
REM before it starts anything and a duplicate declines in milliseconds,
REM and because the desk puts a build mismatch on screen rather than
REM leaving it to be guessed at.
echo.
echo   An earlier AURION process is still holding its port and could not
echo   be stopped. The engine already running will keep serving, and it
echo   may be the previous build - the desk will say so if it is.
echo.
echo   Details: %CD%\data\logs\setup.log
echo   If the desk reports a mismatch, close AURION completely and start
echo   it again.
echo.
goto :eof

:NOTREADY
echo.
echo   The desk did not answer within 45 seconds.
echo   Read the real error here:
echo     %CD%\data\logs\engine.log
echo     %CD%\data\logs\desk.log
echo   Common causes: a missing Python/Node package. A port clash is no
echo   longer one of them - the desk moves to the next free port and
echo   writes it to data\desk-port.txt. Repair packages with:
echo     powershell -ExecutionPolicy Bypass -File scripts\fix-npm.ps1
echo     powershell -ExecutionPolicy Bypass -File scripts\fix-numpy.ps1
echo.
set "DESKPORT=8080"
if exist "data\desk-port.txt" set /p DESKPORT=<"data\desk-port.txt"
if not defined AURION_NO_BROWSER start "" "http://127.0.0.1:%DESKPORT%"
timeout /t 8 >nul
exit /b 1

REM ---------------------------------------------------------------------------
REM Helpers
REM ---------------------------------------------------------------------------
:NAMEMISSINGLIBS
REM Which of the four modules, by name.
REM
REM find_spec answers without importing, so this is milliseconds even where
REM an import of numpy and scikit-learn takes a minute the first time. The
REM answer goes through a file rather than being read from the console,
REM because a pipeline into a for /f would put this launcher's quoting and
REM cmd's quote handling in the same line - which is how FIND ended up with
REM an unterminated search string, and how the launcher once cost itself
REM exit code 255.
set "MISSINGLIB=fastapi, numpy, sklearn, cryptography"
set "PROBEFILE=%TEMP%\aurion-missing-libs.txt"
if not exist "%TEMP%" set "PROBEFILE=%CD%\data\logs\missing-libs.txt"
%PYCMD% -c "import importlib.util as u; print(','.join(m for m in ('fastapi','numpy','sklearn','cryptography') if u.find_spec(m) is None))" >"%PROBEFILE%" 2>nul
if not exist "%PROBEFILE%" goto :eof
set /p MISSINGLIB=<"%PROBEFILE%"
del "%PROBEFILE%" >nul 2>nul
if not defined MISSINGLIB set "MISSINGLIB=fastapi, numpy, sklearn, cryptography"
goto :eof
REM ---------------------------------------------------------------------------
REM The runtimes setup recorded.
REM
REM PATH is the fragile way to find an interpreter: a console that started
REM before the install never sees it, Group Policy rewrites it, and a
REM per-user Node unpacked into the install folder is not on it at all. The
REM setup writes absolute paths here and they are believed first.
REM ---------------------------------------------------------------------------
:LOADRUNTIME
set "AURION_PY="
set "AURION_NODE="
if not exist "data\runtime.env" goto :eof
for /f "usebackq tokens=1,* delims==" %%A in ("data\runtime.env") do (
  if /i "%%A"=="PYTHON" set "AURION_PY=%%B"
  if /i "%%A"=="NODE"   set "AURION_NODE=%%B"
)
goto :eof

:FINDNODE
set "NODECMD="
if defined AURION_NODE if exist "%AURION_NODE%" set "NODECMD="%AURION_NODE%""
if defined NODECMD goto :eof
if exist "%~dp0runtime\node\node.exe" set "NODECMD="%~dp0runtime\node\node.exe""
if defined NODECMD goto :eof
where node >nul 2>nul
if not errorlevel 1 set "NODECMD=node"
if defined NODECMD goto :eof
if exist "%ProgramFiles%\nodejs\node.exe" set "NODECMD="%ProgramFiles%\nodejs\node.exe""
if defined NODECMD goto :eof
if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODECMD="%LOCALAPPDATA%\Programs\nodejs\node.exe""
goto :eof

:FINDPY
set "PYCMD="

REM AURION's own interpreter, before anything else - including before the
REM one recorded in runtime.env.
REM
REM The engine is pinned to a NumPy that only exists for CPython 3.9-3.12,
REM so following the machine's Python meant that upgrading it broke the
REM engine. And runtime.env is written once and then believed forever, so a
REM bad choice made on the first run outlived every repair attempt after it.
if exist "%~dp0runtime\python\python.exe" set "PYCMD="%~dp0runtime\python\python.exe""
if defined PYCMD goto :eof

REM A sealed customer build always carries runtime-python.zip and must create
REM its private interpreter before it considers any machine-wide candidate.
REM data\runtime.env from an earlier installer can otherwise name the build
REM tree that happened to run setup (for example D:\AURION-BUILD\runtime\python),
REM which makes the installed engine depend on files outside this product.
REM Leaving PYCMD empty sends this launcher through :PYFIRST, where
REM provision.ps1 unpacks the shipped runtime and clears the stale cache.
if exist "protection.json" goto :eof

REM An interpreter recorded on an earlier run - unless it is the Store one.
REM
REM %LOCALAPPDATA%\Microsoft\WindowsApps\python.exe is not an interpreter.
REM It is an app execution alias: it resolves only inside an interactive
REM session belonging to the user who installed it, it redirects writes away
REM from site-packages, and started detached through wscript - which is how
REM the engine is started - it exits with no output and no log. That is why
REM a failed run reported four facts and two empty logs.
REM
REM Tested by substring removal rather than FIND. FIND parses its arguments
REM with C runtime rules, so the backslash in "\WindowsApps\" escaped the
REM closing quote and the search string arrived unterminated.
if defined AURION_PY (
  set "AURION_PY_CLEAN=%AURION_PY:WindowsApps=%"
)
if defined AURION_PY if "%AURION_PY_CLEAN%"=="%AURION_PY%" if exist "%AURION_PY%" set "PYCMD="%AURION_PY%""
if defined PYCMD goto :eof

where py >nul 2>nul
if errorlevel 1 goto :FINDPY_PLAIN
for %%V in (3.12 3.11 3.10) do (
  if not defined PYCMD (
    py -%%V -c "import sys" >nul 2>nul
    if not errorlevel 1 set "PYCMD=py -%%V"
  )
)
:FINDPY_PLAIN
if defined PYCMD goto :eof
python -c "import sys; sys.exit(0 if (3,10) <= sys.version_info[:2] <= (3,12) else 1)" >nul 2>nul
if not errorlevel 1 set "PYCMD=python"
goto :eof

:REFRESHPATH
REM Pick up anything added to the PATH since this process started, without
REM destroying the PATH it already has.
REM
REM These two values are REG_EXPAND_SZ. `reg query` returns them raw, so
REM MACHINE_PATH arrives containing the literal text %SystemRoot%\system32,
REM and cmd will not expand that a second time. This routine used to assign
REM the result straight over PATH, which replaced a working PATH with a list
REM of unexpanded placeholders - and then nothing could be found at all. Not
REM python, not py, and not powershell, which is why the launcher reported
REM "no usable Python found" and came back with 9009, the code for a command
REM that does not exist.
REM
REM Appending fixes both halves: the inherited PATH keeps working, and the
REM placeholder entries are inert rather than fatal. The explicit list below
REM is what actually finds a freshly installed runtime.
for /f "tokens=2*" %%A in ('reg query "HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" /v Path 2^>nul') do set "MACHINE_PATH=%%B"
for /f "tokens=2*" %%A in ('reg query "HKCU\Environment" /v Path 2^>nul') do set "USER_PATH=%%B"
if defined MACHINE_PATH set "PATH=%PATH%;%MACHINE_PATH%"
if defined USER_PATH set "PATH=%PATH%;%USER_PATH%"
set "PATH=%PATH%;%LOCALAPPDATA%\Programs\Python\Python312;%LOCALAPPDATA%\Programs\Python\Python312\Scripts;%LOCALAPPDATA%\Programs\Python\Python311;%LOCALAPPDATA%\Programs\Python\Python311\Scripts;%LOCALAPPDATA%\Programs\Python\Python310;%LOCALAPPDATA%\Programs\Python\Python310\Scripts;%LOCALAPPDATA%\Programs\Python\Launcher;%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs"
goto :eof
