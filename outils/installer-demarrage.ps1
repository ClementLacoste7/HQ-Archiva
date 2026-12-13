# Démarre automatiquement l'entreprise d'agents Archiva à l'ouverture de session Windows.
# Installation : powershell -ExecutionPolicy Bypass -File agents\outils\installer-demarrage.ps1
# Retrait      : powershell -ExecutionPolicy Bypass -File agents\outils\installer-demarrage.ps1 -Retirer
# La tâche tourne avec ton compte (Claude Code a besoin de ta connexion), à l'ouverture de session.
# Si Windows redémarre seul (mises à jour), la boucle repart dès que la session est ouverte.
# La boucle a un verrou : la tâche ne crée jamais de doublon si une boucle tourne déjà.
param(
  [string]$Projet = "C:\Users\cleme\Documents\Archiva",
  [switch]$Retirer
)
$nom = "Archiva - Entreprise d'agents"
if ($Retirer) {
  Unregister-ScheduledTask -TaskName $nom -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Démarrage automatique retiré."
  exit 0
}
$script = Join-Path $Projet "agents\outils\lancer-entreprise.ps1"
if (-not (Test-Path $script)) { Write-Error "Script introuvable : $script"; exit 1 }
# Sous Windows 11, une console lancée par le planificateur reste suspendue en attendant Windows Terminal :
# on passe par conhost.exe (console classique) pour que PowerShell démarre vraiment.
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -WorkingDirectory $Projet `
  -Argument "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Minimized -File `"$script`""
$declencheur = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$declencheur.Delay = "PT1M"   # laisse le réseau démarrer
$reglages = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 5) `
  -MultipleInstances IgnoreNew -StartWhenAvailable
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $nom -Action $action -Trigger $declencheur -Settings $reglages -Principal $principal `
  -Description "Boucle de l'entreprise d'agents Archiva et relais du QG (agents\outils\lancer-entreprise.ps1)." -Force | Out-Null
Write-Host "Démarrage automatique installé : « $nom » se lance à chaque ouverture de session."
