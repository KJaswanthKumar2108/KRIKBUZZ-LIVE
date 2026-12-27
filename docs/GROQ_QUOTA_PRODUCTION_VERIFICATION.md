# Groq Quota, Priority Reservation & Companion Production Verification (PowerShell 5.1)

Run these commands in Windows PowerShell 5.1 against `https://krikbuzz-live-api1.onrender.com` after deploying. Do not paste secrets or admin passwords into shared logs.

## 1. Health Endpoint Verification
```powershell
Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/health"
```

## 2. Match Sequence Progression & Live Delivery During Provider Failure
```powershell
$m1 = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo"
Start-Sleep -Seconds 6
$m2 = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo"
[PSCustomObject]@{
  BeforeSeq = $m1.scoreboard.lastSeq
  AfterSeq  = $m2.scoreboard.lastSeq
  Score1    = "$($m1.scoreboard.totalRuns)/$($m1.scoreboard.wickets) ($($m1.scoreboard.overs))"
  Score2    = "$($m2.scoreboard.totalRuns)/$($m2.scoreboard.wickets) ($($m2.scoreboard.overs))"
}
```

## 3. Authenticated Companion Ask (Priority 1)
```powershell
$signup = Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/auth/signup" `
  -ContentType "application/json" `
  -Body (@{ name = "Prod Verifier"; email = "verify-$(Get-Random)@example.com"; password = "VerifyPassword123!" } | ConvertTo-Json)

$fanHeaders = @{ Authorization = "Bearer $($signup.token)" }

Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/ask" `
  -Headers $fanHeaders `
  -ContentType "application/json" `
  -Body '{"question":"Why is this team under pressure?","history":[]}'
```

## 4. Authenticated Companion Summary (Priority 1)
```powershell
Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/summary" `
  -Headers $fanHeaders `
  -ContentType "application/json" `
  -Body '{}'
```

## 5. Read Admin Diagnostics Safely & Verify Redis-Backed Limiter Mode (Check #5 & #6)
```powershell
# Authenticate as your configured admin user locally without echoing credentials
$adminEmail = Read-Host "Admin email"
$adminPass  = Read-Host "Admin password" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($adminPass)
$plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)

$adminLogin = Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{ email = $adminEmail; password = $plainPass } | ConvertTo-Json)
$plainPass = $null

$adminHeaders = @{ Authorization = "Bearer $($adminLogin.token)" }
$diag = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/admin/diagnostics" -Headers $adminHeaders
$diag.ai | ConvertTo-Json -Depth 5
$diag.redis | ConvertTo-Json -Depth 3
```
Verify:
- `ai.coordinator.enforcementMode` is `"redis_distributed"`
- `ai.coordinator.budgets.globalRpmBudget` is `6`, `p1RpmReservation` is `3`
- `ai.coordinator.budgets.globalTpmBudget` is `6000`, `p1TpmReservation` is `3000`

## 6. Verify Routine Commentary Uses Deterministic Fallback (Check #7)
```powershell
$balls = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/balls?since=0"
$balls.balls | Select-Object -Last 10 seq, runsBat, isWicket, commentarySource, commentary | Format-Table -AutoSize
```
Routine deliveries (non-wicket 0/1/2/3 runs) show `commentarySource: fallback` immediately without consuming Groq quota.

## 7. Verify Priority Reservation & 429 Behavior (Check #8 & #9)
```powershell
# Send rapid Companion Ask requests while checking diagnostics counters
1..4 | ForEach-Object {
  try {
    $r = Invoke-RestMethod -Method Post `
      -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/ask" `
      -Headers $fanHeaders `
      -ContentType "application/json" `
      -Body '{"question":"What changed in the last two overs?","history":[]}'
    "Request $_ -> 200 (isAiGenerated=$($r.isAiGenerated))"
  } catch {
    "Request $_ -> HTTP $($_.Exception.Response.StatusCode.value__)"
  }
}
$diagAfter = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/admin/diagnostics" -Headers $adminHeaders
$diagAfter.ai.coordinator.stats | ConvertTo-Json
```
If Groq returns `429` or the 6 RPM budget is exhausted, Companion returns an honest `503` (`ProviderUnavailable`) while `ai.coordinator.circuitOpen` opens for background commentary and `scoreboard.lastSeq` continues advancing.

## 8. Run External Redis Multi-Instance Integration Tests Locally
```powershell
$env:REDIS_URL = Read-Host "External Redis URL (rediss://...)"
npx vitest run tests/integration/redis-multi-instance.test.ts
```
