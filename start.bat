@echo off
cd /d "%~dp0"
if not exist "data" mkdir "data"
rem Append (not overwrite) so the log of a crashed session survives the restart.
echo ===== %date% %time% >> "data\server.log"
node server.js >> "data\server.log" 2>&1
