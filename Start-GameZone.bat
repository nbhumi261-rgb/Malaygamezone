@echo off
title GameZone Dashboard Launcher
color 0B
cls

echo ====================================================================
echo   _____                                         
echo  / ____^|                                        
echo ^| ^|  __  __ _ _ __ ___   ___ ___ ___  _ __   ___ 
echo ^| ^| ^|_ ^|/ _` ^| '_ ` _ \ / _ ^|/ _ \ _ \^| '_ \ / _ \
echo ^| ^|__^| ^| (_^| ^| ^| ^| ^| ^| ^|  __/ (_^| (_) ^| ^| ^| ^|  __/
echo  \_____^|\__,_^|_^| ^|_^| ^|_^|\___^|\___\___/^|_^| ^|_^|\___^|
echo.                                                    
echo             GAMEZONE MANAGEMENT DASHBOARD
echo ====================================================================
echo.
echo  [+] Checking environment...
echo.

:: Check if Node.js is installed
where node >nul 2>nul
if %errorlevel% neq 0 (
    color 0C
    echo  [ERROR] Node.js was not found on this system!
    echo  Please install Node.js from https://nodejs.org to run GameZone.
    echo.
    pause
    exit /b 1
)

echo  [+] Environment OK. Starting the GameZone backend server...
echo  [+] The dashboard will open in your default browser automatically.
echo.
echo  ====================================================================
echo  [TIP] TO STOP THE SERVER AND CLOSE GAMEZONE, JUST CLOSE THIS WINDOW.
echo  ====================================================================
echo.

:: Open the browser automatically after 2 seconds to give the server time to start
start /b cmd /c "timeout /t 2 /nobreak >nul 2>nul && start http://localhost:3001"

:: Navigate to backend and start the server
cd /d "%~dp0backend"
node server.js

if %errorlevel% neq 0 (
    color 0C
    echo.
    echo  [ERROR] The server stopped unexpectedly or failed to start.
    echo  This might happen if another program is already using port 3001,
    echo  or if database files are locked.
    echo.
    pause
)
