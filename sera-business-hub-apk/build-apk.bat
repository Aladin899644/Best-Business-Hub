@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

where java >nul 2>nul
if errorlevel 1 (
  echo [ERROR] JDK 17 is not installed. Please install JDK 17 or open this folder in Android Studio.
  pause
  exit /b 1
)

where gradle >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Gradle is not installed. Install Gradle 8.9+ or open this folder in Android Studio.
  pause
  exit /b 1
)

echo Building Sera Business Hub Debug APK...
call gradle --no-daemon assembleDebug
if errorlevel 1 (
  echo [ERROR] APK build failed. Check the Gradle output above.
  pause
  exit /b 1
)

if not exist "output" mkdir "output"
copy /Y "app\build\outputs\apk\debug\app-debug.apk" "output\SeraBusinessHub-debug.apk" >nul

echo.
echo [SUCCESS] APK ready:
echo   %cd%\output\SeraBusinessHub-debug.apk
pause
