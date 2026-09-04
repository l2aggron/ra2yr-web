<#
.SYNOPSIS
    Resume a Claude Code session by itself once the 5-hour usage window rolls over.

.DESCRIPTION
    Long autonomous runs die on the session usage limit. Without a watchdog the run
    stops at 3am and the user finds a dead session in the morning.

    When the limit is hit the CLI appends an entry to the session transcript
    (~/.claude/projects/<encoded-repo>/<session>.jsonl) shaped:

        {"type":"assistant","isApiErrorMessage":true,"error":"rate_limit",
         "apiErrorStatus":429,
         "quotaLimits":{"status":"rejected","resetsAt":1788324000,
                        "rateLimitType":"five_hour",...},
         "message":{"content":[{"type":"text",
                    "text":"You've hit your session limit - resets 8:40am (Asia/Yerevan)"}]}}

    quotaLimits.resetsAt is a unix epoch, so the wake-up needs no clock parsing and
    no timezone reasoning. The human-readable clock face is only a fallback for an
    entry that somehow carries no quotaLimits.

    Two properties are deliberate:

    - External to the session. A Monitor, a cron job or a scheduled wake-up all need
      the session to make an API call in order to act - which is exactly what the
      limit forbids. Only a process outside Claude Code survives the window.
    - It never probes the API. Pinging until a ping succeeds burns the same budget
      the run is waiting for. Reading the transcript costs nothing.

    Detection keys on the structured fields, never on the message text: that text
    also appears in ordinary conversation (this very file quotes it), so a text
    match would fire the watchdog on a session that was never limited.

.PARAMETER SessionId
    The session's transcript uuid (the .jsonl basename under the project dir).
    Defaults to the most recently written transcript for -RepoPath.

.PARAMETER Prompt
    The continuation prompt handed to `claude --resume`. Required. Name the durable
    artefact holding the plan, not the work itself - the plan may move on between
    arming and waking.

.PARAMETER RepoPath
    Working directory for the resumed session. Defaults to the repo this script
    lives in.

.PARAMETER PollSec
    Transcript poll interval while waiting for the limit to be hit. Default 20.

.PARAMETER BufferSec
    Extra wait after the stated reset before resuming. Default 90.

.PARAMETER MaxWatchHours
    Stand down (exit 0, nothing happened) after this long with no limit. Default 8.

.PARAMETER LogPath
    Defaults to $env:TEMP\claude-limit-watchdog\<SessionId>.log.

.PARAMETER DryRun
    Do everything except actually launching `claude --resume`.

.PARAMETER TestResume
    Skip the watch and the sleep and run the resume immediately, then exit.
    The only way to find out whether the resume half works without waiting for a
    real limit - and the half that silently did not work the first time it
    mattered. Point it at an idle session you do not mind waking.

.PARAMETER SimulateMarker
    Feed one transcript line (or a bare marker string) straight into the detector,
    print what it resolved to, and exit. Tests the detector without a limit and
    without an API call.

.EXAMPLE
    powershell -NoProfile -File scripts/limit-watchdog.ps1 `
        -SessionId b395ae43-4b03-4ea4-8340-c3905814a390 `
        -Prompt "Resume the review-automation run from kflow/runs/review-automation/PLAN.md"

.NOTES
    Windows PowerShell 5.1 compatible: no ternary, no ??, no && chaining.
#>
[CmdletBinding()]
param(
    [string] $SessionId,
    [string] $Prompt,
    [string] $RepoPath,
    [int]    $PollSec       = 20,
    [int]    $BufferSec     = 90,
    [double] $MaxWatchHours = 8,
    [string] $LogPath,
    [switch] $DryRun,
    [switch] $TestResume,
    [string] $SimulateMarker
)

$ErrorActionPreference = 'Stop'

