# Gemini Primary Provider — Production Verification (PowerShell 5.1)

Run after deploying to `https://krikbuzz-live-api1.onrender.com`. Never echo or paste API keys or admin passwords into shared logs.

## 1. Health & Live Match Progression
```powershell
Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/health"
$m1 = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo"
Start-Sleep -Seconds 5
$m2 = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo"
"$($m1.scoreboard.lastSeq) -> $($m2.scoreboard.lastSeq)"
```

## 2. Companion Ask & Summary (Priority 1)
```powershell
$signup = Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/auth/signup" `
  -ContentType "application/json" `
  -Body (@{ name = "Gemini Verify"; email = "gem-verify-$(Get-Random)@example.com"; password = "VerifyPassword123!" } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($signup.token)" }

Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/ask" `
  -Headers $headers -ContentType "application/json" `
  -Body '{"question":"Why is this team under pressure?","history":[]}'

Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/matches/demo/companion/summary" `
  -Headers $headers -ContentType "application/json" -Body '{}'
```

## 3. Admin Diagnostics (Provider, Model & Separate Quotas)
```powershell
$adminEmail = Read-Host "Admin email"
$adminPass  = Read-Host "Admin password" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($adminPass)
$plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)

$login = Invoke-RestMethod -Method Post `
  -Uri "https://krikbuzz-live-api1.onrender.com/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{ email = $adminEmail; password = $plainPass } | ConvertTo-Json)
$plainPass = $null

$diag = Invoke-RestMethod -Uri "https://krikbuzz-live-api1.onrender.com/api/admin/diagnostics" `
  -Headers @{ Authorization = "Bearer $($login.token)" }
$diag.ai | ConvertTo-Json -Depth 6
```
Verify:
- `primaryProvider: "gemini"`, `fallbackProvider: "groq"`, `activeModel: "gemini-3.8-flash"`
- `providers.gemini.configured: true`
- `redisDistributedEnforcement: true`
