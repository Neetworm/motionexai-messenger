$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$archive = Join-Path $root 'MotionexAI_O14_Consolidated_Notifications.zip'
$manifestName = 'O14_SOURCE_SHA256SUMS.txt'
$paths = @(
    'apps/api/prisma/schema.prisma',
    'apps/api/prisma/migrations/20261213010000_expand_enterprise_notifications/migration.sql',
    'apps/api/src/__tests__/o12-integration.postgres.test.ts',
    'apps/api/src/announcements/__tests__/database.acceptance.ts',
    'apps/api/src/announcements/announcements.service.ts',
    'apps/api/src/database/test-database.ts',
    'apps/api/src/messaging/__tests__/messaging.postgres.test.ts',
    'apps/api/src/notifications/__tests__/channel-history.test.ts',
    'apps/api/src/notifications/__tests__/enterprise-access.test.ts',
    'apps/api/src/notifications/__tests__/enterprise-policy.test.ts',
    'apps/api/src/notifications/__tests__/enterprise.postgres.test.ts',
    'apps/api/src/notifications/enterprise-access.ts',
    'apps/api/src/notifications/enterprise-intents.ts',
    'apps/api/src/notifications/enterprise-policy.ts',
    'apps/api/src/notifications/notification-intents.ts',
    'apps/api/src/notifications/notifications.service.ts',
    'apps/api/src/notifications/policy.ts',
    'apps/api/src/tasks/tasks.service.ts',
    'apps/web/components/announcements/announcements-workspace.tsx',
    'apps/web/components/notifications/notifications-workspace.tsx',
    'apps/web/components/shell/app-shell.tsx',
    'apps/web/components/tasks/tasks-workspace.tsx',
    'apps/web/lib/__tests__/o13b-navigation.test.ts',
    'apps/web/lib/announcements-api.ts',
    'apps/web/lib/shell-navigation.ts',
    'apps/web/lib/tasks-api.ts',
    'packages/contracts/src/notifications.ts',
    'Start-MotionexAI-O14.ps1',
    'scripts/export-o14-sanitized-source.ps1'
)

$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$stage = Join-Path $tempRoot ('motionexai-o14-export-' + [guid]::NewGuid().ToString('N'))
$resolvedStage = [IO.Path]::GetFullPath($stage)
if (-not $resolvedStage.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Export staging path escaped the system temporary directory.' }
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    foreach ($relative in $paths) {
        $source = Join-Path $root $relative
        if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { throw "Required source is missing: $relative" }
        $destination = Join-Path $stage $relative
        New-Item -ItemType Directory -Force -Path (Split-Path $destination) | Out-Null
        Copy-Item -LiteralPath $source -Destination $destination
    }
    $manifest = foreach ($relative in $paths) {
        $file = Join-Path $stage $relative
        $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
        "$hash  $relative"
    }
    [IO.File]::WriteAllLines((Join-Path $stage $manifestName), [string[]]$manifest, [Text.UTF8Encoding]::new($false))
    if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive -Force }
    Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $archive -CompressionLevel Optimal

    $verify = Join-Path $stage 'verify'
    New-Item -ItemType Directory -Path $verify | Out-Null
    Expand-Archive -LiteralPath $archive -DestinationPath $verify
    foreach ($line in Get-Content -LiteralPath (Join-Path $verify $manifestName)) {
        if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { throw 'Malformed source hash manifest.' }
        $expected = $Matches[1]
        $relative = $Matches[2]
        $file = Join-Path $verify $relative
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Archive source is missing: $relative" }
        $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
        if ($actual -ne $expected) { throw "Archive source hash mismatch: $relative" }
    }
    Copy-Item -LiteralPath (Join-Path $stage $manifestName) -Destination (Join-Path $root $manifestName) -Force
    Write-Host "Created and verified $archive with $($paths.Count) source files."
} finally {
    $resolvedCleanup = [IO.Path]::GetFullPath($stage)
    if ($resolvedCleanup.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolvedCleanup -Leaf).StartsWith('motionexai-o14-export-')) {
        Remove-Item -LiteralPath $resolvedCleanup -Recurse -Force -ErrorAction SilentlyContinue
    }
}


