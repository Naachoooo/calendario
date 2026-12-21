# Crea la tarea programada que arranca la app, sin ventana, al iniciar sesión en Windows. No necesita administrador.
# Si la tarea ya existe, no la cambia.
param([string]$Nombre = 'Calendario UPV')
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'No encuentro Node.js. Instálalo y abre otra ventana de PowerShell.'; exit 1 }
if (Get-ScheduledTask -TaskName $Nombre -ErrorAction SilentlyContinue) {
  Write-Host "Ya existe una tarea «$Nombre»: no la he tocado. Si quieres rehacerla, bórrala antes con:"
  Write-Host "  Unregister-ScheduledTask '$Nombre'"
  exit 1
}
$yo = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$tarea = @{
  TaskName  = $Nombre
  Action    = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument '--headless cmd.exe /c .\arrancar.cmd' -WorkingDirectory $PSScriptRoot
  Trigger   = New-ScheduledTaskTrigger -AtLogOn -User $yo
  Principal = New-ScheduledTaskPrincipal -UserId $yo -LogonType Interactive
  Settings  = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
}
Register-ScheduledTask @tarea | Out-Null
Start-ScheduledTask $Nombre
Write-Host "Listo: la app arranca sola al iniciar sesión. Ábrela en http://localhost:3210"
