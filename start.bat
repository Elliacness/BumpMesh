@echo off
setlocal
cd /d "%~dp0"

set "PORT=8081"
set "URL=http://localhost:%PORT%/"

echo ============================================
echo   BumpMesh - serveur local
echo   %URL%
echo   (Ctrl+C pour arreter)
echo ============================================
echo.

REM Ouvre le navigateur apres un court delai, en parallele du serveur
start "" cmd /c "timeout /t 2 >nul & start "" "%URL%""

REM Essaie Python d'abord, puis Node
where py >nul 2>nul && (
  py -m http.server %PORT%
  goto :eof
)
where python >nul 2>nul && (
  python -m http.server %PORT%
  goto :eof
)
where npx >nul 2>nul && (
  npx --yes http-server -p %PORT% -c-1
  goto :eof
)

echo Aucun serveur trouve : installe Python ou Node.js.
pause
