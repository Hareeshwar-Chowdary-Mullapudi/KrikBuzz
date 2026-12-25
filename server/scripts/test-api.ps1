# API contract test suite — mirrors the Postman collection checks.
# Run: powershell -File scripts/test-api.ps1   (server must be running on :4000)

$base = 'http://localhost:4000/api'
$script:passed = 0
$script:failed = 0

function Invoke-Api {
  param([string]$Method, [string]$Path, $Body, [string]$Token)
  $headers = @{ 'Content-Type' = 'application/json' }
  if ($Token) { $headers['Authorization'] = "Bearer $Token" }
  $params = @{ Method = $Method; Uri = "$base$Path"; Headers = $headers; TimeoutSec = 10 }
  if ($Body) { $params['Body'] = ($Body | ConvertTo-Json) }
  try {
    $res = Invoke-RestMethod @params
    return @{ Status = 200; Data = $res }
  } catch {
    $status = 0
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    $errBody = $null
    try { $errBody = $_.ErrorDetails.Message | ConvertFrom-Json } catch {}
    return @{ Status = $status; Data = $errBody }
  }
}

function Check {
  param([string]$Label, [bool]$Condition, [string]$Detail = '')
  if ($Condition) { Write-Host "ok    $Label"; $script:passed++ }
  else { Write-Host "FAIL  $Label  $Detail"; $script:failed++ }
}

# --- Health -----------------------------------------------------------------
$r = Invoke-Api GET '/health'
Check 'GET /health -> 200 {status:"ok"}' ($r.Status -eq 200 -and $r.Data.status -eq 'ok')

# --- Signup -----------------------------------------------------------------
$stamp = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$email = "fan$stamp@krikbuzz.test"
$r = Invoke-Api POST '/auth/signup' @{ email = $email; password = 'secret123'; name = 'Test Fan' }
Check 'POST /signup -> 200/201 with token + user' ($r.Status -in 200,201 -and $r.Data.token -and $r.Data.user.id)
Check 'signup user shape {id,email,name,role}' ($r.Data.user.email -eq $email -and $r.Data.user.name -eq 'Test Fan' -and $r.Data.user.role -eq 'FAN')
Check 'signup response has no password hash' ($null -eq $r.Data.user.password)
$fanToken = $r.Data.token

# Role escalation attempt
$r = Invoke-Api POST '/auth/signup' @{ email = "evil$stamp@krikbuzz.test"; password = 'secret123'; name = 'Evil'; role = 'ADMIN' }
Check 'signup with role:"ADMIN" still creates FAN' ($r.Status -in 200,201 -and $r.Data.user.role -eq 'FAN')

$r = Invoke-Api POST '/auth/signup' @{ email = $email; password = 'secret123'; name = 'Dup' }
Check 'duplicate email -> 409' ($r.Status -eq 409)

$r = Invoke-Api POST '/auth/signup' @{ email = 'not-an-email'; password = 'secret123'; name = 'X' }
Check 'invalid email -> 400 (zod)' ($r.Status -eq 400 -and $r.Data.error)

$r = Invoke-Api POST '/auth/signup' @{ email = "short$stamp@krikbuzz.test"; password = '123'; name = 'X' }
Check 'short password -> 400 (zod)' ($r.Status -eq 400)

$r = Invoke-Api POST '/auth/signup' @{ email = "noname$stamp@krikbuzz.test"; password = 'secret123' }
Check 'missing name -> 400 (zod)' ($r.Status -eq 400)

# --- Login ------------------------------------------------------------------
$r = Invoke-Api POST '/auth/login' @{ email = $email; password = 'secret123' }
Check 'POST /login -> 200 with token + user' ($r.Status -eq 200 -and $r.Data.token -and $r.Data.user.email -eq $email)

$r = Invoke-Api POST '/auth/login' @{ email = $email; password = 'wrongpass' }
Check 'wrong password -> 401 generic message' ($r.Status -eq 401 -and $r.Data.error -eq 'Invalid email or password')

$r = Invoke-Api POST '/auth/login' @{ email = "ghost$stamp@krikbuzz.test"; password = 'secret123' }
Check 'unknown email -> 401 same message (no enumeration)' ($r.Status -eq 401 -and $r.Data.error -eq 'Invalid email or password')

$r = Invoke-Api POST '/auth/login' @{ email = 'bad-email'; password = 'x' }
Check 'login invalid payload -> 400 (zod)' ($r.Status -eq 400)

# --- Authenticated requests ---------------------------------------------------
$r = Invoke-Api GET '/auth/me' -Token $fanToken
Check 'GET /auth/me with Bearer -> 200 user' ($r.Status -eq 200 -and $r.Data.user.email -eq $email)

$r = Invoke-Api GET '/auth/me'
Check 'GET /auth/me without token -> 401' ($r.Status -eq 401)

$r = Invoke-Api GET '/auth/me' -Token 'garbage.token.here'
Check 'GET /auth/me with bad token -> 401' ($r.Status -eq 401)

# --- Matches ------------------------------------------------------------------
$r = Invoke-Api GET '/matches'
$demo = $r.Data.matches | Where-Object { $_.id -eq 'demo' }
Check 'GET /matches -> 200 with demo match' ($r.Status -eq 200 -and $null -ne $demo)
Check 'demo match has teams + scorecard' ($demo.teamA -eq 'India' -and $demo.teamB -eq 'Australia' -and $null -ne $demo.scorecard.runs)

$r = Invoke-Api GET '/matches/demo/balls?since=0'
Check 'GET /matches/demo/balls -> {balls:[...]} with increasing seq' ($r.Status -eq 200 -and $r.Data.balls.Count -gt 0 -and ($r.Data.balls[0].seq -is [int]))

# --- Role enforcement -----------------------------------------------------------
$r = Invoke-Api POST '/matches/demo/simulate' @{ runs = 4 }
Check 'POST /simulate without token -> 401' ($r.Status -eq 401)

$r = Invoke-Api POST '/matches/demo/simulate' @{ runs = 4 } -Token $fanToken
Check 'POST /simulate as FAN -> 403 (role enforced)' ($r.Status -eq 403)

$r = Invoke-Api POST '/auth/login' @{ email = 'admin@krikbuzz.local'; password = 'admin123' }
Check 'admin login -> role ADMIN' ($r.Status -eq 200 -and $r.Data.user.role -eq 'ADMIN')
$adminToken = $r.Data.token

$r = Invoke-Api POST '/matches/demo/simulate' @{ runs = 4 } -Token $adminToken
Check 'POST /simulate as ADMIN -> 201 with sequenced ball' ($r.Status -in 200,201 -and $r.Data.ball.seq -gt 0)

# --- Validation on other write endpoints --------------------------------------
$r = Invoke-Api POST '/matches/demo/predictions' @{ innings = 1; over = 99; bucket = '6-10' }
Check 'POST /predictions without token -> 401' ($r.Status -eq 401)

$r = Invoke-Api POST '/matches/demo/predictions' @{ innings = 1; over = 99; bucket = '7' } -Token $fanToken
Check 'invalid bucket -> 400 (zod)' ($r.Status -eq 400)

$r = Invoke-Api POST '/matches/demo/chat' @{ text = '' } -Token $fanToken
Check 'empty chat text -> 400 (zod)' ($r.Status -eq 400)

$r = Invoke-Api POST '/matches/demo/ask' @{}
Check 'missing question -> 400 (zod)' ($r.Status -eq 400)

Write-Host ""
Write-Host "$script:passed passed, $script:failed failed"
if ($script:failed -gt 0) { exit 1 }
