# Boucle continue de l'entreprise d'agents Archiva, avec gestion des erreurs.
# Lancement : powershell -ExecutionPolicy Bypass -File agents\outils\lancer-entreprise.ps1
# Démarrage automatique avec Windows : agents\outils\installer-demarrage.ps1
# Arrêt : Ctrl+C dans cette fenêtre, bouton « Pause » du QG, ou fichier PAUSE dans %USERPROFILE%\.archiva-agents.
#
# Ce que gère la boucle :
#  - une seule boucle à la fois (verrou), même si la tâche planifiée la relance ;
#  - le relais du QG est surveillé chaque minute et relancé s'il tombe ;
#  - un cycle qui dépasse -DureeMaxCycle minutes est arrêté (avec tous ses sous-processus) ;
#  - chaque échec est classé (connexion Claude expirée, quota, réseau, cycle trop long, inconnu)
#    et affiché sur le QG avec l'action à faire ; l'attente augmente à chaque échec (5, 10, 20, 40, 60 min) ;
#  - l'état de la boucle est écrit dans ~/.archiva-agents/qg/boucle.json (le relais l'envoie au QG).
param(
  [string]$Projet = "C:\Users\cleme\Documents\Archiva",
  [int]$PauseEntreCycles = 2,     # minutes entre deux cycles réussis
  [int]$DureeMaxCycle = 90,       # minutes : au-delà, le cycle est arrêté
  [int[]]$Attentes = @(5, 10, 20, 40, 60),  # minutes d'attente après 1, 2, 3, 4, 5+ échecs de suite
  [string]$Modele = ""            # vide = modèle par défaut de Claude Code ; sinon ex. "opus"
)
$ErrorActionPreference = "Continue"
$base = Join-Path $env:USERPROFILE ".archiva-agents"
$qg = Join-Path $base "qg"
$logs = Join-Path $base "logs"
New-Item -ItemType Directory -Force $logs, (Join-Path $qg "agents") | Out-Null
$journal = Join-Path $logs "boucle.log"
$utf8 = New-Object System.Text.UTF8Encoding $false

