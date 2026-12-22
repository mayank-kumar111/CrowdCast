$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & node scripts/test-all.mjs
    $result = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $result
