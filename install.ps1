# Proxpanel かんたんインストーラー (Windows PowerShell)
# 使い方: irm https://raw.githubusercontent.com/yuzu-krs/proxpanel/main/install.ps1 | iex

$ErrorActionPreference = "Stop"
$InstallDir = Join-Path $HOME "proxpanel"
$BinPath = Join-Path $InstallDir "proxpanel.exe"
$DataDir = Join-Path $InstallDir "data"

Write-Host ""
Write-Host "====================================================" -ForegroundColor Cyan
Write-Host "  Proxpanel かんたんセットアップ (Windows)" -ForegroundColor Cyan
Write-Host "====================================================" -ForegroundColor Cyan

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# 1. Proxlane CLI の確認・自動インストール
if (-not (Get-Command proxlane -ErrorAction SilentlyContinue)) {
    Write-Host "[1/3] Proxlane CLI をインストールしています..." -ForegroundColor Yellow
    irm https://proxlane.com/install.ps1 | iex
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
} else {
    Write-Host "[1/3] Proxlane CLI 検出済み" -ForegroundColor Green
}

# 2. Java 21+ の確認・自動インストール (Minecraft Java サーバー実行用)
if (-not (Get-Command java -ErrorAction SilentlyContinue)) {
    Write-Host "[2/3] Java が見つからないため、Java 21 (Temurin) を自動インストールします..." -ForegroundColor Yellow
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        winget install --id EclipseAdoptium.Temurin.21.JRE -e --accept-source-agreements --accept-package-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    } else {
        Write-Host "  ※ 自動導入できなかった場合は https://adoptium.net/ja/temurin/releases/?version=21 からインストールしてください。" -ForegroundColor Yellow
    }
} else {
    Write-Host "[2/3] Java 実行環境 検出済み" -ForegroundColor Green
}

# 3. Proxpanel 本体バイナリのダウンロード
Write-Host "[3/3] Proxpanel 最新版をダウンロードしています..." -ForegroundColor Yellow
$RunningProc = Get-Process -Name "proxpanel" -ErrorAction SilentlyContinue
if ($RunningProc) {
    Write-Host "  起動中の Proxpanel を一時停止して更新します..." -ForegroundColor Yellow
    Stop-Process -Name "proxpanel" -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
}
$ReleaseUrl = "https://github.com/yuzu-krs/proxpanel/releases/latest/download/proxpanel-windows-amd64.exe"
Invoke-WebRequest -Uri $ReleaseUrl -OutFile $BinPath

# 起動用バッチファイルとデスクトップショートカットを作成
$BatPath = Join-Path $InstallDir "Proxpanelを起動.bat"
@"
@echo off
cd /d "%~dp0"
proxpanel.exe --listen 127.0.0.1:8080 --data-dir ".\data" --open
pause
"@ | Set-Content -Path $BatPath -Encoding Default

try {
    $DesktopDir = [Environment]::GetFolderPath("Desktop")
    if ($DesktopDir -and (Test-Path $DesktopDir)) {
        $WshShell = New-Object -ComObject WScript.Shell
        $Shortcut = $WshShell.CreateShortcut((Join-Path $DesktopDir "Proxpanel.lnk"))
        $Shortcut.TargetPath = $BinPath
        $Shortcut.Arguments = '--listen 127.0.0.1:8080 --data-dir ".\data" --open'
        $Shortcut.WorkingDirectory = $InstallDir
        $Shortcut.Description = "Proxpanel ゲームサーバー管理パネル"
        $Shortcut.Save()
    }
} catch {}

Write-Host ""
Write-Host "インストールが完了しました！" -ForegroundColor Green
Write-Host "  保存先: $InstallDir"
Write-Host "  初期設定後は Windows サインイン時に Proxpanel が自動起動します。管理画面の「起動設定」で変更できます。"
Write-Host "  管理画面を開くにはデスクトップの「Proxpanel」アイコンをダブルクリックしてください。"
Write-Host ""
Write-Host "Proxpanel を起動してブラウザを開きます..." -ForegroundColor Cyan

Start-Process -FilePath $BinPath -WorkingDirectory $InstallDir -ArgumentList @("--listen", "127.0.0.1:8080", "--data-dir", ".\data", "--open")
