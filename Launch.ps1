$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not (Test-Path -LiteralPath 'node_modules/typescript/bin/tsc')) {
    throw 'Сначала установите Node.js и выполните pnpm install в папке проекта. См. README.md.'
}
& node node_modules/typescript/bin/tsc
if ($LASTEXITCODE -ne 0) { throw 'Сборка не завершилась. См. ошибки выше.' }
& node node_modules/electron/cli.js .
