# Branche IQ sur le conteneur ci-archiva du homelab (à lancer une fois sur IQ, PowerShell normal).
#   powershell -ExecutionPolicy Bypass -File brancher-iq.ps1 -Code <code affiché par pve>
# Ce que fait le script :
#  1. crée une clé SSH dédiée (~/.ssh/archiva_homelab) et l'inscrit sur le conteneur avec le code ;
#  2. ajoute au dépôt Archiva un remote « homelab » (le conteneur, jamais GitHub) ;
#  3. installe les crochets git post-commit et post-merge : chaque commit des agents part au homelab ;
#  4. installe ~/.archiva-agents/outils/verifs.mjs (lecture des résultats) et ~/.archiva-agents/homelab.json ;
#  5. adapte le kit d'agents (QA, cycle du PDG, brief), avec sauvegarde ;
#  6. envoie la branche de travail et attend une première vérification.
# Retour arrière : -Retirer (enlève remote, crochets et adaptations du kit ; le conteneur reste).
param(
  [string]$Code = "",
  [string]$Hote = "192.168.1.30",
  [string]$Projet = "$env:USERPROFILE\Documents\Archiva",
  [string]$Base = "https://raw.githubusercontent.com/clementlacoste7/hq-archiva/refs/heads/claude/project-thread-6vzomt/homelab",
  [switch]$Retirer
)
$ErrorActionPreference = "Continue"
$racine = Join-Path $env:USERPROFILE ".archiva-agents"
$outils = Join-Path $racine "outils"
New-Item -ItemType Directory -Force $outils | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding $false
function Etape([string]$m) { Write-Host "== $m" -ForegroundColor Cyan }
function Telecharger([string]$rel, [string]$dest) { Invoke-WebRequest -ErrorAction Stop -UseBasicParsing "$Base/$rel" -OutFile $dest }

Set-Location $Projet
$hooks = Join-Path $Projet (git rev-parse --git-common-dir) | Join-Path -ChildPath "hooks"
if (git config core.hooksPath) { $hooks = Join-Path $Projet (git config core.hooksPath) }
$kit = Join-Path $outils "appliquer-kit.mjs"

if ($Retirer) {
  Etape "Retrait"
  git remote remove homelab 2>$null
  foreach ($h in "post-commit", "post-merge") { $f = Join-Path $hooks $h; if ((Test-Path $f) -and (Select-String -Quiet -Path $f -Pattern "homelab")) { Remove-Item $f } }
  if (Test-Path $kit) { node $kit $Projet --retirer }
  Write-Host "IQ n'utilise plus le homelab. Le conteneur reste sur pve (pct stop 110 pour l'arrêter)."
  exit 0
}

Etape "Vérification du conteneur ($Hote)"
try { $null = Invoke-RestMethod -ErrorAction Stop -TimeoutSec 5 "http://${Hote}:8080/etat" } catch { throw "Le conteneur ne répond pas sur http://${Hote}:8080 : lance d'abord le bloc sur pve, et vérifie qu'IQ est bien sur le LAN maison." }

Etape "Clé SSH dédiée"
$ssh = Join-Path $env:USERPROFILE ".ssh"
New-Item -ItemType Directory -Force $ssh | Out-Null
$cle = Join-Path $ssh "archiva_homelab"
if (-not (Test-Path $cle)) { cmd /c "ssh-keygen -t ed25519 -q -N `"`" -C archiva-iq -f `"$cle`"" | Out-Null }
$pub = (Get-Content "$cle.pub" -Raw).Trim()
if ($Code) {
  try { Invoke-RestMethod -ErrorAction Stop -Method Post -TimeoutSec 10 "http://${Hote}:8080/inscription" -ContentType "application/json" -Body (@{ code = $Code; cle = $pub } | ConvertTo-Json) | Out-Null; Write-Host "clé inscrite sur le conteneur" }
  catch { Write-Host "Inscription refusée ($($_.Exception.Message)). Si la clé est déjà inscrite, c'est normal ; sinon redonne le code affiché par pve." -ForegroundColor Yellow }
}
$config = Join-Path $ssh "config"
if (-not ((Test-Path $config) -and (Select-String -Quiet -Path $config -Pattern "^Host archiva-homelab"))) {
  $bloc = "`nHost archiva-homelab`n  HostName $Hote`n  User archiva`n  IdentityFile ~/.ssh/archiva_homelab`n  IdentitiesOnly yes`n  StrictHostKeyChecking accept-new`n  ConnectTimeout 4`n"
  [IO.File]::AppendAllText($config, $bloc, $utf8)
}

Etape "Remote « homelab » et crochets git"
if (git remote | Select-String -Quiet -Pattern "^homelab$") { git remote set-url homelab "archiva-homelab:archiva.git" } else { git remote add homelab "archiva-homelab:archiva.git" }
New-Item -ItemType Directory -Force $hooks | Out-Null
foreach ($h in "post-commit", "post-merge") {
  $f = Join-Path $hooks $h
  if ((Test-Path $f) -and -not (Select-String -Quiet -Path $f -Pattern "homelab")) { Copy-Item $f "$f.avant-homelab" }
  Telecharger "iq/post-commit" $f
  # fins de ligne Unix, sinon sh refuse le script
  [IO.File]::WriteAllText($f, ((Get-Content $f -Raw) -replace "`r`n", "`n"), $utf8)
}

Etape "Outils des agents"
Telecharger "iq/verifs.mjs" (Join-Path $outils "verifs.mjs")
Telecharger "iq/appliquer-kit.mjs" $kit
[IO.File]::WriteAllText((Join-Path $racine "homelab.json"), (@{ url = "http://${Hote}:8080" } | ConvertTo-Json -Compress), $utf8)
node $kit $Projet

Etape "Premier envoi de la branche de travail"
git push -q -f homelab "refs/heads/entreprise:refs/heads/entreprise"
if ($LASTEXITCODE -ne 0) { throw "Envoi vers le homelab impossible : vérifie la clé SSH (ssh archiva-homelab doit répondre « fatal: Interactive git shell is not enabled »)." }
Write-Host "branche entreprise envoyée ; les commits suivants partiront seuls."

Etape "Première vérification (la toute première installe les dépendances : 10 à 20 min)"
$sha = git rev-parse entreprise
node (Join-Path $outils "verifs.mjs") --commit $sha --attendre 40
Write-Host "`nIQ est branché sur le homelab. Les agents l'utiliseront dès leur prochaine mission." -ForegroundColor Green
