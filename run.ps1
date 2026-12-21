$ErrorActionPreference = 'Stop'
function Run($exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe failed ($LASTEXITCODE)" }
}
function Get-Node($v) {
  $dist = "https://nodejs.org/dist/v$v"
  $name = "node-v$v-win-x64.zip"
  $zip = Join-Path $root $name
  $sums = (Invoke-WebRequest -UseBasicParsing "$dist/SHASUMS256.txt").Content
  $match = [regex]::Match($sums, "(?m)^([0-9a-f]{64})\s+$([regex]::Escape($name))\r?$")
  if (!$match.Success) { throw "No published checksum for $name" }
  Invoke-WebRequest -UseBasicParsing "$dist/$name" -OutFile $zip
  if ((Get-FileHash $zip).Hash -ne $match.Groups[1].Value) { throw "Checksum mismatch: $name" }
  Expand-Archive $zip -DestinationPath $root
  Join-Path $root "node-v$v-win-x64"
}
$root = Join-Path $env:RUNNER_TEMP 'openclaw-229615'
New-Item -ItemType Directory $root | Out-Null
$portable = Get-Node '26.12.1'
$patched = Get-Node '26.15.1'
$node = Join-Path $patched 'node.exe'
$npm = Join-Path $patched 'node_modules\npm\bin\npm-cli.js'
$head = '0d4babc1972a04f164a23fa258297badd5c483a8'
$base = 'b8979b44d148db409682d2918031b52c1e6e6cf4'
$env:PATH = "$patched;$env:PATH"
$env:NODE_OPTIONS = '--max-old-space-size=5120'
$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = '0'
$env:GIT_TERMINAL_PROMPT = '0'
$resident = Join-Path $root 'home\state\git-install'
$releases = Join-Path $resident 'releases'
$src = Join-Path $root 'source'
New-Item -ItemType Directory $releases -Force | Out-Null
Run git @('init',$src)
Push-Location $src
Run git @('remote','add','origin','https://github.com/jason-allen-oneal/openclaw.git')
Run git @('fetch','--no-tags','--depth=2','origin',$head)
if ((git rev-parse "$head^").Trim() -ne $base) { throw 'Reviewed head parent differs from comparison base' }
foreach ($pair in @(@('base',$base),@('head',$head))) {
  $dest = Join-Path $releases "$($pair[0])\openclaw"
  New-Item -ItemType Directory (Split-Path $dest) -Force | Out-Null
  Run git @('worktree','add','--detach',$dest,$pair[1])
  Push-Location $dest
  Run $node @($npm,'exec','--yes','--package=pnpm@12.15.0','--','pnpm','install','--frozen-lockfile')
  Run $node @('--import','./scripts/tsx.mjs','scripts/build-all.mts','cliStartup')
  Pop-Location
}
Pop-Location
Run (Join-Path $portable 'node.exe') @((Join-Path $portable 'node_modules\npm\bin\npm-cli.js'),'install','--global','--prefix',$portable,'--ignore-scripts','--no-audit','--no-fund','openclaw@2026.12.17')
$harness = Join-Path $PSScriptRoot 'verify.mjs'
Run $node @($harness,$root,$portable,$patched,$resident)
