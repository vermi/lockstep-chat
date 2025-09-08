@echo off
REM Lockstep Chat Startup Script for Windows
REM Launches both server and client simultaneously

echo ================================================
echo           Lockstep Chat - Starting              
echo ================================================
echo.

REM Check if node is installed
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo Error: Node.js is not installed
    echo Please install Node.js from https://nodejs.org/
    pause
    exit /b 1
)

REM Check if npm is installed
where npm >nul 2>nul
if %errorlevel% neq 0 (
    echo Error: npm is not installed
    pause
    exit /b 1
)

REM Install dependencies if needed
echo Checking server dependencies...
cd server
if not exist "node_modules" (
    echo Installing server dependencies...
    call npm install
)

echo Checking client dependencies...
cd ..\client
if not exist "node_modules" (
    echo Installing client dependencies...
    call npm install
)

REM Start server in new terminal
echo.
echo Starting server on port 3001...
cd ..\server
start "Lockstep Chat Server" cmd /k npm start

REM Wait a moment for server to start
timeout /t 2 /nobreak >nul

REM Start client in new terminal
echo Starting client on port 3000...
cd ..\client
start "Lockstep Chat Client" cmd /k npm start

echo.
echo ================================================
echo      Lockstep Chat is running!                 
echo ================================================
echo.
echo Server: http://localhost:3001
echo Client: http://localhost:3000
echo.
echo Close this window when done, then close the server and client windows
echo.
pause
