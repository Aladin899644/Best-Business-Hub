# Sera Business Hub — Windows `.exe` Build Guide

This Electron desktop project wraps **Sera Business Hub** as a native Windows desktop app installer (`SeraBusinessHub-Setup-1.0.0.exe`) with:
- Dedicated desktop window with Desktop & Start Menu shortcuts
- Secure Electron sandbox (`contextIsolation: true`, `nodeIntegration: false`)
- Support for Google Sign-In popup windows & external links
- Offline retry screen if internet disconnects

## Option 1: Free Automatic Build on GitHub Actions (No Setup Needed)
1. Upload/push this project folder to a GitHub repository (include `.github/workflows/build-windows-exe.yml`).
2. Open the **Actions** tab on GitHub -> select **Build Windows EXE** -> click **Run workflow**.
3. Wait ~2-3 minutes and download **`SeraBusinessHub-Windows-EXE`** (contains `SeraBusinessHub-Setup-1.0.0.exe`).

## Option 2: Build `.exe` Locally on Windows
1. Install Node.js 20 LTS on Windows.
2. Open Command Prompt / PowerShell inside `windows-exe/` and run:
   ```bash
   npm install
   npm run build:exe
   ```
3. Your installer `.exe` will be created inside `windows-exe/dist/`.