function Note([string]$m) {
  $l = "{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $m
  Write-Host $l
  try { [IO.File]::AppendAllText($journal, $l + "`r`n", $utf8) } catch {}
}
function EpochMs { [long]([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) }

# ---------- une seule boucle à la fois ----------
$verrou = New-Object System.Threading.Mutex($false, "Local\ArchivaEntrepriseBoucle")
$acquis = $false
try { $acquis = $verrou.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $acquis = $true }
if (-not $acquis) { Write-Host "Une boucle de l'entreprise tourne déjà sur ce PC : rien à faire."; exit 0 }

# ---------- état publié sur le QG ----------
$etat = [ordered]@{ etat = "demarrage"; cause = ""; message = ""; action = ""; echecs = 0; depuis = (EpochMs); prochain = 0; cycle_debut = 0; dernier_ok = 0; battement = (EpochMs); machine = $env:COMPUTERNAME }
function Publier {
  $etat.battement = EpochMs
  $f = Join-Path $qg "boucle.json"
  try { [IO.File]::WriteAllText("$f.tmp", ($etat | ConvertTo-Json -Compress), $utf8); Move-Item -Force "$f.tmp" $f } catch {}
}
function Etat([string]$e, [string]$cause = "", [string]$message = "", [string]$action = "", [long]$prochain = 0) {
  if ($etat.etat -ne $e -or $etat.cause -ne $cause) { $etat.depuis = EpochMs }
  $etat.etat = $e; $etat.cause = $cause; $etat.message = $message; $etat.action = $action; $etat.prochain = $prochain
  Publier
}
# Statut d'un agent sur le QG (même format que .claude/hooks/qg.mjs)
function Agent([string]$id, [string]$statut, [string]$tache, [string]$action) {
  $f = Join-Path $qg "agents\$id.json"
  $o = @{ statut = $statut; tache = $tache; action = $action; maj = (EpochMs) }
  try { [IO.File]::WriteAllText("$f.tmp", ($o | ConvertTo-Json -Compress), $utf8); Move-Item -Force "$f.tmp" $f } catch {}
}
# Après un cycle interrompu, personne ne doit rester affiché « au travail ».
function LibererAgents([string]$raison) {
  Get-ChildItem (Join-Path $qg "agents") -Filter *.json -ErrorAction SilentlyContinue | ForEach-Object {
    try {
      $o = Get-Content $_.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($o.statut -in @("travaille", "reflechit")) { Agent $_.BaseName "attend" ([string]$o.tache) $raison }
    } catch {}
  }
}

# ---------- relais du QG, surveillé ----------
$relaisJs = Join-Path $Projet "agents\outils\relais.mjs"
$relaisConfigure = (Test-Path (Join-Path $base "relais.json")) -or (Test-Path (Join-Path $Projet ".claude\qg-relais.json"))
$relaisProc = $null
$relaisRelances = 0
function SurveillerRelais {
  if (-not $relaisConfigure -or -not (Test-Path $relaisJs)) { return }
  if ($script:relaisProc -and -not $script:relaisProc.HasExited) { return }
  # Un relais lancé par une boucle précédente tourne peut-être encore : on l'adopte.
  $existant = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*relais.mjs*" } | Select-Object -First 1
  if ($existant) {
    $script:relaisProc = Get-Process -Id $existant.ProcessId -ErrorAction SilentlyContinue
    if ($script:relaisProc) { return }
  }
  if ($script:relaisProc) { $script:relaisRelances++; Note "Le relais du QG s'était arrêté : relance n°$($script:relaisRelances)." }
  $sortie = Join-Path $logs "relais.log"
  $script:relaisProc = Start-Process node -ArgumentList "`"$relaisJs`"" -WorkingDirectory $Projet -WindowStyle Minimized -RedirectStandardError $sortie -PassThru
  if (-not $script:relaisProc) { Note "Impossible de lancer le relais (node est-il installé ?)." }
}

# Attente découpée en minutes : le relais reste surveillé, la pause reste prise en compte, le QG voit la boucle vivante.
function Attendre([int]$minutes) {
  $fin = (Get-Date).AddMinutes($minutes)
  while ((Get-Date) -lt $fin) {
    SurveillerRelais
    Publier
    if (EnPause) { return }
    Start-Sleep -Seconds ([Math]::Min(60, [Math]::Max(1, ($fin - (Get-Date)).TotalSeconds)))
  }
}
function EnPause {
  $cmd = Join-Path $qg "commandes.json"
  $p = $false
  if (Test-Path $cmd) { try { $p = [bool]((Get-Content $cmd -Raw -Encoding UTF8 | ConvertFrom-Json).pause) } catch {} }
  return ($p -or (Test-Path (Join-Path $base "PAUSE")))
}

# ---------- classement des échecs ----------
function Classer([string]$texte, [int]$code, [bool]$tropLong) {
  if ($tropLong) { return @("trop-long", "Le cycle a dépassé $DureeMaxCycle min et a été arrêté.", "Rien à faire : le cycle suivant reprend depuis le tableau. Si ça se répète, regarde le journal du cycle.") }
  $t = $texte.ToLower()
  if ($t -match "/login|not logged in|please log in|invalid api key|oauth token|token (has )?expired|authentication_error|unauthorized|\b401\b|credentials") {
    return @("connexion", "La connexion de Claude Code sur ce PC a expiré.", "Sur IQ, ouvre un terminal, lance « claude » puis « /login ». La boucle reprendra seule au prochain essai.")
  }
  if ($t -match "usage limit|limit reached|rate.?limit|\b429\b|quota|overloaded|\b529\b|too many requests|resets? at") {
    return @("quota", "Limite d'utilisation de Claude atteinte.", "Rien à faire : la boucle réessaie avec une attente qui augmente, jusqu'au renouvellement du quota.")
  }
  if ($t -match "enotfound|econnreset|econnrefused|etimedout|eai_again|getaddrinfo|fetch failed|network|socket hang up|unable to connect") {
    return @("reseau", "Pas de connexion internet sur le PC.", "Vérifie la connexion d'IQ. La boucle réessaie seule.")
  }
  if ($t -match "is not recognized|n'est pas reconnu|command not found") {
    return @("installation", "Claude Code est introuvable sur ce PC.", "Réinstalle Claude Code sur IQ, puis relance la boucle.")
  }
  $derniere = ($texte -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 1)
  if ($derniere.Length -gt 160) { $derniere = $derniere.Substring(0, 160) }
  return @("inconnue", "Le cycle s'est arrêté en erreur (code $code) : $derniere", "Regarde le journal du cycle dans %USERPROFILE%\.archiva-agents\logs.")
}
# Nettoie les secrets éventuels avant de publier un extrait de journal.
function Masquer([string]$s) { return ($s -replace "(sk-ant-|sb_secret_|sb_publishable_|eyJ)[A-Za-z0-9._\-]+", "[masqué]") }

# ---------- lancement d'un cycle avec délai maximum ----------
$claude = (Get-Command claude -ErrorAction SilentlyContinue).Source
# Installation npm : Get-Command renvoie claude.ps1, que cmd.exe ne sait pas lancer ; on prend claude.cmd à côté.
if ($claude -and $claude -like "*.ps1") { $cmdShim = [IO.Path]::ChangeExtension($claude, ".cmd"); if (Test-Path $cmdShim) { $claude = $cmdShim } }
$consigne = "Exécute le skill cycle : un cycle de travail complet de l'entreprise Archiva, en suivant agents/PROTOCOLE.md."
$fichierConsigne = Join-Path $base "consigne-cycle.txt"
[IO.File]::WriteAllText($fichierConsigne, $consigne, $utf8)

function LancerCycle([string]$log) {
  if (-not $claude) { [IO.File]::WriteAllText($log, "claude n'est pas reconnu : introuvable dans le PATH", $utf8); return @{ code = 9009; tropLong = $false } }
  $opts = "-p --agent pdg --permission-mode bypassPermissions"
  if ($Modele) { $opts += " --model $Modele" }
  # La consigne passe par l'entrée standard (UTF-8) pour éviter les soucis d'accents et de guillemets.
  $ligne = "/d /s /c `"`"$claude`" $opts < `"$fichierConsigne`" > `"$log`" 2>&1`""
  $p = Start-Process -FilePath "cmd.exe" -ArgumentList $ligne -WorkingDirectory $Projet -WindowStyle Hidden -PassThru
  $null = $p.Handle   # nécessaire pour lire ExitCode ensuite
  $fin = (Get-Date).AddMinutes($DureeMaxCycle)
  while (-not $p.HasExited) {
    if ((Get-Date) -gt $fin) {
      Note "Cycle trop long (> $DureeMaxCycle min) : arrêt du processus $($p.Id) et de ses sous-processus."
      & taskkill.exe /PID $p.Id /T /F | Out-Null
      Start-Sleep 3
      return @{ code = -1; tropLong = $true }
    }
    SurveillerRelais
    Publier
    Start-Sleep -Seconds 30
  }
  $p.WaitForExit()
  return @{ code = $p.ExitCode; tropLong = $false }
}

# ---------- démarrage ----------
# Pas de mise en veille sur secteur tant que la boucle tourne (à remettre à la main ensuite, voir le guide).
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
Set-Location $Projet
Note "Entreprise Archiva : boucle lancée dans $Projet (cycle max $DureeMaxCycle min)."
SurveillerRelais
Etat "attente" "" "Boucle démarrée" ""

try {
  while ($true) {
    if (EnPause) {
      if ($etat.etat -ne "pause") { Note "Pause demandée." }
      Etat "pause" "" "En pause : aucun nouveau cycle ne démarre." "Bouton « Reprendre » du QG, ou supprime le fichier PAUSE."
      Attendre 1; continue
    }
    $log = Join-Path $logs ("cycle-{0:yyyyMMdd-HHmmss}.log" -f (Get-Date))
    $etat.cycle_debut = EpochMs
    Etat "cycle" "" "Cycle en cours" ""
    Note "Nouveau cycle (journal : $log)"
    $r = LancerCycle $log
    $texte = ""
    if (Test-Path $log) { try { $texte = Get-Content $log -Raw -Encoding UTF8; if ($texte.Length -gt 6000) { $texte = $texte.Substring($texte.Length - 6000) } } catch {} }
    if (-not $r.tropLong -and $r.code -eq 0) {
      if ($etat.echecs -gt 0) { Note "Cycle réussi après $($etat.echecs) échec(s)." } else { Note "Cycle réussi." }
      $etat.echecs = 0; $etat.dernier_ok = EpochMs
      Etat "attente" "" "Cycle terminé, le suivant démarre bientôt" "" ((EpochMs) + $PauseEntreCycles * 60000)
      Attendre $PauseEntreCycles
      continue
    }
    # Échec : on classe, on prévient le QG, on attend de plus en plus longtemps.
    $etat.echecs++
    $c = Classer $texte $r.code $r.tropLong
    $min = $Attentes[[Math]::Min($etat.echecs, $Attentes.Count) - 1]
    if ($r.tropLong) { $min = $PauseEntreCycles }   # un cycle trop long n'est pas une panne : on repart vite
    $msg = Masquer $c[1]
    Note "Échec n°$($etat.echecs) [$($c[0])] : $msg Nouvel essai dans $min min."
    LibererAgents "Cycle interrompu"
    $statutPdg = if ($c[0] -in @("connexion", "installation")) { "bloque" } else { "attend" }
    Agent "pdg" $statutPdg "Boucle en erreur" $msg
    Etat "erreur" $c[0] $msg $c[2] ((EpochMs) + $min * 60000)
    Attendre $min
  }
} finally {
  Etat "arretee" "" "Boucle arrêtée sur le PC" "Relance agents\outils\lancer-entreprise.ps1 sur IQ."
  try { $verrou.ReleaseMutex() } catch {}
  Note "Boucle arrêtée."
}
