<#
.SYNOPSIS
  Respaldo local manual y gratuito de PostgreSQL para LABURANTE (Supabase Free).

.DESCRIPTION
  Exporta roles personalizados, esquema y datos desde el proyecto remoto explícito
  de LABURANTE (gmctzgrzwagtsnfkdbte) hacia una carpeta local fuera del repositorio Git.
  No incluye secretos ni contraseñas en código, logs ni argumentos.

  Compatible con Supabase CLI v3.4.0+ (--remote=gmctzgrzwagtsnfkdbte).
  Nota: `supabase db dump` excluye por defecto los esquemas administrados `auth` y `storage`,
  y los archivos binarios de Storage deben respaldarse por separado.

.PARAMETER OutputRoot
  Carpeta destino fuera del repositorio Git. Por defecto: "$env:USERPROFILE\LABURANTE-backups".

.PARAMETER DryRun
  Verifica requisitos, versión de CLI, proyecto destino y rutas, y muestra los comandos
  previstos sin conectarse a Supabase ni crear archivos de respaldo.
#>
[CmdletBinding()]
param(
  [string]$OutputRoot = (Join-Path $env:USERPROFILE 'LABURANTE-backups'),
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$ExpectedProjectRef = 'gmctzgrzwagtsnfkdbte'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path

function Get-SupabaseCliVersion {
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    # Intentar primero con caché offline para no hacer red innecesaria; si falla, consultar npx normal.
    $versionOutput = & npx --offline supabase --version 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $versionOutput) {
      $versionOutput = & npx supabase --version 2>$null
    }
    if ($LASTEXITCODE -ne 0 -or -not $versionOutput) {
      return $null
    }
    return ($versionOutput | Select-Object -Last 1).ToString().Trim()
  }
  finally {
    $ErrorActionPreference = $prevPref
  }
}

function Test-DumpFile {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Label
  )
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "Verificación fallida [$Label]: no se generó el archivo esperado '$Path'."
  }
  $item = Get-Item -LiteralPath $Path
  if ($item.Length -le 0) {
    throw "Verificación fallida [$Label]: el archivo '$Path' está vacío (0 bytes)."
  }
  return $item.Length
}

# 1. Verificar que estamos en el proyecto LABURANTE correcto (nunca PLANET CLUB)
$ConfigTomlPath = Join-Path $RepoRoot 'supabase\config.toml'
$ProjectRefPath = Join-Path $RepoRoot 'supabase\.temp\project-ref'

if (-not (Test-Path -LiteralPath $ConfigTomlPath -PathType Leaf)) {
  throw "No se encontró supabase\config.toml en $RepoRoot."
}

