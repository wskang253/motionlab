@echo off
rem MotionLab 완전 오프라인판 from source (no internet, Vercel or Azure). Built EXE: work\offline-dist\MotionLabOffline\MotionLabOffline.exe
rem First build the screens once:  backend\.venv-helper\Scripts\python.exe -X utf8 backend\scripts\build_offline.py
rem Records: %LOCALAPPDATA%\MotionLabOffline\data (separate from the online site).
cd /d "%~dp0backend"
if exist ".venv-helper\Scripts\python.exe" (set "PY=.venv-helper\Scripts\python.exe") else (set "PY=.venv\Scripts\python.exe")
"%PY%" -X utf8 scripts\run_offline.py %*
pause
