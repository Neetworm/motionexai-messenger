# Starts the already-built O-12 local pilot from its protected runtime.json.
# It never creates/replaces storage identities, edits databases, or prints config values.
$ErrorActionPreference = 'Stop'
$root = 'E:\0.Enterprise_Comunication_SaaS\motionexai-messenger'
$runtimeDir = Join-Path $env:LOCALAPPDATA 'MotionexAI\o12-fd0ab8dd69cd43f881f2c4a99936dfe5'
$runtimePath = Join-Path $runtimeDir 'runtime.json'
$composeFile = Join-Path $root 'infra\docker\docker-compose.yml'
$composeEnv = Join-Path $root 'infra\docker\.env'
$apiDir = Join-Path $root 'apps\api'
$webDir = Join-Path $root 'apps\web'
$node = (Get-Command node.exe -ErrorAction Stop).Source
$apiProcess = $null
$webProcess = $null

function Get-HttpStatus([string]$Url) {
    try { return [int](Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 4).StatusCode }
    catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }; return 0 }
}

function Invoke-NativeProcess([string]$FilePath, [string[]]$Arguments) {
    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $FilePath
    $startInfo.Arguments = (($Arguments | ForEach-Object { '"' + $_.Replace('"', '\"') + '"' }) -join ' ')
    $startInfo.WorkingDirectory = $root
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    [void]$process.Start()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        $detail = (($stderr + [Environment]::NewLine + $stdout).Trim() -split "`r?`n" | Select-Object -Last 8) -join ' '
        if ([string]::IsNullOrWhiteSpace($detail)) { $detail = 'no command output' }
        throw "Native command '$([IO.Path]::GetFileName($FilePath))' failed with exit code $($process.ExitCode): $detail"
    }
    return [pscustomobject]@{ ExitCode = $process.ExitCode; StdOut = $stdout; StdErr = $stderr }
}

function Wait-ForStatus([string]$Url, [int]$Expected, [System.Diagnostics.Process]$Process, [string]$Name) {
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        if ((Get-HttpStatus $Url) -eq $Expected) { return }
        $Process.Refresh()
        if ($Process.HasExited) { throw "$Name exited during startup; inspect protected startup logs." }
        Start-Sleep -Milliseconds 500
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$Name did not return HTTP $Expected within 45 seconds."
}

