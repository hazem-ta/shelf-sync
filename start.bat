@echo off
cd /d "%~dp0"
if not exist "data" mkdir "data"
node server.js > "data\server.log" 2>&1
