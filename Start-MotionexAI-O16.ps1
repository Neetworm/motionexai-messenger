param(
    [ValidateSet('CoreOnly','FullStack')]
    [string]$Mode = 'CoreOnly',
    [Parameter(Mandatory=$true)]
    [switch]$Migration16DatabasePromotionApproved
)

# Keeps the verified O-13A application startup intact and makes LiveKit readiness
# an explicit precondition only when meetings/media are required.
$ErrorActionPreference = 'Stop'
$root = 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$runtimeDir = Join-Path $env:LOCALAPPDATA 'MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5'
$runtimePath = Join-Path $runtimeDir 'runtime.json'
$apiEnv = Join-Path $root 'apps\api\.env'
$rootEnv = Join-Path $root '.env'
$webEnv = Join-Path $root 'apps\web\.env.local'
$webBuildId = Join-Path $root 'apps\web\.next\BUILD_ID'
$composeFile = Join-Path $root 'infra\docker\docker-compose.yml'
$composeEnv = Join-Path $root 'infra\docker\.env'
$coreStartup = Join-Path $root 'Start-MotionexAI-O13A.ps1'
$readinessCheck = Join-Path $root 'scripts\check-o16-migration-readiness.cjs'
$expectedDatabase = 'motionexai_demo_o12'

if (-not $Migration16DatabasePromotionApproved) { throw 'Migration-16 startup requires Garvit approval of the specific database promotion first.' }
foreach ($path in @($runtimePath, $webEnv, $webBuildId, $coreStartup, $readinessCheck)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local file is missing: $path" }
}
if (-not (Test-Path -LiteralPath $apiEnv -PathType Leaf) -and -not (Test-Path -LiteralPath $rootEnv -PathType Leaf)) {
    throw 'Protected migration connection configuration is unavailable in the API or root environment file.'
}