# The CLI encodes the project path into a directory name under ~/.claude/projects
# by replacing every non-alphanumeric character with a dash:
# D:\my\repos\a b (c) -> D--my-repos-a-b--c--
# Derived rather than hardcoded so the script survives the repo being moved.
function Get-ProjectDirName {
    param([string] $Path)
    $normalized = ($Path -replace '/', '\').TrimEnd('\')
    return ($normalized -replace '[^A-Za-z0-9]', '-')
}

function Write-Log {
    param([string] $Message)
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
    Write-Host $line
    if ($script:LogFile) {
        Add-Content -Path $script:LogFile -Value $line -Encoding utf8
    }
}

# Fallback only: turn "8:40am" into the next local datetime bearing that clock face.
# Reached when a rate-limit entry carries no quotaLimits.resetsAt.
function Resolve-ClockTime {
    param([string] $Clock, [datetime] $Now)
    $m = [regex]::Match($Clock, '^(?<h>\d{1,2}):(?<m>\d{2})\s*(?<ap>am|pm)$', 'IgnoreCase')
    if (-not $m.Success) { return $null }
    $hour = [int]$m.Groups['h'].Value
    $minute = [int]$m.Groups['m'].Value
    if ($hour -eq 12) { $hour = 0 }
    if ($m.Groups['ap'].Value.ToLowerInvariant() -eq 'pm') { $hour += 12 }
    $reset = $Now.Date.AddHours($hour).AddMinutes($minute)
    if ($reset -le $Now) { $reset = $reset.AddDays(1) }
    return $reset
}

# Scans appended transcript text for a genuine rate-limit entry.
# Returns $null, or an object carrying ResetAt (local datetime), Kind and Source.
function Find-LimitMarker {
    param([string] $Chunk)

    foreach ($line in ($Chunk -split "`n")) {
        $trimmed = $line.Trim()
        if (-not $trimmed.StartsWith('{')) { continue }
        # Cheap pre-filter so JSON parsing only runs on candidate lines.
        if ($trimmed -notmatch '"isApiErrorMessage"\s*:\s*true') { continue }

        $entry = $null
        try {
            $entry = $trimmed | ConvertFrom-Json
        } catch {
            # A partial line caught mid-write; the next poll sees it whole.
            continue
        }
        if (-not $entry.isApiErrorMessage) { continue }

        $isRateLimit = ($entry.error -eq 'rate_limit') -or ($entry.apiErrorStatus -eq 429)
        if (-not $isRateLimit) { continue }

        $quota = $entry.quotaLimits
        if ($quota -and $quota.resetsAt) {
            $resetAt = [System.DateTimeOffset]::FromUnixTimeSeconds([int64]$quota.resetsAt).ToLocalTime().DateTime
            $kind = 'unknown'
            if ($quota.rateLimitType) { $kind = [string]$quota.rateLimitType }
            return [pscustomobject]@{
                ResetAt = $resetAt
                Kind    = $kind
                Source  = 'quotaLimits.resetsAt'
            }
        }

        # No structured reset - fall back to the clock face in the message text.
        $text = ''
        if ($entry.message -and $entry.message.content) {
            foreach ($part in $entry.message.content) {
                if ($part.text) { $text += $part.text + ' ' }
            }
        }
        $m = [regex]::Match($text, 'resets\s+(?<clock>\d{1,2}:\d{2}\s*(?:am|pm))', 'IgnoreCase')
        if ($m.Success) {
            $clock = ($m.Groups['clock'].Value -replace '\s+', '')
            $resetAt = Resolve-ClockTime -Clock $clock -Now (Get-Date)
            if ($resetAt) {
                return [pscustomobject]@{
                    ResetAt = $resetAt
                    Kind    = 'clock-text'
                    Source  = ("message text '" + $clock + "'")
                }
            }
        }

        # A rate limit we could not date at all: back off a flat hour rather than guess.
        return [pscustomobject]@{
            ResetAt = (Get-Date).AddHours(1)
            Kind    = 'undated'
            Source  = 'no reset time in the entry - flat 60 min'
        }
    }
    return $null
}

# ---------------------------------------------------------------- self-test
if ($SimulateMarker) {
    $hit = Find-LimitMarker -Chunk $SimulateMarker
    if (-not $hit) {
        Write-Host 'no limit entry detected'
        exit 1
    }
    Write-Host ('detected: kind={0} source={1} resetAt={2:yyyy-MM-dd HH:mm:ss} in {3:n1} min' -f `
        $hit.Kind, $hit.Source, $hit.ResetAt, ($hit.ResetAt - (Get-Date)).TotalMinutes)
    exit 0
}

# ---------------------------------------------------------------- resolve inputs
if (-not $Prompt) { throw '-Prompt is required (the continuation prompt for the resumed session).' }

if (-not $RepoPath) { $RepoPath = Split-Path -Parent $PSScriptRoot }
if (-not (Test-Path $RepoPath)) { throw "RepoPath does not exist: $RepoPath" }

$projectDir = Join-Path $env:USERPROFILE (Join-Path '.claude\projects' (Get-ProjectDirName -Path $RepoPath))
if (-not (Test-Path $projectDir)) { throw "No transcript directory for $RepoPath (looked in $projectDir)" }

if (-not $SessionId) {
    $newest = Get-ChildItem -Path $projectDir -Filter '*.jsonl' |
              Sort-Object LastWriteTime -Descending |
              Select-Object -First 1
    if (-not $newest) { throw "No .jsonl transcripts in $projectDir" }
    $SessionId = [System.IO.Path]::GetFileNameWithoutExtension($newest.Name)
}

$transcript = Join-Path $projectDir ($SessionId + '.jsonl')
if (-not (Test-Path $transcript)) { throw "Transcript not found: $transcript" }

if (-not $LogPath) {
    $logDir = Join-Path $env:TEMP 'claude-limit-watchdog'
    if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
    $LogPath = Join-Path $logDir ($SessionId + '.log')
}
$script:LogFile = $LogPath

Write-Log '=== limit-watchdog armed ==='
Write-Log ("session    : {0}" -f $SessionId)
Write-Log ("repo       : {0}" -f $RepoPath)
Write-Log ("transcript : {0}" -f $transcript)
Write-Log ("log        : {0}" -f $LogPath)
Write-Log ("poll {0}s, buffer {1}s, stand down after {2}h" -f $PollSec, $BufferSec, $MaxWatchHours)

if ($TestResume) {
    Write-Log 'TEST RESUME - skipping the watch and the sleep'
    $hit = [pscustomobject]@{ ResetAt = (Get-Date); Kind = 'test'; Source = '-TestResume' }
}

# ---------------------------------------------------------------- phase 1: watch
# Only bytes appended from now on count: a marker from an earlier window must not
# fire the watchdog the instant it starts.
$offset   = (Get-Item $transcript).Length
$deadline = (Get-Date).AddHours($MaxWatchHours)

while (-not $hit -and (Get-Date) -lt $deadline) {
    Start-Sleep -Seconds $PollSec

    $len = (Get-Item $transcript).Length
    if ($len -lt $offset) {
        Write-Log 'transcript shrank - re-baselining offset'
        $offset = $len
        continue
    }
    if ($len -eq $offset) { continue }

    # Read-share the file: the CLI is appending to it while we read.
    $stream = [System.IO.File]::Open($transcript, 'Open', 'Read', 'ReadWrite')
    try {
        $null = $stream.Seek($offset, 'Begin')
        $reader = New-Object System.IO.StreamReader($stream)
        $chunk = $reader.ReadToEnd()
    } finally {
        $stream.Dispose()
    }
    $offset = $len

    $hit = Find-LimitMarker -Chunk $chunk
    if ($hit) {
        Write-Log ("LIMIT HIT - type={0}, resets {1:yyyy-MM-dd HH:mm:ss} (via {2})" -f `
            $hit.Kind, $hit.ResetAt, $hit.Source)
        break
    }
}

