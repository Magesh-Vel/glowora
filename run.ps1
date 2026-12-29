# Loads .env and starts Glowora. Usage: .\run.ps1
Set-Location $PSScriptRoot   # app.main mounts static/ by relative path
Get-Content "$PSScriptRoot\.env" | Where-Object { $_ -match '=' -and $_ -notmatch '^\s*#' } | ForEach-Object {
    $name, $value = $_ -split '=', 2
    Set-Item -Path "env:$($name.Trim())" -Value $value.Trim()
}
& "$PSScriptRoot\venv\Scripts\uvicorn.exe" app.main:app --reload