# Read protected local config in memory only. Runtime config selects the database;
# the migration connection is rebound to that same database for a read-only ledger check.
$runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
try { $runtimeDatabase = [uri]$runtime.DATABASE_URL } catch { throw 'Protected runtime database configuration is invalid.' }
$webValues = @{}
foreach ($line in Get-Content -LiteralPath $webEnv) {
    if ($line -match '^\s*(NEXT_PUBLIC_[A-Z0-9_]+)\s*=(.*)$') { $webValues[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'") }
}
$requiredWebVariables = @('NEXT_PUBLIC_API_BASE_URL','NEXT_PUBLIC_KEYCLOAK_ISSUER','NEXT_PUBLIC_KEYCLOAK_CLIENT_ID','NEXT_PUBLIC_APP_URL')
$missingWebVariables = @($requiredWebVariables | Where-Object { -not $webValues.ContainsKey($_) -or [string]::IsNullOrWhiteSpace($webValues[$_]) })
if ($missingWebVariables.Count -gt 0) { throw "Frontend configuration is incomplete: $($missingWebVariables -join ', ')." }
if ($webValues.NEXT_PUBLIC_KEYCLOAK_ISSUER.TrimEnd('/') -ne ([string]$runtime.KEYCLOAK_ISSUER).TrimEnd('/') -or
    $webValues.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID -ne [string]$runtime.KEYCLOAK_CLIENT_ID -or
    $webValues.NEXT_PUBLIC_API_BASE_URL.TrimEnd('/') -ne 'http://localhost:3001' -or
    $webValues.NEXT_PUBLIC_APP_URL.TrimEnd('/') -ne 'http://localhost:3000') {
    throw 'Frontend OIDC/API configuration does not match the verified localhost runtime.'
}
if ($webValues.ContainsKey('NEXT_PUBLIC_OIDC_REDIRECT_URI') -and $webValues.NEXT_PUBLIC_OIDC_REDIRECT_URI -ne 'http://localhost:3000/auth/callback') {
    throw 'Frontend OIDC redirect URI does not match the verified localhost callback.'
}
$webConfigTime = (Get-Item -LiteralPath $webEnv).LastWriteTimeUtc
$webBuildTime = (Get-Item -LiteralPath $webBuildId).LastWriteTimeUtc
if ($webBuildTime -lt $webConfigTime) { throw 'The Next.js production build predates the frontend environment; rebuild the web app before startup.' }
$migrationConfig = if (Test-Path -LiteralPath $apiEnv -PathType Leaf) { $apiEnv } else { $rootEnv }
$migrationLine = Get-Content -LiteralPath $migrationConfig | Where-Object { $_ -match '^\s*DATABASE_MIGRATION_URL\s*=' } | Select-Object -First 1
if (-not $migrationLine) { throw 'Protected migration connection configuration is unavailable.' }
$migrationValue = ($migrationLine -split '=', 2)[1].Trim().Trim('"').Trim("'")
try { $migrationDatabase = [uri]$migrationValue } catch { throw 'Protected migration database configuration is invalid.' }
if ($runtimeDatabase.Scheme -notin @('postgres','postgresql') -or $runtimeDatabase.Host -notin @('localhost','127.0.0.1') -or $runtimeDatabase.AbsolutePath.TrimStart('/') -ne $expectedDatabase -or [uri]::UnescapeDataString($runtimeDatabase.UserInfo.Split(':')[0]) -ne 'motionexai_app') {
    throw 'Protected runtime configuration does not identify the expected restricted O-12 demonstration database.'
}
if ($migrationDatabase.Scheme -ne $runtimeDatabase.Scheme -or $runtimeDatabase.Host -notin @('localhost','127.0.0.1') -or $migrationDatabase.Host -notin @('localhost','127.0.0.1') -or $migrationDatabase.Port -ne $runtimeDatabase.Port -or [uri]::UnescapeDataString($migrationDatabase.UserInfo.Split(':')[0]) -ne 'motionexai_migrator') {
    throw 'Protected migration configuration does not identify the matching local migrator connection.'
}
$migrationBuilder = [System.UriBuilder]::new($migrationDatabase)
$migrationBuilder.Host = $runtimeDatabase.Host
$migrationBuilder.Port = $runtimeDatabase.Port
$migrationBuilder.Path = $runtimeDatabase.AbsolutePath
$node = (Get-Command node.exe -ErrorAction Stop).Source
$previous = @{}
try {
    foreach ($entry in @{
        O16_PREFLIGHT_RUNTIME_DATABASE_URL = $runtimeDatabase.AbsoluteUri
        O16_PREFLIGHT_MIGRATION_DATABASE_URL = $migrationBuilder.Uri.AbsoluteUri
        O16_PREFLIGHT_EXPECTED_DATABASE = $expectedDatabase
    }.GetEnumerator()) {
        $previous[$entry.Key] = [Environment]::GetEnvironmentVariable($entry.Key, 'Process')
        [Environment]::SetEnvironmentVariable($entry.Key, [string]$entry.Value, 'Process')
    }
    & $node $readinessCheck
    $preflightExitCode = $LASTEXITCODE
} finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
}
if ($preflightExitCode -ne 0) { throw 'Migration-16 read-only schema preflight failed; application startup was not attempted.' }

function Start-VerifiedO13A {
    $powershell = (Get-Command powershell.exe -ErrorAction Stop).Source
    $childStdout = Join-Path $runtimeDir 'o16-core-startup.stdout.log'
    $childStderr = Join-Path $runtimeDir 'o16-core-startup.stderr.log'
    $child = Start-Process -FilePath $powershell -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File',$coreStartup) -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $childStdout -RedirectStandardError $childStderr
    if ($child.ExitCode -ne 0) {
        Write-Host "O-13A startup failed with exit code $($child.ExitCode)." -ForegroundColor Red
        foreach ($diagnostic in @($childStdout,$childStderr)) {
            if (Test-Path -LiteralPath $diagnostic -PathType Leaf) {
                $tail = Get-Content -LiteralPath $diagnostic -Tail 20 -ErrorAction SilentlyContinue
                if ($tail) { Write-Host ((Split-Path -Leaf $diagnostic) + ': ' + ($tail -join ' | ')) -ForegroundColor Red }
            }
        }
        exit $child.ExitCode
    }
    Write-Host 'PASS: O-13A startup completed successfully.'
}

if ($Mode -eq 'CoreOnly') {
    Write-Host 'Mode: core-only. Meeting media readiness is not asserted.'
    Start-VerifiedO13A
    exit 0
}

$docker = (Get-Command docker.exe -ErrorAction Stop).Source
$engine = & $docker info --format '{{.ServerVersion}}' 2>$null
if ($LASTEXITCODE -ne 0 -or -not $engine) { throw 'Docker engine is unavailable; FullStack startup requires a healthy local LiveKit service.' }

# Compose binds LiveKit ports to 127.0.0.1. This starts the local service and
# volume configuration only after schema readiness; it does not expose media remotely.
& $docker compose --profile livekit --env-file $composeEnv -f $composeFile up -d livekit
if ($LASTEXITCODE -ne 0) { throw 'Could not start the local LiveKit service.' }

$deadline = [DateTime]::UtcNow.AddMinutes(2)
$ready = $false
do {
    $output = & $docker compose --profile livekit --env-file $composeEnv -f $composeFile ps --all --format json livekit 2>$null
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose could not inspect LiveKit readiness.' }
    foreach ($line in $output) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $service = $line | ConvertFrom-Json
        if ($service.Service -eq 'livekit' -and $service.State -eq 'running' -and $service.Health -eq 'healthy') { $ready = $true }
    }
    if (-not $ready) { Start-Sleep -Seconds 3 }
} while (-not $ready -and [DateTime]::UtcNow -lt $deadline)

if (-not $ready) { throw 'LiveKit did not become healthy within two minutes; application startup was not attempted.' }
Write-Host 'PASS: LiveKit is healthy for FullStack startup.'
Start-VerifiedO13A
exit 0