$ConfigContent = Get-Content -Path $ConfigTomlPath -Raw
if ($ConfigContent -notmatch "project_id\s*=\s*`"$ExpectedProjectRef`"") {
  throw "Abortado por seguridad: supabase\config.toml no apunta al proyecto LABURANTE ($ExpectedProjectRef)."
}

if (Test-Path -LiteralPath $ProjectRefPath -PathType Leaf) {
  $LinkedRef = (Get-Content -Path $ProjectRefPath -Raw).Trim()
  if ($LinkedRef -ne $ExpectedProjectRef) {
    throw "Abortado por seguridad: supabase\.temp\project-ref ($LinkedRef) no coincide con $ExpectedProjectRef."
  }
}

# 2. Verificar que la carpeta destino esté FUERA del repositorio Git
$ResolvedOutputRoot = [System.IO.Path]::GetFullPath($OutputRoot)
$NormalizedRepoRoot = [System.IO.Path]::GetFullPath($RepoRoot).TrimEnd('\') + '\'
if ($ResolvedOutputRoot.StartsWith($NormalizedRepoRoot, [System.StringComparison]::OrdinalIgnoreCase) -or
    $ResolvedOutputRoot.TrimEnd('\') -eq $NormalizedRepoRoot.TrimEnd('\')) {
  throw "Abortado por seguridad: la carpeta de backup ($ResolvedOutputRoot) debe estar FUERA del repositorio Git ($RepoRoot)."
}

$OutputDriveRoot = [System.IO.Path]::GetPathRoot($ResolvedOutputRoot)
if (-not $OutputDriveRoot -or -not (Test-Path -LiteralPath $OutputDriveRoot)) {
  throw "La unidad o raíz de destino '$OutputDriveRoot' no existe o no es accesible."
}

# 3. Verificar requisitos de herramientas (Node / npx / Supabase CLI)
$NpxCmd = Get-Command npx -ErrorAction SilentlyContinue
if (-not $NpxCmd) {
  throw "No se encontró 'npx' en PATH. Instalá Node.js antes de ejecutar este respaldo."
}

$CliVersion = Get-SupabaseCliVersion
if (-not $CliVersion) {
  throw "No se pudo verificar la versión de Supabase CLI mediante 'npx supabase --version'."
}

$Timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$TargetDir = Join-Path $ResolvedOutputRoot $Timestamp
if (Test-Path -LiteralPath $TargetDir) {
  throw "Abortado para evitar sobrescritura: la carpeta destino '$TargetDir' ya existe."
}

$RolesFile = Join-Path $TargetDir 'roles.sql'
$SchemaFile = Join-Path $TargetDir 'schema.sql'
$DataFile = Join-Path $TargetDir 'data.sql'
$ManifestFile = Join-Path $TargetDir 'BACKUP-MANIFEST.txt'

$RemoteFlag = "--remote=$ExpectedProjectRef"
$CmdRoles = "npx supabase db dump $RemoteFlag --role-only -f `"$RolesFile`""
$CmdSchema = "npx supabase db dump $RemoteFlag -f `"$SchemaFile`""
$CmdData = "npx supabase db dump $RemoteFlag --data-only --use-copy -x `"storage.buckets_vectors`" -x `"storage.vector_indexes`" -f `"$DataFile`""

Write-Host "Proyecto destino verificado: LABURANTE ($ExpectedProjectRef)" -ForegroundColor Cyan
Write-Host "Supabase CLI detectada:      v$CliVersion" -ForegroundColor Cyan
Write-Host "Carpeta raíz de respaldos:   $ResolvedOutputRoot" -ForegroundColor Cyan
Write-Host "Carpeta de esta ejecución:   $TargetDir" -ForegroundColor Cyan

if ($DryRun) {
  Write-Host "`n[DRY-RUN] Verificación completada. No se conectó a Supabase ni se crearon archivos." -ForegroundColor Yellow
  Write-Host "Comandos previstos:" -ForegroundColor Yellow
  Write-Host "  1) Roles:   $CmdRoles"
  Write-Host "  2) Esquema: $CmdSchema"
  Write-Host "  3) Datos:   $CmdData"
  Write-Host "`nNotas operativas:" -ForegroundColor Yellow
  Write-Host "  - Autenticación segura: usar 'npx supabase login' previo o definir `$env:SUPABASE_DB_PASSWORD en la sesión actual (nunca pasar contraseñas en código ni argumentos)."
  Write-Host "  - Exclusiones por defecto de db dump: esquemas administrados 'auth' y 'storage', y archivos binarios de Storage."
  Write-Host "  - Buckets a respaldar aparte: profile-photos, profile-documents, profile-assets, support-attachments."
  exit 0
}

New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

$Results = [ordered]@{
  roles  = @{ status = 'PENDIENTE'; bytes = 0; note = '' }
  schema = @{ status = 'PENDIENTE'; bytes = 0; note = '' }
  data   = @{ status = 'PENDIENTE'; bytes = 0; note = '' }
}

