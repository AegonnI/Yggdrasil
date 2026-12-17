param(
    [ValidateRange(1024, 65535)] [int]$Port = 4381,
    [ValidateRange(1024, 65535)] [int]$AdminPort = 4383,
    [switch]$StartServer,
    [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
$yggService = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\Server'))
$yggNode = Join-Path $yggService 'runtime\node.exe'
$yggAccess = Join-Path $PSScriptRoot 'admin-access.json'
if (Test-Path -LiteralPath $yggAccess) {
    try {
        $yggRecord = Get-Content -LiteralPath $yggAccess -Raw | ConvertFrom-Json
        $yggUri = [Uri]$yggRecord.url
        if ($yggRecord.schemaVersion -ne 1 -or $yggUri.Host -ne '127.0.0.1' -or $yggUri.Scheme -ne 'http') { throw 'Invalid administration address' }
        $yggHeaders = @{ Authorization = 'Bearer ' + $yggUri.Fragment.Substring(1) }
        $yggApi = $yggUri.GetLeftPart([UriPartial]::Authority) + '/api/'
        $yggState = Invoke-RestMethod -Uri ($yggApi + 'status') -Headers $yggHeaders -TimeoutSec 2
        if ($StartServer -and $yggState.phase -eq 'stopped') {
            Invoke-RestMethod -Method Post -Uri ($yggApi + 'start') -Headers ($yggHeaders + @{ Origin=$yggUri.GetLeftPart([UriPartial]::Authority) }) -ContentType 'application/json' -Body '{}' -TimeoutSec 5 | Out-Null
        }
        if (!$NoBrowser) { Start-Process $yggUri.AbsoluteUri }
        return
    } catch {
        Write-Verbose 'A previous admin session was not reachable.'
    }
}
$env:YGG_ADMIN_DIR = $PSScriptRoot
$env:YGG_DATA_DIR = Join-Path $yggService 'data'
$env:YGG_PUBLIC_SCRIPT = Join-Path $yggService 'server\public.mjs'
$env:YGG_FFMPEG = Join-Path $yggService 'runtime\ffmpeg.exe'
$env:YGG_PORT = [string]$Port
$env:YGG_ADMIN_PORT = [string]$AdminPort
$yggArgs = @((Join-Path $PSScriptRoot 'server\admin.mjs'))
if ($StartServer) { $yggArgs += '--start' }
if ($NoBrowser) { $yggArgs += '--no-browser' }
& $yggNode @yggArgs
exit $LASTEXITCODE
