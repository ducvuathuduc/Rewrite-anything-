<#
.SYNOPSIS
  Create a task worktree for the Twinport spec (polyglot-parity-toolkit, task 1.1).

.DESCRIPTION
  Creates ..\gg-wt\<task-id> (next to the main checkout) on a new branch
  tw/<task-id>, branched from the current feat/twinport head. Refuses if the
  path or the branch already exists. Prints `git worktree list` at the end.
  Works from the main checkout or from any of its worktrees.

.EXAMPLE
  powershell -File scripts\wt.ps1 2.1
#>
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string]$TaskId
)

$BaseBranch = 'feat/twinport'

function Fail([string]$Message) {
  [Console]::Error.WriteLine("wt.ps1: $Message")
  exit 1
}

if ($TaskId -notmatch '^[A-Za-z0-9][A-Za-z0-9._-]*$' -or $TaskId -match '\.\.' -or $TaskId.EndsWith('.') -or $TaskId.EndsWith('.lock')) {
  Fail "invalid task id '$TaskId' (use letters, digits, '.', '_', '-'; e.g. 2.1)"
}

$Branch = "tw/$TaskId"
git check-ref-format --branch $Branch *> $null
if ($LASTEXITCODE -ne 0) { Fail "'$Branch' is not a valid branch name" }

# The common git dir is the main checkout's .git, even when run from a worktree.
$CommonDir = git rev-parse --path-format=absolute --git-common-dir
if ($LASTEXITCODE -ne 0 -or -not $CommonDir) { Fail 'not inside a git repository' }
$MainCheckout = Split-Path -Parent ($CommonDir.Trim())
$WtRoot = Join-Path (Split-Path -Parent $MainCheckout) 'gg-wt'
$WtPath = Join-Path $WtRoot $TaskId

if (Test-Path -LiteralPath $WtPath) { Fail "path already exists: $WtPath" }

git show-ref --verify --quiet "refs/heads/$Branch"
if ($LASTEXITCODE -eq 0) { Fail "branch already exists: $Branch" }

$BaseSha = git rev-parse --verify --quiet "refs/heads/$BaseBranch"
if ($LASTEXITCODE -ne 0 -or -not $BaseSha) { Fail "base branch not found: $BaseBranch" }
$BaseSha = $BaseSha.Trim()

if (-not (Test-Path -LiteralPath $WtRoot)) {
  New-Item -ItemType Directory -Path $WtRoot | Out-Null
}

git worktree add -b $Branch $WtPath $BaseSha
if ($LASTEXITCODE -ne 0) { Fail "git worktree add failed for $WtPath" }

Write-Output "wt.ps1: created $WtPath on $Branch from $BaseBranch ($($BaseSha.Substring(0, 7)))"

# vendor/date-fns is gitignored, so a fresh worktree lacks it and its tests fail.
# Point the worktree at the main checkout's copy with a directory junction.
$VendorSrc = Join-Path $MainCheckout 'vendor\date-fns'
$VendorDst = Join-Path $WtPath 'vendor\date-fns'
if (-not (Test-Path -LiteralPath $VendorSrc)) {
  [Console]::Error.WriteLine("wt.ps1: warning: $VendorSrc not found; no junction created")
} elseif (Test-Path -LiteralPath $VendorDst) {
  Write-Output "wt.ps1: $VendorDst already exists; junction not needed"
} else {
  $VendorParent = Split-Path -Parent $VendorDst
  if (-not (Test-Path -LiteralPath $VendorParent)) {
    New-Item -ItemType Directory -Path $VendorParent | Out-Null
  }
  cmd /c mklink /J "`"$VendorDst`"" "`"$VendorSrc`"" | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "mklink /J failed for $VendorDst" }
  Write-Output "wt.ps1: linked $VendorDst -> $VendorSrc (directory junction)"
}

git worktree list
