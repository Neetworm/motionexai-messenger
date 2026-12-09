param(
    [ValidateSet('CoreOnly','FullStack')]
    [string]$Mode = 'CoreOnly',
    [Parameter(Mandatory=$true)]
    [switch]$Migration14DatabasePromotionApproved
)

# Keeps the verified O-13A application startup intact and makes LiveKit readiness
# an explicit precondition only when meetings/media are required.
$ErrorActionPreference = 'Stop'
$root = 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$composeFile = Join-Path $root 'infra\docker\docker-compose.yml'
$composeEnv = Join-Path $root 'infra\docker\.env'
$coreStartup = Join-Path $root 'Start-MotionexAI-O13A.ps1'

if (-not $Migration14DatabasePromotionApproved) { throw 'Migration-14 startup requires Garvit approval of the isolated database promotion first.' }

foreach ($path in @($composeFile, $composeEnv, $coreStartup)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local file is missing: $path" }
}

if ($Mode -eq 'CoreOnly') {
    Write-Host 'Mode: core-only. Meeting media readiness is not asserted.'
    & $coreStartup
    exit 0
}

$docker = (Get-Command docker.exe -ErrorAction Stop).Source
$engine = & $docker info --format '{{.ServerVersion}}' 2>$null
if ($LASTEXITCODE -ne 0 -or -not $engine) { throw 'Docker engine is unavailable; FullStack startup requires a healthy local LiveKit service.' }

# Compose binds LiveKit ports to 127.0.0.1. This starts the existing local
# service and volume configuration; it does not publish media outside the host.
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
& $coreStartup
exit 0
