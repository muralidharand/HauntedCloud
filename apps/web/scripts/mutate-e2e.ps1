# End-to-end mutation check: break one rule, run the maze Playwright tests, expect a failure, restore the file.
$muts = @(
  @{ name = 'reveal two corridors away'; file = 'src/game/model/reveal.ts'; from = 'if (c.from === current) out.add(c.to);'; to = 'if (c.from === current) { out.add(c.to); for (const d of maze.corridors.values()) if (d.from === c.to) out.add(d.to); }' },
  @{ name = 'a ward can be entered'; file = 'src/game/model/run.ts'; from = "if (corridor.state === 'warded') return refuse"; to = "if (corridor.state === 'warded' && Date.now() < 0) return refuse" },
  @{ name = 'no cursed key'; file = 'src/game/model/keys.ts'; from = "if (adminKey === null) {"; to = "if (adminKey === null && Date.now() < 0) {" }
)
foreach ($m in $muts) {
  $orig = [IO.File]::ReadAllText((Resolve-Path $m.file))
  if (-not $orig.Contains($m.from)) { Write-Output "NOT FOUND: $($m.name)"; continue }
  [IO.File]::WriteAllText((Resolve-Path $m.file), $orig.Replace($m.from, $m.to))
  try {
    $out = & npx playwright test maze.spec.ts 2>&1 | Out-String
    $built = $out -notmatch 'Failed to type check|webServer was not able to start'
    $caught = $built -and ($out -match '\d+ failed')
  } finally {
    [IO.File]::WriteAllText((Resolve-Path $m.file), $orig)
  }
  Write-Output ("{0}: {1}" -f $m.name, $(if (-not $built) { "BUILD FAILED (not a valid mutation)" } elseif ($caught) { "caught" } else { "SURVIVED" }))
}