try {
    Set-Location -LiteralPath $root
    foreach ($path in @($runtimePath, (Join-Path $apiDir 'dist\main.js'), (Join-Path $webDir 'node_modules\next\dist\bin\next'), (Join-Path $webDir '.next\BUILD_ID'), $composeFile, $composeEnv)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local file is missing: $path" }
    }
    if (-not (Test-Path -LiteralPath $runtimeDir -PathType Container)) { throw 'Protected runtime directory is unavailable.' }

    # Confirm the existing runtime dir accepts protected diagnostics without exposing settings.
    $probePath = Join-Path $runtimeDir ('.o13a-write-check-' + [guid]::NewGuid().ToString('N'))
    [IO.File]::WriteAllText($probePath, 'ok')
    Remove-Item -LiteralPath $probePath -Force

    $occupied = @(3000, 3001) | Where-Object {
        $tcp = New-Object System.Net.Sockets.TcpClient
        try { $tcp.Connect('127.0.0.1', $_); $true } catch { $false } finally { $tcp.Dispose() }
    }
    if ($occupied.Count -gt 0) { throw 'Ports 3000 or 3001 are already occupied. Stop only the known pilot processes before retrying.' }

    $runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
    if ($runtime.FILE_S3_BUCKET -ne 'motionexai-demo-o12-files' -or -not $runtime.FILE_S3_ACCESS_KEY -or -not $runtime.FILE_S3_SECRET_KEY) {
        throw 'Protected runtime configuration does not identify the recovered O-12 private bucket.'
    }
    $database = [uri]$runtime.DATABASE_URL
    if ($database.Scheme -notin @('postgresql','postgres') -or $database.Host -notin @('localhost','127.0.0.1') -or $database.AbsolutePath.TrimStart('/') -ne 'motionexai_demo_o12' -or [uri]::UnescapeDataString($database.UserInfo.Split(':')[0]) -ne 'motionexai_app') {
        throw 'Protected runtime configuration does not identify the O-12 restricted application database.'
    }

    # Recover from a stopped Docker Desktop engine without rebooting Windows.
    $docker = (Get-Command docker.exe -ErrorAction Stop).Source
    $engine = & $docker info --format '{{.ServerVersion}}' 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $engine) {
        $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
        if (-not (Test-Path -LiteralPath $desktop -PathType Leaf)) { throw 'Docker engine is unavailable and Docker Desktop was not found.' }
        if (-not (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) { Start-Process -FilePath $desktop -WindowStyle Hidden | Out-Null }
        $engineDeadline = [DateTime]::UtcNow.AddMinutes(4)
        do {
            Start-Sleep -Seconds 4
            $engine = & $docker info --format '{{.ServerVersion}}' 2>$null
        } while (($LASTEXITCODE -ne 0 -or -not $engine) -and [DateTime]::UtcNow -lt $engineDeadline)
        if ($LASTEXITCODE -ne 0 -or -not $engine) { throw 'Docker engine did not become ready within four minutes.' }
    }

    $requiredServices = @('postgres','keycloak','redis','minio','clamav','mailpit')
    # Start only existing core containers; this never creates or removes volumes.
    $composeArguments = @('compose','--env-file',$composeEnv,'-f',$composeFile,'start') + $requiredServices
    $composeStart = Invoke-NativeProcess $docker $composeArguments

    # Wait until all expected services are healthy before launching the app.
    $healthDeadline = [DateTime]::UtcNow.AddMinutes(7)
    $services = @{}
    do {
        $composeOutput = & $docker compose --env-file $composeEnv -f $composeFile ps --all --format json 2>$null
        if ($LASTEXITCODE -ne 0) { throw 'Docker Compose could not inspect local infrastructure. Confirm Docker Desktop is ready.' }
        $services = @{}
        foreach ($line in $composeOutput) {
            if (-not [string]::IsNullOrWhiteSpace($line)) {
                $item = $line | ConvertFrom-Json
                $services[[string]$item.Service] = $item
            }
        }
        $ready = $true
        foreach ($serviceName in $requiredServices) {
            if (-not $services.ContainsKey($serviceName)) { throw "Docker Compose service is not present: $serviceName" }
            if ($services[$serviceName].State -ne 'running' -or $services[$serviceName].Health -ne 'healthy') { $ready = $false }
        }
        $livekitService = $services['livekit']
        if ($livekitService -and $livekitService.State -eq 'running' -and $livekitService.Health -ne 'healthy') { $ready = $false }
        if (-not $ready) { Start-Sleep -Seconds 5 }
    } while (-not $ready -and [DateTime]::UtcNow -lt $healthDeadline)
    if (-not $ready) { throw 'Docker infrastructure did not become healthy within seven minutes. Inspect with docker compose ps.' }
    Write-Host 'PASS: Docker services healthy; O-12 restricted database and private bucket selected.'

    $environment = @{}
    foreach ($property in $runtime.PSObject.Properties) {
        if ($property.Name -match '^[A-Z][A-Z0-9_]*$' -and $property.Value -is [string]) { $environment[$property.Name] = [string]$property.Value }
    }
    $environment.NODE_ENV = 'production'
    $environment.API_PORT = '3001'
    $environment.ACCESS_TRUSTED_PROXY_CIDRS = ''
    $environment.FILE_S3_ENDPOINT = 'http://127.0.0.1:9000'

    $logApiOut = Join-Path $runtimeDir 'o13a-api.stdout.log'
    $logApiErr = Join-Path $runtimeDir 'o13a-api.stderr.log'
    $logWebOut = Join-Path $runtimeDir 'o13a-web.stdout.log'
    $logWebErr = Join-Path $runtimeDir 'o13a-web.stderr.log'

    # Start compiled NestJS with real process environment inheritance. No shell or env-file quoting.
    $previous = @{}
    try {
        foreach ($key in $environment.Keys) {
            $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
            [Environment]::SetEnvironmentVariable($key, [string]$environment[$key], 'Process')
        }
        $apiProcess = Start-Process -FilePath $node -ArgumentList @('dist/main.js') -WorkingDirectory $apiDir -WindowStyle Hidden -PassThru -RedirectStandardOutput $logApiOut -RedirectStandardError $logApiErr
    } finally {
        foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process') }
    }
    Wait-ForStatus 'http://127.0.0.1:3001/v1/health' 200 $apiProcess 'API'
    Write-Host 'PASS: API health HTTP 200.'
    if ((Get-HttpStatus 'http://127.0.0.1:3001/v1/messaging/conversations') -ne 401) { throw 'Protected API route did not return HTTP 401 without a session.' }
    Write-Host 'PASS: protected API route HTTP 401.'

    $webProcess = Start-Process -FilePath $node -ArgumentList @('node_modules/next/dist/bin/next','start','-p','3000') -WorkingDirectory $webDir -WindowStyle Hidden -PassThru -RedirectStandardOutput $logWebOut -RedirectStandardError $logWebErr
    Wait-ForStatus 'http://127.0.0.1:3000/' 200 $webProcess 'Web application'
    Write-Host 'PASS: web HTTP 200.'
    Write-Host "Startup passed. API PID $($apiProcess.Id); web PID $($webProcess.Id)."
    Write-Host 'Protected diagnostics are under the existing local runtime directory.'
} catch {
    foreach ($process in @($webProcess, $apiProcess)) {
        if ($process) { $process.Refresh(); if (-not $process.HasExited) { Stop-Process -Id $process.Id -ErrorAction SilentlyContinue } }
    }
    Write-Host ('STARTUP FAILED: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'No database, bucket, runtime credential, or Docker volume was changed.'
    exit 1
}
