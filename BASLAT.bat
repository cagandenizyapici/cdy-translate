@echo off
REM ---------------------------------------------------------------------
REM  ASCII ONLY. Do not add Turkish characters to this file.
REM  cmd.exe parses .bat files with the legacy code page, so non-ASCII
REM  bytes shift the parser and split lines mid-word. All user-facing
REM  Turkish text lives in scripts/setup.mjs, which Node prints as UTF-8.
REM ---------------------------------------------------------------------
chcp 65001 >nul
title CDY Translate
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :nonode

node "scripts\setup.mjs"
echo.
pause
goto :eof

:nonode
echo.
echo   Node.js kurulu degil / Node.js is not installed.
echo.
echo     1. https://nodejs.org adresine git
echo     2. Yesil "LTS" butonundan indir ve kur
echo     3. Bu dosyaya tekrar cift tikla
echo.
pause
