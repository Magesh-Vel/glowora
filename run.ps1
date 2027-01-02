# Loads .env and starts Glowora FOR DEVELOPMENT. Usage: .\run.ps1
#
# --reload below watches the files and restarts on every save, which is what
# you want while building and never what you want on a server: it costs
# performance, runs a single process, and reloads on any file that changes.
# To run this for real, see "Production mode" in README.md.
#
# This runs from glowora-backend, because that is the folder that has to be on
# sys.path for "app.main" to import: "glowora-backend" cannot be part of the
# module path itself, as a hyphen is not legal in a Python name. Where the
# frontend lives is worked out from __file__ in glowora-backend/app/main.py,
# not from the
# working directory, so only the import depends on this.
$backend = Join-Path $PSScriptRoot "glowora-backend"
Set-Location $backend
Get-Content "$backend\.env" | Where-Object { $_ -match '=' -and $_ -notmatch '^\s*#' } | ForEach-Object {
    $name, $value = $_ -split '=', 2
    Set-Item -Path "env:$($name.Trim())" -Value $value.Trim()
}
& "$PSScriptRoot\venv\Scripts\uvicorn.exe" app.main:app --reload
