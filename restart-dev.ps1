# Quick restart script for Tauri dev server
# Reduces console noise by applying log filtering

Write-Host "🔄 Restarting Tauri dev server with noise reduction..." -ForegroundColor Green

# Kill existing processes
$processes = Get-Process -Name "FilesUP*" -ErrorAction SilentlyContinue
if ($processes) {
    Write-Host "⏹️  Stopping existing FilesUP processes..." -ForegroundColor Yellow
    $processes | Stop-Process -Force
    Start-Sleep -Seconds 2
}

# Kill any remaining cargo/tauri processes
$tauriProcesses = Get-Process -Name "*tauri*", "*cargo*" -ErrorAction SilentlyContinue
if ($tauriProcesses) {
    Write-Host "⏹️  Stopping Tauri/Cargo processes..." -ForegroundColor Yellow
    $tauriProcesses | Stop-Process -Force
    Start-Sleep -Seconds 2
}

Write-Host "🚀 Starting Tauri dev server..." -ForegroundColor Green
Write-Host "💡 Console noise reduction is now active!" -ForegroundColor Cyan
Write-Host "   Use setNoiseReduction(false) in console to disable" -ForegroundColor Gray
Write-Host "   Use showFilters() to see current noise filters" -ForegroundColor Gray

# Start the dev server
pnpm run tauri:dev