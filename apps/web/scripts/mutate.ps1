param([string]$Dir = "src/game", [string]$MutFile = "scripts/mutations.json")
# Mutation check: apply each textual mutation once, run the tests, expect a failure, then restore the file.
$muts = Get-Content $MutFile -Raw | ConvertFrom-Json
foreach ($m in $muts) {
  $orig = [IO.File]::ReadAllText((Resolve-Path $m.file))
  if (-not $orig.Contains($m.from)) { Write-Output "NOT FOUND: $($m.name)"; continue }
  [IO.File]::WriteAllText((Resolve-Path $m.file), $orig.Replace($m.from, $m.to))
  try {
    $out = & npx vitest run $Dir 2>&1 | Out-String
    $caught = $out -match "failed"
  } finally {
    [IO.File]::WriteAllText((Resolve-Path $m.file), $orig)
  }
  Write-Output ("{0}: {1}" -f $m.name, $(if ($caught) { "caught" } else { "SURVIVED" }))
}
