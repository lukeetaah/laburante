# Guía Operativa y Respaldo de LABURANTE en Supabase Free

Esta guía documenta la arquitectura real de **LABURANTE** sobre **Supabase Free**, qué elementos están versionados en el repositorio, qué datos requieren respaldo manual local separado y cómo recuperar el servicio en un proyecto de prueba sin contratar planes pagos ni generar tráfico artificial.

> [!IMPORTANT]
> **Verificación de proyecto antes de cualquier comando:**
> - Proyecto **LABURANTE** (producción): `gmctzgrzwagtsnfkdbte`
> - Proyecto **PLANET CLUB** (otro proyecto del propietario): `vsagtdijckpijcmjcgjh`
>
> Usá siempre el target explícito `--remote=gmctzgrzwagtsnfkdbte` para no depender de un enlace local implícito. Además, confirmá que `supabase/config.toml` apunte a `gmctzgrzwagtsnfkdbte`.

---

## 1. Inventario real de infraestructura en el repositorio

### A. Base de datos PostgreSQL
Tablas principales definidas en [database.types.ts](file:///c:/Users/lucas/.gemini/antigravity/scratch/laburante/src/lib/database.types.ts) y migraciones en `supabase/`:
- **Identidad y perfiles:** `profiles`, `skills`, `services`, `contact_methods`, `profile_languages`, `profile_categories`, `categories`, `profile_cards`.
- **Verificación y seguridad:** `whatsapp_verification_requests`, `legal_acceptances`, `account_deletions`, `reports`, `admin_settings`.
- **Operación y mensajería interna:** `job_requests`, `admin_job_request_actions`, `recommendations`, `notifications`, `notification_preferences`, `notification_email_deliveries`, `support_tickets` (y tablas de empresas/oportunidades en migraciones).
- **Migraciones:** el repositorio conserva la estructura en `supabase/schema.sql`, `supabase/migration_*.sql` y `supabase/migrations/*.sql`. **No modifiques migraciones históricas.**

### B. Storage (archivos binarios)
Los archivos reales almacenados en Supabase Storage **NO se incluyen** en un `supabase db dump` (ni siquiera cuando se exportan metadatos). Son objetos binarios almacenados fuera de PostgreSQL.

Buckets utilizados por LABURANTE:
1. `profile-photos` (público): fotos de perfil actuales.
2. `profile-documents` (privado): CVs / currículums actuales.
3. `profile-assets` (privado, legado): fotos y CVs históricos migrados a acceso firmado.
4. `support-attachments` (privado): adjuntos de tickets de soporte.

### C. Edge Functions
Funciones activas en `supabase/functions/`:
- `admin-auth-resend`
- `admin-delete-account`
- `admin-profile-presence`
- `admin-reactivation-campaign`
- `admin-update-user-credentials`
- `admin-user-activity`
- `process-unconfirmed-reminders`
- `send-notification-email`
- `support-upload-attachment`

### D. Secretos y configuración fuera del repositorio
Un dump SQL **tampoco respalda**:
- Secretos de Edge Functions en Supabase (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SITE_URL`, `CRON_SECRET`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `RESEND_ADMIN_FROM_EMAIL`, `RESEND_REPLY_TO`, `EMAIL_MONTHLY_LIMIT`, `EMAIL_DAILY_LIMIT`).
- Configuración de **Supabase Auth**: URLs de redirección (`Site URL`, `Redirect URLs`), plantillas de email y credenciales de proveedores OAuth (Google).
- Configuración de **DNS / Resend** y variables de entorno del hosting frontend (`.env.local` / Vercel: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, etc.).

---

## 2. Riesgos reales de Supabase Free y política de inactividad

En el plan **Supabase Free**:
1. **Pausa por inactividad:** un proyecto sin actividad de API/base de datos durante ~7 días continuos puede ser pausado automáticamente por Supabase.
2. **Sin backups automáticos diarios (PITR):** el plan Free no ofrece Point-in-Time Recovery ni backups descargables desde el Dashboard como en planes pagos.
3. **Política de uso:** **NO** implementes cron jobs, pings artificiales ni funciones keep-alive para simular actividad. LABURANTE debe operar únicamente con su tráfico real.

### Cómo detectar y reactivar si se pausa
- **Señal de advertencia:** Supabase envía un aviso por correo al titular de la cuenta antes de pausar por inactividad, o muestra el estado `Paused` en el Dashboard (`https://supabase.com/dashboard/project/gmctzgrzwagtsnfkdbte`).
- **Reactivación manual:** ingresá al Dashboard de Supabase sobre el proyecto `gmctzgrzwagtsnfkdbte` y hacé clic en **Restore project**. La reactivación suele demorar unos minutos y conserva base de datos, Auth y Storage.

---

## 3. Estrategia de respaldo manual, local y gratuita

### Reglas de seguridad obligatorias
- Guardá **todos** los respaldos **fuera del repositorio Git**, por ejemplo en `%USERPROFILE%\LABURANTE-backups\<fecha-hora>\`.
- **Nunca** sobrescribas un backup anterior (cada ejecución usa una subcarpeta `yyyyMMdd-HHmmss`).
- **Nunca** hagas `git add` ni `git commit` de archivos `.sql`, `.csv`, archivos de Storage ni secretos.
- **Nunca** pases contraseñas por línea de comandos (`--password` / `-p`) ni guardes contraseñas o `service_role` keys en scripts, logs o archivos del repositorio.
- Cifrá la carpeta de respaldo antes de guardarla en un disco externo o nube personal (por ejemplo con **7-Zip AES-256** o **BitLocker**).

### Paso A. Respaldo de PostgreSQL (Supabase CLI v3.4.0+)
El repositorio incluye el script [backup-laburante-free.ps1](file:///c:/Users/lucas/.gemini/antigravity/scratch/laburante/scripts/backup-laburante-free.ps1) para Windows PowerShell.

Comandos oficiales separados según la Supabase CLI (`v3.4.0`) usando el target explícito `--remote=gmctzgrzwagtsnfkdbte`:

```powershell
# 1. Roles personalizados
npx supabase db dump --remote=gmctzgrzwagtsnfkdbte --role-only -f "$env:USERPROFILE\LABURANTE-backups\roles.sql"

# 2. Esquema (tablas, funciones, triggers, RLS de esquemas no administrados)
npx supabase db dump --remote=gmctzgrzwagtsnfkdbte -f "$env:USERPROFILE\LABURANTE-backups\schema.sql"

# 3. Datos (excluyendo tablas internas de vectores de storage si existieran)
npx supabase db dump --remote=gmctzgrzwagtsnfkdbte --data-only --use-copy -x "storage.buckets_vectors" -x "storage.vector_indexes" -f "$env:USERPROFILE\LABURANTE-backups\data.sql"
```

**Notas sobre roles y autenticación:**
- **Si no existen roles personalizados:** `supabase db dump --role-only` ejecuta `pg_dumpall --roles-only` filtrando los roles administrados por Supabase. Cuando no hay roles propios, genera igualmente un archivo no vacío con la cabecera estándar de `pg_dumpall` y sentencias `SET` (sin sentencias `CREATE ROLE`). El script verifica que el archivo exista, no tenga 0 bytes e informa explícitamente si contiene roles propios o solo cabecera.
- **Autenticación segura:** autenticá la CLI previamente con `npx supabase login` (token con permisos `projects_read`, `database_pooling_config_read`, `database_write`), o ingresá la contraseña de forma interactiva cuando la CLI la solicite, o definí `$env:SUPABASE_DB_PASSWORD` temporalmente solo en la sesión actual de PowerShell.

### Paso B. Respaldo de Storage (objetos binarios)
El comando `supabase db dump` **excluye por defecto el esquema `storage` y nunca descarga archivos binarios** (la base solo contiene metadatos en `storage.objects`).

Para preservar los objetos reales de los 4 buckets (`profile-photos`, `profile-documents`, `profile-assets`, `support-attachments`):
1. **Opción recomendada vía Supabase CLI** (requiere `npx supabase login` con token que incluya `api_gateway_keys_read` + `api_gateway_keys_secret_read`):
   ```powershell
   npx supabase storage cp -r --remote=gmctzgrzwagtsnfkdbte ss:///profile-photos "$env:USERPROFILE\LABURANTE-backups\storage\profile-photos"
   npx supabase storage cp -r --remote=gmctzgrzwagtsnfkdbte ss:///profile-documents "$env:USERPROFILE\LABURANTE-backups\storage\profile-documents"
   npx supabase storage cp -r --remote=gmctzgrzwagtsnfkdbte ss:///profile-assets "$env:USERPROFILE\LABURANTE-backups\storage\profile-assets"
   npx supabase storage cp -r --remote=gmctzgrzwagtsnfkdbte ss:///support-attachments "$env:USERPROFILE\LABURANTE-backups\storage\support-attachments"
   ```
2. **Alternativa manual desde Dashboard:** ingresar a **Supabase Dashboard → Storage** en `gmctzgrzwagtsnfkdbte` y descargar los objetos por bucket dentro de la carpeta cifrada externa al repositorio.
3. **Restricción de seguridad:** nunca hardcodear `SUPABASE_SERVICE_ROLE_KEY` en scripts locales ni descargar masivamente archivos privados de usuarios sin propósito operativo autorizado.

### Paso C. Respaldo de Auth (alcance y limitaciones reales)
El comando predeterminado `supabase db dump` **excluye los esquemas administrados `auth` y `storage`**. Por lo tanto, **los usuarios de `auth.users` e `auth.identities` NO quedan respaldados por los dumps convencionales (`schema.sql` / `data.sql`)**.

Qué queda fuera y cómo manejarlo de forma segura:
1. **Datos de cuentas Auth:**
   - Si necesitás un inventario mínimo de recuperación (por ejemplo `id`, `email`, `phone`, `created_at`, `app_metadata`, `user_metadata`), el mecanismo oficial seguro es consultar la **Auth Admin API** (`supabase.auth.admin.listUsers()`) desde un entorno administrativo protegido o inspeccionar desde el Dashboard, **sin exportar contraseñas, hashes, tokens de sesión ni secretos**.
   - Aunque `supabase db dump` admite `--schema auth`, Supabase administra internamente el esquema `auth` (migraciones propias de GoTrue, triggers internos, ownership) y no recomienda restaurarlo directamente como SQL crudo sobre otro proyecto.
2. **Elementos que requieren respaldo/reconstrucción manual (fuera del dump SQL):**
   - Client ID y Client Secret de **Google OAuth**.
   - `Site URL` y `Redirect URLs` en **Authentication → URL Configuration**.
   - Plantillas personalizadas de emails de Auth y configuración SMTP/Resend.
   - Secretos de Edge Functions (`RESEND_API_KEY`, `CRON_SECRET`, `SITE_URL`, etc.) y variables de entorno de Vercel.
   - Si se reconstruye en un proyecto nuevo, las sesiones JWT activas se invalidan y los usuarios con contraseña o OAuth pueden requerir re-autenticación o restablecimiento según el método de migración utilizado.

---

## 4. Cómo ejecutar el DryRun y el primer backup local

1. Abrí PowerShell en la raíz del repositorio (`c:\Users\lucas\.gemini\antigravity\scratch\laburante`).
2. Ejecutá primero el modo simulación (no conecta ni crea archivos):
   ```powershell
   .\scripts\backup-laburante-free.ps1 -DryRun
   ```
3. **Antes del primer backup real** (solo con autorización expresa del propietario):
   - Autenticate con `npx supabase login` (si aún no iniciaste sesión).
   - Ejecutá:
     ```powershell
     .\scripts\backup-laburante-free.ps1
     ```
   - O hacia una ruta personalizada fuera del repositorio:
     ```powershell
     .\scripts\backup-laburante-free.ps1 -OutputRoot "D:\Respaldos\LABURANTE"
     ```
4. Verificá que el script reporte `COMPLETO (3/3 componentes verificados)` y revisá `manifest.txt` en `%USERPROFILE%\LABURANTE-backups\<fecha-hora>\`.
5. Cifrá la carpeta generada (por ejemplo con 7-Zip AES-256) y respaldá aparte los buckets de Storage y la configuración de Auth/secretos.

---

## 5. Procedimiento de restauración (solo en proyecto de prueba) y limitaciones

> [!CAUTION]
> **NUNCA ejecutes una restauración sobre el proyecto de producción (`gmctzgrzwagtsnfkdbte`)** sin una planificación formal de incidente. Cualquier prueba de restauración debe hacerse exclusivamente en un **proyecto separado de prueba**.

### Escenario 1: El proyecto se pausó por inactividad
- Ir al Dashboard de Supabase (`gmctzgrzwagtsnfkdbte`) → **Restore project**. No requiere importar backups.

### Escenario 2: Prueba de restauración o reconstrucción en un proyecto separado de prueba
1. Crear un proyecto de prueba nuevo en Supabase y obtener su `<TEST_REF>` y cadena de conexión en **Project Settings → Database**.
2. Restaurar PostgreSQL en orden estricto (con `psql` sobre la base de prueba):
   - `roles.sql` primero (solo si contiene roles personalizados propios; ignorar/filtrar errores si algún rol administrado ya existe).
   - `schema.sql` (o aplicar las migraciones del repositorio en `supabase/`).
   - `data.sql` al final.
3. Crear manualmente los 4 buckets de Storage (`profile-photos` público; `profile-documents`, `profile-assets` y `support-attachments` privados) con sus políticas RLS y subir los objetos binarios respaldados.
4. Desplegar las 9 Edge Functions (`npx supabase functions deploy <nombre> --project-ref <TEST_REF>`) y cargar los secretos (`npx supabase secrets set --project-ref <TEST_REF> ...`).
5. Reconfigurar **Authentication** (`Site URL`, `Redirect URLs`, Google OAuth y plantillas de email).
6. Configurar las variables de entorno del frontend de prueba (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).

### Limitaciones conocidas
- **Un conjunto de archivos SQL NO equivale a una recuperación integral de LABURANTE:** faltarán los binarios de Storage, los usuarios/configuración de `auth`, los secretos de Edge Functions, la configuración de Vercel/DNS/Resend y las sesiones activas.
- Entre backups manuales, los datos creados después del último respaldo local no son recuperables ante pérdida total.
- Las sesiones JWT activas de los usuarios se invalidan al cambiar de proyecto.
