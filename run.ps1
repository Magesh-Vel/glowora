# Loads .env and starts Glowora FOR DEVELOPMENT. Usage: .\run.ps1
#
# --reload below watches the files and restarts on every save, which is what
# you want while building and never what you want on a server: it costs
# performance, runs a single process, and reloads on any file that changes.
# To run this for real, see "Production mode" in README.md.
Set-Location $PSScriptRoot   # app.main mounts static/ by relative path
Get-Content "$PSScriptRoot\.env" | Where-Object { $_ -match '=' -and $_ -notmatch '^\s*#' } | ForEach-Object {
    $name, $value = $_ -split '=', 2
    Set-Item -Path "env:$($name.Trim())" -Value $value.Trim()
}
& "$PSScriptRoot\venv\Scripts\uvicorn.exe" app.main:app --reload