if (-not $hit) {
    Write-Log ("no limit within {0}h - standing down, nothing to resume" -f $MaxWatchHours)
    exit 0
}

# ---------------------------------------------------------------- phase 2: sleep
$wakeAt  = if ($TestResume) { Get-Date } else { $hit.ResetAt.AddSeconds($BufferSec) }
$waitSec = [int][math]::Max(0, ($wakeAt - (Get-Date)).TotalSeconds)
Write-Log ("sleeping {0:n1} min, waking at {1:yyyy-MM-dd HH:mm:ss}" -f ($waitSec / 60.0), $wakeAt)
Start-Sleep -Seconds $waitSec

# ---------------------------------------------------------------- phase 3: resume
$claude = Get-Command claude -ErrorAction SilentlyContinue
if (-not $claude) {
    Write-Log 'FATAL: claude is not on PATH - cannot resume'
    exit 1
}

if ($DryRun) {
    Write-Log ("DRY RUN - would run: claude --resume {0} -p <prompt>  (cwd {1})" -f $SessionId, $RepoPath)
    exit 0
}

$attempt = 0
while ($attempt -lt 6) {
    $attempt++
    Write-Log ("resume attempt {0}" -f $attempt)
    # Start-Process with all three streams redirected, rather than the call
    # operator. Two things went wrong before, both invisible: `2>&1` on a native
    # exe under $ErrorActionPreference='Stop' becomes a terminating error and
    # killed the script mid-line, and an inherited stdin left `claude` waiting on
    # a console that a detached process does not have - the same command from a
    # shell with a real stdin returns in seconds. NUL as stdin settles it.
    $outFile = [System.IO.Path]::GetTempFileName()
    $errFile = [System.IO.Path]::GetTempFileName()
    # A real empty file, not 'NUL': Start-Process wants a path it can open, and
    # the device name fails the call outright (exit 1, no output at all).
    $inFile  = [System.IO.Path]::GetTempFileName()
    $code = 1
    try {
        $proc = Start-Process -FilePath $claude.Source `
            -ArgumentList @('--resume', $SessionId, '-p', $Prompt) `
            -WorkingDirectory $RepoPath -NoNewWindow -Wait -PassThru `
            -RedirectStandardInput $inFile `
            -RedirectStandardOutput $outFile -RedirectStandardError $errFile
        $code = $proc.ExitCode
    } catch {
        Write-Log ("resume could not be launched: {0}" -f $_.Exception.Message)
    }
    $stdout = (Get-Content -Path $outFile -Raw -ErrorAction SilentlyContinue)
    $stderr = (Get-Content -Path $errFile -Raw -ErrorAction SilentlyContinue)
    Remove-Item -Path $outFile, $errFile, $inFile -Force -ErrorAction SilentlyContinue

    $detail = ''
    if ($stdout) { $detail = $stdout.Trim() }
    if ($stderr) { $detail = ($detail + ' || stderr: ' + $stderr.Trim()).Trim(' |') }
    if (-not $detail) { $detail = '(the CLI said nothing at all)' }
    if ($detail.Length -gt 400) { $detail = $detail.Substring(0, 400) + ' ...' }
    Write-Log ("exit {0}: {1}" -f $code, $detail)
    if ($code -eq 0) {
        Write-Log 'resumed - watchdog done'
        exit 0
    }
    Write-Log 'resume failed - retrying in 10 min'
    Start-Sleep -Seconds 600
}

Write-Log 'FATAL: gave up after 6 resume attempts'
exit 1