Push-Location $RepoRoot
try {
  Write-Host "`n[1/3] Exportando roles personalizados ($RemoteFlag)..." -ForegroundColor Green
  & npx supabase db dump $RemoteFlag --role-only -f $RolesFile
  if ($LASTEXITCODE -ne 0) {
    $Results.roles.status = "ERROR (código $LASTEXITCODE)"
    throw "Falló la exportación de roles (código $LASTEXITCODE)."
  }
  $rolesBytes = Test-DumpFile -Path $RolesFile -Label 'roles.sql'
  $rolesContent = Get-Content -Path $RolesFile -Raw
  $hasCustomRoles = ($rolesContent -match '(?im)^\s*(CREATE|ALTER)\s+ROLE\b')
  $Results.roles.bytes = $rolesBytes
  $Results.roles.status = 'OK'
  $Results.roles.note = if ($hasCustomRoles) { 'Incluye roles personalizados' } else { 'Sin roles personalizados propios (solo cabecera pg_dumpall)' }

  Write-Host "[2/3] Exportando esquema ($RemoteFlag)..." -ForegroundColor Green
  & npx supabase db dump $RemoteFlag -f $SchemaFile
  if ($LASTEXITCODE -ne 0) {
    $Results.schema.status = "ERROR (código $LASTEXITCODE)"
    throw "Falló la exportación de esquema (código $LASTEXITCODE)."
  }
  $schemaBytes = Test-DumpFile -Path $SchemaFile -Label 'schema.sql'
  $Results.schema.bytes = $schemaBytes
  $Results.schema.status = 'OK'

  Write-Host "[3/3] Exportando datos ($RemoteFlag)..." -ForegroundColor Green
  & npx supabase db dump $RemoteFlag --data-only --use-copy -x "storage.buckets_vectors" -x "storage.vector_indexes" -f $DataFile
  if ($LASTEXITCODE -ne 0) {
    $Results.data.status = "ERROR (código $LASTEXITCODE)"
    throw "Falló la exportación de datos (código $LASTEXITCODE)."
  }
  $dataBytes = Test-DumpFile -Path $DataFile -Label 'data.sql'
  $Results.data.bytes = $dataBytes
  $Results.data.status = 'OK'

  $GitCommit = (& git rev-parse --short HEAD 2>$null)
  if (-not $GitCommit) { $GitCommit = 'desconocido' }

  $rolesHash = (Get-FileHash -Path $RolesFile -Algorithm SHA256).Hash
  $schemaHash = (Get-FileHash -Path $SchemaFile -Algorithm SHA256).Hash
  $dataHash = (Get-FileHash -Path $DataFile -Algorithm SHA256).Hash

  @(
    "Proyecto:     LABURANTE ($ExpectedProjectRef)"
    "CLI version:  $CliVersion"
    "Fecha:        $(Get-Date -Format 'o')"
    "Commit:       $GitCommit"
    "Estado DB:    BACKUP DE BASE DE DATOS COMPLETO (3/3 componentes verificados)"
    ""
    "ARCHIVOS SQL GENERADOS:"
    "- roles.sql:  $($Results.roles.bytes) bytes | SHA-256: $rolesHash | $($Results.roles.note)"
    "- schema.sql: $($Results.schema.bytes) bytes | SHA-256: $schemaHash"
    "- data.sql:   $($Results.data.bytes) bytes | SHA-256: $dataHash"
    ""
    "NO INCLUIDO EN ESTE DUMP SQL (requiere respaldo separado):"
    "- Esquemas administrados excluidos por defecto por supabase db dump: auth y storage"
    "- Objetos binarios de Storage: profile-photos, profile-documents, profile-assets, support-attachments"
    "- Secretos de Edge Functions y variables de Vercel"
    "- Configuración de Supabase Auth (URLs, plantillas, Google OAuth)"
    ""
    "SEGURIDAD: Cifrar esta carpeta (ej. 7-Zip AES-256) y nunca subirla a Git."
  ) | Set-Content -Path $ManifestFile -Encoding UTF8

  Write-Host "`nRespaldo completado y verificado (3/3) en: $TargetDir" -ForegroundColor Cyan
  Write-Host "  - roles.sql:  $($Results.roles.bytes) bytes ($($Results.roles.note))"
  Write-Host "  - schema.sql: $($Results.schema.bytes) bytes"
  Write-Host "  - data.sql:   $($Results.data.bytes) bytes"
  Write-Host "Recordá cifrar esta carpeta y respaldar Storage, Auth y secretos aparte." -ForegroundColor Yellow
}
catch {
  Write-Host "`nERROR EN RESPALDO — NO SE DECLARÓ ÉXITO:" -ForegroundColor Red
  Write-Host "  roles.sql:  $($Results.roles.status) ($($Results.roles.bytes) bytes)" -ForegroundColor Red
  Write-Host "  schema.sql: $($Results.schema.status) ($($Results.schema.bytes) bytes)" -ForegroundColor Red
  Write-Host "  data.sql:   $($Results.data.status) ($($Results.data.bytes) bytes)" -ForegroundColor Red
  throw
}
finally {
  Pop-Location
}
