import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth-store'
import { useProfileStore, type AccountDeletionRecord } from '@/stores/profile-store'
import type { WhatsAppVerificationRequest } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'
import { formatModality } from '@/lib/profile-format'
import { getProfileCompletion } from '@/lib/profile-completion'
import { normalizeSearchText } from '@/lib/search-intent'
import { PROVINCES } from '@/data/provinces'
import { CATEGORIES } from '@/data/categories'
import { saveOperationalSetting, useOperationalSettings } from '@/lib/operational-settings'
import { isProviderProfile, normalizeProfileIntent } from '@/lib/profile-publication'
import { getAuthorizedResumeUrl } from '@/lib/profile-assets'
import { useNotificationStore } from '@/stores/notification-store'
import { addAppBreadcrumb, captureAppError } from '@/lib/sentry'
import * as Sentry from '@sentry/react'
import {
  ShieldAlert,
  Users,
  AlertTriangle,
  CheckCircle,
  Eye,
  Slash,
  RefreshCw,
  Lock,
  ShieldCheck,
  EyeOff,
  Trash2,
  Filter,
  Copy,
  MessageCircle,
  ExternalLink,
  Check,
  XCircle,
  Clock,
  Building2,
  Pencil,
  Save,
  BarChart3,
  TrendingUp,
  KeyRound,
  Mail,
  ClipboardList,
  Archive,
  DollarSign,
  Star,
  X,
  Briefcase,
  Calendar,
  Video,
  Scale,
  MapPinned,
  ArrowLeft,
  Search,
  AlertCircle,
  LifeBuoy,
  Paperclip,
  Send,
} from 'lucide-react'
import { CURRENT_TERMS_VERSION } from '@/lib/constants'
import {
  applySkillUpdate,
  buildAdminProfilePatch,
  buildAdminProfileRpcPayload,
  buildAdminRelationPatches,
  formatAdminProfileSaveError,
  validateAdminProfileEdit,
} from '@/lib/admin-profile-edit'
import { SUPPORT_CATEGORY_LABELS, SUPPORT_STATUS_LABELS } from '@/lib/support'
import { formatProfileLocation } from '@/lib/profile-location'
import { describeLastSignIn, type AdminAuthActivityStatus } from '@/lib/auth-activity'
import { classifyAdminActivityResult } from '@/lib/admin-activity'
import { computeAccountReadiness } from '@/lib/account-readiness'
import { isCurrentAdminLoad, runAdminModule, type AdminModuleResult } from '@/lib/admin-load'
import {
  classifyCardVisibility,
  classifyProfileVisibility,
  describeCardVisibility,
  describeProfileVisibility,
  matchesCardVisibilityFilter,
  matchesLastLoginFilter,
  matchesProfileVisibilityFilter,
  paginateAdminProfiles,
  sortAdminProfiles,
  type AdminCardVisibilityFilter,
  type AdminCardVisibilityStatus,
  type AdminLastLoginFilter,
  type AdminProfilesSort,
  type AdminProfileVisibilityFilter,
  type CardRecordForAdmin,
} from '@/lib/admin-profiles-view'
import ProvincePresenceMap from '@/components/admin/ProvincePresenceMap'
import GrowthCohorts from '@/components/admin/GrowthCohorts'
import {
  classifyAdminRecovery,
  describeAdminRecoveryCategory,
  type AdminAuthAccountRow,
  type AdminRecoveryCategory,
} from '@/lib/admin-recovery'

function isValidPhotoUrl(photo: string): boolean {
  if (typeof photo !== 'string') return false
  const trimmed = photo.trim()
  if (
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  ) {
    return true
  }
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) {
    return true
  }
  return false
}

const REASON_LABELS: Record<string, string> = {
  trabajo_suficiente: 'Ya consiguió suficiente trabajo',
  sin_consultas: 'No recibió consultas o solicitudes',
  mala_experiencia: 'Problema o desacuerdo con cliente',
  problemas_tecnicos: 'Dificultad técnica con la app',
  cambio_datos: 'Creará otro perfil con otros datos',
  otro: 'Otro motivo',
}

// La disponibilidad de la Edge Function debe confirmarse en Supabase antes
// de habilitar una acción destructiva desde el panel.
const ADMIN_ACCOUNT_DELETE_AVAILABLE = true
const ADMIN_MODULE_TIMEOUT_MS = 10000
type RecoveryAudience = 'auth_without_profile' | 'profile_incomplete' | 'inactive_profile'

export default function Admin() {
  const { user, isAdmin, loading: authLoading } = useAuthStore()
  const {
    fetchAccountDeletions,
    fetchPendingWhatsAppVerifications,
    adminApproveWhatsAppVerification,
    adminRejectWhatsAppVerification,
    adminResendUserVerification,
    adminTriggerRemindersBatch,
    adminCleanupAbandonedAccounts,
  } = useProfileStore()

  const [searchParams] = useSearchParams()
  const initialUrlTab = searchParams.get('tab')
  const validTabs = ['analytics', 'recovery', 'engagement', 'presence', 'jobs', 'verifications', 'confirmations', 'support', 'reports', 'profiles', 'companies', 'company_ops', 'reviews', 'deletions', 'audit', 'legal', 'settings'] as const
  type AdminTab = typeof validTabs[number]
  const [activeTab, setActiveTab] = useState<AdminTab | null>(
    validTabs.includes(initialUrlTab as any) ? (initialUrlTab as AdminTab) : null
  )
  const [legalAcceptances, setLegalAcceptances] = useState<any[]>([])
  const [legalFilter, setLegalFilter] = useState<'todos' | 'vigente' | 'anterior' | 'pendiente'>('todos')
  const [legalSearch, setLegalSearch] = useState('')
  const [legalPage, setLegalPage] = useState(1)
  const [profileFilter, setProfileFilter] = useState<'todos' | 'activos' | 'privados' | 'verificados' | 'suspendidos' | 'incompletos'>('todos')
  const [adminFilters, setAdminFilters] = useState({
    query: '', provincia: '', localidad: '', category: '', modalidad: '', disponibilidad: '', accountType: '',
    providerKind: 'todos', verification: 'todos', completion: 'todos', dateFrom: '', dateTo: '',
  })
  const [reports, setReports] = useState<any[]>([])
  const [profiles, setProfiles] = useState<any[]>([])
  const [profilesPage, setProfilesPage] = useState(1)
  const PROFILES_PER_PAGE = 30
  const [recommendations, setRecommendations] = useState<any[]>([])
  const [recStatusFilter, setRecStatusFilter] = useState<'todas' | 'pendientes' | 'visibles' | 'ocultas' | 'caducadas' | 'anonimas'>('todas')
  const [recSearch, setRecSearch] = useState('')
  const [deletions, setDeletions] = useState<AccountDeletionRecord[]>([])
  const [adminAuditEvents, setAdminAuditEvents] = useState<any[]>([])
  const [adminAuditPage, setAdminAuditPage] = useState(1)
  const [adminAuditTotal, setAdminAuditTotal] = useState(0)
  const [waRequests, setWaRequests] = useState<WhatsAppVerificationRequest[]>([])
  const [waSearch, setWaSearch] = useState('')
  const [waStatusFilter, setWaStatusFilter] = useState<'todos' | 'pendiente' | 'aprobado' | 'rechazado'>('todos')
  const [copiedCode, setCopiedCode] = useState<string | null>(null)
  const [unconfirmedRegistrations, setUnconfirmedRegistrations] = useState<any[]>([])
  const [unconfirmedFilter, setUnconfirmedFilter] = useState<'todos' | 'pendiente' | 'recordatorio_1' | 'recordatorio_2' | 'limpieza_programada' | 'excluido_actividad'>('todos')
  const [unconfirmedSearch, setUnconfirmedSearch] = useState('')
  const [unconfirmedSort, setUnconfirmedSort] = useState<'antiguedad_desc' | 'antiguedad_asc'>('antiguedad_desc')
  const [lastLoginFilter, setLastLoginFilter] = useState<AdminLastLoginFilter>('todos')
  const [profileVisibilityFilter, setProfileVisibilityFilter] = useState<AdminProfileVisibilityFilter>('todos')
  const [cardVisibilityFilter, setCardVisibilityFilter] = useState<AdminCardVisibilityFilter>('todos')
  const [profilesSort, setProfilesSort] = useState<AdminProfilesSort>('created_recent')
  const [cleanupSimulating, setCleanupSimulating] = useState(false)
  const [cleanupResults, setCleanupResults] = useState<any[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [editingProfile, setEditingProfile] = useState<any | null>(null)
  const [editingResumeUrl, setEditingResumeUrl] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<any>({})
  const [editReason, setEditReason] = useState('')
  const [editSkillQuery, setEditSkillQuery] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [credentialsOpen, setCredentialsOpen] = useState(false)
  const [credentialsSaving, setCredentialsSaving] = useState(false)
  const [jobRequests, setJobRequests] = useState<any[]>([])
  const [selectedJob, setSelectedJob] = useState<any | null>(null)
  const [jobLoadingId, setJobLoadingId] = useState<string | null>(null)
  const operationalSettings = useOperationalSettings()
  const [settingsForm, setSettingsForm] = useState('')
  const [settingsSaving, setSettingsSaving] = useState(false)
  // Resend cooldowns: userId → remaining seconds (countdown visual, NOT security enforcement)
  const [resendCooldowns, setResendCooldowns] = useState<Record<string, number>>({})
  const [resendLoading, setResendLoading] = useState<Record<string, boolean>>({})
  const [remindersBatchLoading, setRemindersBatchLoading] = useState(false)
  const [remindersBatchResult, setRemindersBatchResult] = useState<{ sent: number; skipped: number; total_candidates: number } | null>(null)
  const [reactivationCampaign, setReactivationCampaign] = useState<any | null>(null)
  const [reactivationCampaignLoading, setReactivationCampaignLoading] = useState(false)
  const [reactivationCampaignSending, setReactivationCampaignSending] = useState(false)
  const [supportTickets, setSupportTickets] = useState<any[]>([])
  const [selectedSupportTicket, setSelectedSupportTicket] = useState<any | null>(null)
  const [supportUserProfile, setSupportUserProfile] = useState<{ name?: string; account_type?: string } | null>(null)
  const [supportMessages, setSupportMessages] = useState<any[]>([])
  const [supportAttachment, setSupportAttachment] = useState<any | null>(null)
  const [supportAttachmentUrl, setSupportAttachmentUrl] = useState<string | null>(null)
  const [supportSearch, setSupportSearch] = useState('')
  const [supportStatusFilter, setSupportStatusFilter] = useState('activos')
  const [supportCategoryFilter, setSupportCategoryFilter] = useState('todas')
  const [supportPage, setSupportPage] = useState(1)
  const [supportTotal, setSupportTotal] = useState(0)
  const [supportReply, setSupportReply] = useState('')
  const [supportRequestCapture, setSupportRequestCapture] = useState(false)
  const [supportSaving, setSupportSaving] = useState(false)
  const [accountToDelete, setAccountToDelete] = useState<any | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [isDeletingAccount, setIsDeletingAccount] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteStage, setDeleteStage] = useState<string | null>(null)
  // Company Operations (solicitudes y entrevistas)
  const [companyOps, setCompanyOps] = useState<{
    inquiries: any[]
    interviews: any[]
  }>({ inquiries: [], interviews: [] })
  const [companyOpsLoading, setCompanyOpsLoading] = useState(false)
  const [companyOpsFilterType, setCompanyOpsFilterType] = useState<'todos' | 'solicitudes' | 'entrevistas'>('todos')
  const [companyOpsFilterStatus, setCompanyOpsFilterStatus] = useState<string>('todos')
  const [companyOpsSearch, setCompanyOpsSearch] = useState<string>('')
  const [editingInterview, setEditingInterview] = useState<any | null>(null)
  const [interviewEditForm, setInterviewEditForm] = useState<{
    scheduled_at: string
    location_or_link: string
    notes: string
    modality: string
    status: string
  }>({ scheduled_at: '', location_or_link: '', notes: '', modality: 'virtual', status: 'propuesta' })
  const [authUsers, setAuthUsers] = useState<AdminAuthAccountRow[]>([])
  const [authUsersLoaded, setAuthUsersLoaded] = useState(false)
  const [recoveryFilter, setRecoveryFilter] = useState<'todos' | AdminRecoveryCategory>('todos')
  const [dashboardError, setDashboardError] = useState<string | null>(null)
  const [dashboardWarning, setDashboardWarning] = useState<string | null>(null)
  const [lastSuccessfulLoadAt, setLastSuccessfulLoadAt] = useState<string | null>(null)
  const loadRequestRef = useRef(0)

  useEffect(() => {
    if (!selectedJob) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedJob(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [selectedJob])

  useEffect(() => {
    setSettingsForm(operationalSettings.officialWhatsApp)
  }, [operationalSettings.officialWhatsApp])

  const loadData = async () => {
    const requestId = ++loadRequestRef.current
    addAppBreadcrumb('admin_data_load_started')
    setLoading(true)
    setDashboardError(null)
    setDashboardWarning(null)
    try {
      const loadWarnings: string[] = []
      const trackModule = async <T,>(module: string, task: () => Promise<T>, timeoutMs = ADMIN_MODULE_TIMEOUT_MS) => {
        addAppBreadcrumb(`admin_module_started:${module}`)
        const result = await runAdminModule(module, task, timeoutMs)
        addAppBreadcrumb(`admin_module_${result.status}:${module}:${result.durationMs}ms`)
        if (result.status !== 'success') {
          captureAppError(result.error, 'admin_module_load', {
            stage: 'postgrest_query',
            module,
            outcome: result.status,
            durationMs: result.durationMs,
          })
        }
        return result
      }
      const queryData = async <T,>(query: PromiseLike<{ data: T; error: any }>) => {
        const result = await query
        if (result.error) throw result.error
        return result.data
      }

      const [reportsPrimary, profilesPrimary] = await Promise.all([
        trackModule('reports', () => queryData<any[]>((supabase.from('reports') as any)
          .select('id, reason, description, status, created_at, profile_id, reporter_id, job_request_id, profiles ( name, slug, status, localidad, provincia )')
          .order('created_at', { ascending: false }))),
        trackModule('profiles', () => queryData<any[]>((supabase.from('profiles') as any)
          .select('id, name, slug, bio, provincia, localidad, zona_trabajo, modalidad, hybrid_presencial_pct, hybrid_remoto_pct, status, intent, disponibilidad, account_type, company_plan, photo_url, resume_url, resume_name, profile_completion_reminder_sent_at, created_at, whatsapp_verified, whatsapp_verified_at, skills(id,name), services(id,title,description,precio_orientativo), contact_methods(id,type,value,is_public), profile_languages(language,level,is_public)')
          .order('created_at', { ascending: false }))),
      ])
      if (!isCurrentAdminLoad(requestId, loadRequestRef.current)) return

      const reportsFallback = reportsPrimary.status === 'success' ? reportsPrimary : await trackModule('reports_fallback', () => queryData<any[]>((supabase.from('reports') as any)
        .select('id, reason, description, status, created_at, profile_id, reporter_id, profiles ( name, slug, status, localidad, provincia )')
        .order('created_at', { ascending: false })))
      const profilesFallback = profilesPrimary.status === 'success' ? profilesPrimary : await trackModule('profiles_fallback', () => queryData<any[]>((supabase.from('profiles') as any)
        .select('id, name, slug, bio, provincia, localidad, zona_trabajo, modalidad, status, disponibilidad, account_type, company_plan, photo_url, resume_url, resume_name, created_at, skills(id,name), services(id,title,description,precio_orientativo), contact_methods(id,type,value,is_public), profile_languages(language,level,is_public)')
        .order('created_at', { ascending: false })))

      const reportsData = reportsFallback.status === 'success' ? reportsFallback.data : null
      const profilesData = profilesFallback.status === 'success' ? profilesFallback.data : null
      const profileSnapshot = profilesData || profiles
      const profileById = new Map(profileSnapshot.map((profile: any) => [profile.id, profile]))
      if (reportsData) {
        setReports(reportsData.map((report: any) => ({
          ...report,
          reporter: report.reporter_id ? profileById.get(report.reporter_id) : null,
        })))
      } else {
        loadWarnings.push('Los reportes no se pudieron actualizar; se conservaron los últimos datos válidos.')
      }
      if (profilesData) {
        // Render the core profile list as soon as its query completes. The
        // Auth, email, card and audit modules continue enriching it below.
        setProfiles(profilesData)
        setLoading(false)
      } else {
        loadWarnings.push('Los perfiles no se pudieron actualizar; se conservaron los últimos datos válidos.')
      }

      // Verification requests are audit records, never a source of profiles.
      // Recreating a profile from a stale local request made deleted accounts reappear.
      const allCombined = [...profileSnapshot]
      const profileIds = allCombined.map((p: any) => p.id).filter(Boolean)
      const reportsByJob = new Map<string, any[]>()
      ;(reportsData || []).forEach((report: any) => {
        if (!report.job_request_id) return
        const linked = reportsByJob.get(report.job_request_id) || []
        linked.push({ ...report, reporter: report.reporter_id ? profileById.get(report.reporter_id) : null })
        reportsByJob.set(report.job_request_id, linked)
      })
      const emailsPromise = trackModule('user_emails', async () => {
        const emailsByProfileId = new Map<string, string>()
        if (profileIds.length === 0) return emailsByProfileId
        const emailsData = await queryData<any[]>((supabase.rpc as any)('admin_get_user_emails', { target_user_ids: profileIds }))
        for (const row of emailsData || []) if (row.profile_id && row.email) emailsByProfileId.set(row.profile_id, row.email)
        return emailsByProfileId
      })
      const authActivityPromise = trackModule('auth_activity', async () => {
        if (profileIds.length === 0) return { available: true, users: {}, failure: null }
        try {
          const result = await supabase.functions.invoke('admin-user-activity', { body: { profile_ids: profileIds } })
          return await classifyAdminActivityResult(result)
        } catch (error) {
          return await classifyAdminActivityResult({ data: null, error })
        }
      })
      const authCreatedAtPromise = trackModule('auth_created_at', async () => {
        if (profileIds.length === 0) return {}
        const data = await queryData<any[]>((supabase.rpc as any)('admin_get_auth_created_at_by_ids', { target_user_ids: profileIds }))
        return Object.fromEntries((data || []).map((entry: any) => [entry.user_id, entry.account_created_at || null]))
      })

      const profileCardsPromise = trackModule('profile_cards', async () => {
        const data = await queryData<any[]>((supabase.from('profile_cards') as any).select('profile_id, card_key, config'))
        const map = new Map<string, CardRecordForAdmin>()
        for (const row of data || []) {
          if (row?.profile_id) map.set(row.profile_id, { card_key: row.card_key || null, config: row.config || null })
        }
        return map
      })

      const authUsersPromise = trackModule('auth_users', async () => {
        const data = await queryData<any[]>((supabase.rpc as any)('admin_get_auth_users_verification_status', { p_filter: 'todos' }))
        if (!Array.isArray(data)) throw new Error('admin_auth_users_invalid_response')
        return data
      })

      const [waReqsResult, emailsResult, jobsResult, delResult, recsResult, companyOpsResult, legalResult, authActivityResult, authCreatedAtResult, profileCardsResult, authUsersResult] = await Promise.all([
        trackModule('whatsapp_verifications', () => fetchPendingWhatsAppVerifications()),
        emailsPromise,
        trackModule('job_requests', () => queryData<any[]>((supabase.from('job_requests') as any).select('*').order('created_at', { ascending: false }))),
        trackModule('account_deletions', () => fetchAccountDeletions()),
        trackModule('recommendations', () => queryData<any[]>((supabase.from('recommendations') as any).select('*').order('created_at', { ascending: false }))),
        trackModule('company_operations', async () => {
          const [inquiries, interviews] = await Promise.all([
            queryData<any[]>((supabase.from('company_candidate_inquiries') as any).select('*').order('created_at', { ascending: false })),
            queryData<any[]>((supabase.from('interviews') as any).select('*').order('created_at', { ascending: false })),
          ])
          return { inquiries, interviews }
        }),
        trackModule('legal_acceptances', () => queryData<any[]>((supabase.from('legal_acceptances') as any).select('id, user_id, terms_version, is_of_legal_age, accepted_at, created_at').order('accepted_at', { ascending: false }))),
        authActivityPromise,
        authCreatedAtPromise,
        profileCardsPromise,
        authUsersPromise,
      ])

      if (!isCurrentAdminLoad(requestId, loadRequestRef.current)) return

      if (waReqsResult.status === 'success') setWaRequests(waReqsResult.data)
      else loadWarnings.push('Las verificaciones de WhatsApp no se pudieron actualizar; se conservaron los últimos datos válidos.')
      const emailsByProfileId = emailsResult.status === 'success' ? emailsResult.data : new Map<string, string>()
      const authActivity = authActivityResult.status === 'success' ? authActivityResult.data : { available: false, users: {}, failure: null }
      const authCreatedAt = authCreatedAtResult.status === 'success' ? authCreatedAtResult.data : {}
      const profileCardsMap = profileCardsResult.status === 'success' ? profileCardsResult.data : null
      if (emailsResult.status !== 'success') loadWarnings.push('Los emails de las cuentas no se pudieron actualizar; se conservaron los últimos datos válidos.')
      if (authActivityResult.status !== 'success' || !(authActivity as any).available) loadWarnings.push('La actividad de Auth no está disponible; se conservaron los últimos datos válidos.')
      if (authCreatedAtResult.status !== 'success') loadWarnings.push('Las fechas de Auth no se pudieron actualizar; se conservaron los últimos datos válidos.')
      if (profileCardsResult.status !== 'success') loadWarnings.push('Las tarjetas digitales no se pudieron consultar; se conservaron los últimos datos válidos.')
      if (companyOpsResult.status === 'success') setCompanyOps(companyOpsResult.data)
      else loadWarnings.push('Las operaciones de empresas no se pudieron actualizar; se conservaron los últimos datos válidos.')
      const hydrated = allCombined.map((p: any) => {
        const previousProfile = profiles.find((previous) => previous.id === p.id)
        const cardRecord = profileCardsMap ? profileCardsMap.get(p.id) || null : previousProfile?.card_record || null
        const cardFetchError = profileCardsMap ? null : 'No se pudo consultar profile_cards.'
        const profileVisibilityStatus = classifyProfileVisibility(p.status)
        const cardVisibilityStatus = classifyCardVisibility(p.status, cardRecord, cardFetchError)
        const readiness = computeAccountReadiness(
          {
            id: p.id,
            slug: p.slug,
            name: p.name,
            status: p.status,
            whatsapp_verified: Boolean(p.whatsapp_verified),
            contact_methods: p.contact_methods || [],
          },
          cardRecord,
          null,
          { cardFetchError }
        )

        return {
          ...p,
          auth_activity_available: Boolean((authActivity as any).available),
          auth_activity_failure: (authActivity as any).failure || null,
          auth_created_at: (authCreatedAt as unknown as Record<string, string | null>)[p.id] || previousProfile?.auth_created_at || null,
          last_sign_in_at: ((authActivity as any).users as Record<string, { last_sign_in_at: string | null }>)[p.id]?.last_sign_in_at || previousProfile?.last_sign_in_at || null,
          last_sign_in_status: (authActivity as any).available
            ? (((authActivity as any).users as Record<string, { last_sign_in_status?: AdminAuthActivityStatus }>)[p.id]?.last_sign_in_status || 'user_not_found')
            : previousProfile?.last_sign_in_status || 'service_unavailable',
          auth_email: emailsResult.status === 'success' ? emailsByProfileId.get(p.id) || null : previousProfile?.auth_email || null,
          completion_percent: getProfileCompletion({ ...p, skills: p.skills || [], services: p.services || [], contact_methods: p.contact_methods || [], intent: p.intent }),
          whatsapp_verified: Boolean(p.whatsapp_verified),
          card_record: cardRecord,
          card_fetch_error: cardFetchError,
          profile_visibility_status: profileVisibilityStatus,
          card_visibility_status: cardVisibilityStatus,
          readiness_percentage: readiness.percentage ?? 0,
          readiness_is_ready: readiness.isReady,
        }
      })
      if (profilesData) setProfiles(hydrated)
      if (authUsersResult.status === 'success') {
        const authRows = authUsersResult.data as AdminAuthAccountRow[]
        setAuthUsers(authRows)
        setAuthUsersLoaded(true)
        setUnconfirmedRegistrations(authRows.filter((row) => row.status !== 'confirmado'))
      } else {
        loadWarnings.push('Los perfiles se actualizaron, pero no fue posible consultar Auth. El contador de cuentas y los registros sin perfil quedan sin confirmar.')
      }
      if (jobsResult.status === 'success') {
        setJobRequests((jobsResult.data || []).map((job: any) => ({
          ...job,
          client_profile: job.client_id ? profileById.get(job.client_id) : null,
          professional_profile: profileById.get(job.profile_id) || null,
          linked_reports: reportsByJob.get(job.id) || [],
        })))
      } else {
        loadWarnings.push('Los pedidos no se pudieron actualizar; se conservaron los últimos datos válidos.')
      }
      if (delResult.status === 'success') setDeletions(delResult.data)
      else loadWarnings.push('Las bajas no se pudieron actualizar; se conservaron los últimos datos válidos.')
      if (recsResult.status === 'success') setRecommendations(recsResult.data || [])
      else loadWarnings.push('Las recomendaciones no se pudieron actualizar; se conservaron los últimos datos válidos.')
      if (legalResult.status === 'success') setLegalAcceptances(legalResult.data)
      else loadWarnings.push('Las aceptaciones legales no se pudieron actualizar; se conservaron los últimos datos válidos.')
      if (loadWarnings.length) setDashboardWarning(loadWarnings.join(' '))
      setLastSuccessfulLoadAt(new Date().toISOString())
    } catch (err) {
      if (requestId === loadRequestRef.current) {
        captureAppError(err, 'admin_data_load')
        console.warn('Error loading admin data:', err)
        const message = err instanceof Error && err.message === 'admin_data_load_timeout'
          ? 'La actualización tardó demasiado y fue cancelada. Se conservaron los últimos datos válidos.'
          : err instanceof Error ? err.message : 'No se pudo actualizar el panel administrativo.'
        setDashboardError(message)
      }
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false)
    }
  }

  const loadAdminAudit = async () => {
    const pageSize = 20
    const { data, error, count } = await (supabase.from('admin_audit_events') as any)
      .select('id, actor_user_id, action, entity_type, entity_id, result, reason, changed_fields, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range((adminAuditPage - 1) * pageSize, adminAuditPage * pageSize - 1)
    if (error) {
      setAdminAuditEvents([])
      setAdminAuditTotal(0)
      setActionMessage(`No se pudo cargar la auditoría administrativa: ${error.message}. Aplicá la migración de guardrails.`)
      return
    }
    setAdminAuditEvents(data || [])
    setAdminAuditTotal(count || 0)
  }

  useEffect(() => {
    if (activeTab === 'audit') void loadAdminAudit()
  }, [activeTab, adminAuditPage])

  useEffect(() => {
    if (isAdmin) {
      loadData()

      const triggerTest = () => {
        Sentry.withScope((scope) => {
          scope.setTag('test_event', 'true')
          scope.setTag('environment', import.meta.env.MODE || (import.meta.env.PROD ? 'production' : 'development'))
          scope.setExtra('page_url', window.location.href)
          Sentry.captureException(new Error("LABURANTE SENTRY TEST"))
        })
        setActionMessage("Evento de prueba 'LABURANTE SENTRY TEST' enviado a Sentry.")
      }

      ;(window as any).__triggerSentryTest = triggerTest

      if (typeof window !== 'undefined' && window.location.search.includes('test_sentry=1')) {
        triggerTest()
      }
    }
  }, [isAdmin])

  const loadSupportDetail = async (ticket: any) => {
    setSelectedSupportTicket(ticket)
    setSupportUserProfile(null)
    setSupportAttachmentUrl(null)
    const userProfilePromise = ticket.user_id
      ? (supabase.from('profiles') as any).select('id,name,account_type').eq('id', ticket.user_id).maybeSingle()
      : Promise.resolve({ data: null })
    const [{ data: messages }, { data: attachments }, { data: userProfile }] = await Promise.all([
      (supabase.from('support_messages') as any).select('id,content,created_at,read_at,author_id,author_role').eq('ticket_id', ticket.id).order('created_at', { ascending: true }),
      (supabase.from('support_attachments') as any).select('id,storage_path,original_name,mime_type,size_bytes,created_at').eq('ticket_id', ticket.id).order('created_at', { ascending: false }).limit(1),
      userProfilePromise,
    ])
    setSupportMessages(messages || [])
    setSupportUserProfile(userProfile || null)
    const attachment = attachments?.[0] || null
    setSupportAttachment(attachment)
    if (attachment) {
      const signed = await supabase.storage.from('support-attachments').createSignedUrl(attachment.storage_path, 300)
      if (!signed.error) setSupportAttachmentUrl(signed.data.signedUrl)
    }
    if (ticket.admin_unread) {
      await supabase.rpc('admin_update_support_ticket', { p_ticket_id: ticket.id, p_status: null, p_category: null, p_priority: null })
      setSupportTickets((current) => current.map((row) => row.id === ticket.id ? { ...row, admin_unread: false } : row))
    }
  }

  const loadSupportTickets = async () => {
    if (!isAdmin) return []
    let query = (supabase.from('support_tickets') as any)
      .select('id,case_number,user_id,title,initial_message,status,category,priority,admin_unread,user_unread,created_at,updated_at,last_activity_at', { count: 'exact' })
      .order('last_activity_at', { ascending: false })
      .range((supportPage - 1) * 25, supportPage * 25 - 1)
    if (supportStatusFilter === 'activos') query = query.in('status', ['nuevo', 'en_revision', 'esperando_usuario'])
    else if (supportStatusFilter !== 'todos') query = query.eq('status', supportStatusFilter)
    if (supportCategoryFilter !== 'todas') query = query.eq('category', supportCategoryFilter)
    if (supportSearch.trim()) {
      const term = supportSearch.trim().replace(/[,()]/g, ' ')
      query = query.or(`case_number.ilike.%${term}%,title.ilike.%${term}%`)
    }
    const { data, error, count } = await query
    if (error) { setActionMessage('No se pudieron cargar los casos de soporte.'); return [] }
    const rows = data || []
    setSupportTickets(rows)
    setSupportTotal(count || 0)
    const targetId = searchParams.get('caso') || selectedSupportTicket?.id
    const target = rows.find((row: any) => row.id === targetId) || (selectedSupportTicket && rows.some((row: any) => row.id === selectedSupportTicket.id) ? selectedSupportTicket : null)
    if (target) await loadSupportDetail(target)
    return rows
  }

  const handleSupportReply = async () => {
    if (!selectedSupportTicket || !supportReply.trim()) return
    setSupportSaving(true); setActionMessage(null)
    const { error } = await supabase.rpc('admin_reply_support_ticket', { p_ticket_id: selectedSupportTicket.id, p_content: supportReply.trim(), p_request_capture: supportRequestCapture })
    setSupportSaving(false)
    if (error) { setActionMessage(`No se pudo responder: ${error.message}`); return }
    setSupportReply(''); setSupportRequestCapture(false); setActionMessage('Respuesta enviada.'); await loadSupportTickets()
  }

  const handleSupportStatus = async (status: string) => {
    if (!selectedSupportTicket) return
    setSupportSaving(true)
    const { error } = await supabase.rpc('admin_update_support_ticket', { p_ticket_id: selectedSupportTicket.id, p_status: status, p_category: selectedSupportTicket.category, p_priority: selectedSupportTicket.priority })
    setSupportSaving(false)
    if (error) { setActionMessage(`No se pudo actualizar el caso: ${error.message}`); return }
    await loadSupportTickets()
  }

  useEffect(() => {
    if (activeTab !== 'support' || !isAdmin) return
    void loadSupportTickets()
    const timer = window.setInterval(() => { void loadSupportTickets() }, 60000)
    return () => window.clearInterval(timer)
  }, [activeTab, isAdmin, supportStatusFilter, supportCategoryFilter, supportSearch, supportPage])

  if (authLoading) {
    return <div className="container py-20 text-center text-sm">Verificando credenciales...</div>
  }

  // Not logged in or not admin
  if (!user || !isAdmin) {
    return (
      <div className="container py-20 max-w-lg mx-auto text-center space-y-4">
        <div className="h-14 w-14 rounded-2xl bg-amber-50 border border-amber-200 mx-auto flex items-center justify-center text-amber-700">
          <Lock size={28} />
        </div>
        <h1 className="font-heading text-2xl font-bold text-[var(--color-laburante-text)]">
          Panel de Administración
        </h1>
        <p className="text-xs sm:text-sm text-[var(--color-laburante-text-secondary)] leading-relaxed">
          Esta sección es exclusiva para administradores de LABURANTE.
        </p>
        {import.meta.env.DEV ? (
          <div className="p-4 rounded-2xl bg-[var(--color-laburante-surface)] border border-[var(--color-laburante-border)] text-left text-xs text-[var(--color-laburante-text-secondary)] space-y-2">
            <p className="font-semibold text-[var(--color-laburante-text)]">
              ℹ️ ¿Cómo habilitar tu cuenta como Administrador? (Entorno de desarrollo)
            </p>
            <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed">
              <li>Registrate o iniciá sesión con tu email.</li>
              <li>En la consola de Supabase, andá a <strong>Authentication → Users</strong>.</li>
              <li>Buscá tu usuario y en <strong>App Metadata</strong> agregá <code className="bg-gray-100 px-1 py-0.5 rounded text-indigo-700">"role": "admin"</code>.</li>
              <li>Volvé a iniciar sesión y tendrás acceso completo a este panel.</li>
            </ol>
          </div>
        ) : (
          <p className="text-xs text-[var(--color-laburante-text-muted)]">
            Si considerás que deberías tener acceso administrativo a esta plataforma, comunicate con el equipo técnico de LABURANTE.
          </p>
        )}
        {!user && (
          <div className="pt-2">
            <Link to="/ingresar" className="btn-dark inline-block py-2.5 px-6 rounded-xl font-heading text-xs font-semibold">
              Iniciar sesión
            </Link>
          </div>
        )}
      </div>
    )
  }

  const handleUpdateReportStatus = async (reportId: string, newStatus: 'revisado' | 'resuelto') => {
    const { error } = await (supabase.from('reports') as any)
      .update({ status: newStatus })
      .eq('id', reportId)

    if (!error) {
      setActionMessage(`Reporte marcado como ${newStatus}.`)
      loadData()
    }
  }

  const loadJobAudit = async (jobId: string) => {
    const { data } = await (supabase.from('admin_job_request_actions') as any)
      .select('id, job_request_id, admin_user_id, action, previous_status, new_status, previous_archived_at, new_archived_at, created_at')
      .eq('job_request_id', jobId)
      .order('created_at', { ascending: false })
    return (data || []).map((event: any) => ({
      ...event,
      admin: profiles.find((profile) => profile.id === event.admin_user_id) || null,
    }))
  }

  const openJobDetails = async (job: any) => {
    const audit = await loadJobAudit(job.id)
    setSelectedJob({ ...job, audit })
  }

  const openJobDetailsById = async (jobId: string) => {
    if (!jobId) return
    const existing = jobRequests.find((item) => item.id === jobId)
    if (existing) {
      await openJobDetails(existing)
      return
    }

    setJobLoadingId(jobId)
    try {
      const { data: fetchedJob, error: jobFetchError } = await (supabase.from('job_requests') as any)
        .select('*')
        .eq('id', jobId)
        .maybeSingle()

      if (jobFetchError) {
        setActionMessage(`No se pudo consultar el pedido: ${jobFetchError.message}`)
        return
      }

      if (!fetchedJob) {
        setActionMessage(`El pedido #${jobId} no existe o no se encontró en el sistema.`)
        return
      }

      const clientProfile = fetchedJob.client_id ? profiles.find((p) => p.id === fetchedJob.client_id) || null : null
      const proProfile = profiles.find((p) => p.id === fetchedJob.profile_id) || null
      const linkedReports = reports.filter((r) => r.job_request_id === fetchedJob.id)

      const hydratedJob = {
        ...fetchedJob,
        client_profile: clientProfile,
        professional_profile: proProfile,
        linked_reports: linkedReports,
      }

      setJobRequests((prev) => [hydratedJob, ...prev.filter((j) => j.id !== hydratedJob.id)])
      await openJobDetails(hydratedJob)
    } catch (err: any) {
      captureAppError(err, 'admin_open_job_by_id')
      setActionMessage('Ocurrió un error inesperado al cargar el pedido.')
    } finally {
      setJobLoadingId(null)
    }
  }

  const handleAdminJobAction = async (job: any, action: 'finalized' | 'cancelled' | 'archived' | 'unarchived') => {
    const labels: Record<string, string> = {
      finalized: 'finalización',
      cancelled: 'cancelación',
    }
    if (labels[action] && !window.confirm(`¿Confirmar ${labels[action]} del pedido #${job.id}?`)) return

    const { data, error } = await (supabase.rpc as any)('admin_manage_job_request', {
      target_job_request_id: job.id,
      requested_action: action,
    })
    if (error) {
      setActionMessage(`No se pudo actualizar el pedido: ${error.message}`)
      return
    }

    const result = Array.isArray(data) ? data[0] : data
    if (!result) {
      setActionMessage('La operación no devolvió un pedido actualizado.')
      return
    }
    const updated = {
      ...job,
      status: result.status,
      archived_at: result.archived_at,
      audit: await loadJobAudit(job.id),
    }
    setJobRequests((items) => items.map((item) => item.id === job.id ? { ...item, ...updated } : item))
    setSelectedJob(updated)
    setActionMessage('Pedido actualizado y acción administrativa registrada.')
  }

  const handleToggleProfileStatus = async (profileId: string, currentStatus: string) => {
    const nextStatus = currentStatus === 'suspendido' ? 'activo' : 'suspendido'
    const reason = window.prompt('Motivo obligatorio para cambiar el estado del perfil:')?.trim()
    if (!reason) return
    const { error } = await (supabase.rpc as any)('admin_set_profile_status', {
      target_profile_id: profileId,
      target_status: nextStatus,
      edit_reason: reason,
    })

    if (error) {
      setActionMessage(`No se pudo cambiar el estado del perfil: ${error.message}`)
      return
    }
    setProfiles((prev) =>
      prev.map((p) => (p.id === profileId ? { ...p, status: nextStatus } : p))
    )
    setActionMessage(`Estado del perfil actualizado a: ${nextStatus.toUpperCase()}.`)
  }

  const handleSetCompanyPlan = async (profile: any, plan: 'gratis' | 'pago') => {
    if (profile.account_type !== 'empresa') return
    setActionMessage(null)
    const reason = window.prompt('Motivo obligatorio para cambiar el plan Empresa:')?.trim()
    if (!reason) return
    const { error } = await (supabase.rpc as any)('admin_set_company_plan_audited', {
      target_profile_id: profile.id,
      target_plan: plan,
      edit_reason: reason,
    })

    if (error) {
      setActionMessage(`No se pudo cambiar el plan de ${profile.name}: ${error.message}. Aplicá la migración de guardrails administrativos.`)
      return
    }
    setProfiles((prev) => prev.map((item) => item.id === profile.id ? { ...item, company_plan: plan } : item))
    setActionMessage(`${profile.name} quedó en plan ${plan === 'pago' ? 'Pago' : 'Gratis'}.`)
  }

  const handleToggleProfileVisibility = async (profileId: string, currentStatus: string) => {
    const nextStatus = currentStatus === 'oculto' ? 'activo' : 'oculto'
    const reason = window.prompt('Motivo obligatorio para cambiar la visibilidad del perfil:')?.trim()
    if (!reason) return
    const { error } = await (supabase.rpc as any)('admin_set_profile_status', {
      target_profile_id: profileId,
      target_status: nextStatus,
      edit_reason: reason,
    })
    if (error) {
      setActionMessage(`No se pudo actualizar la visibilidad: ${error.message}`)
      return
    }
    setProfiles((prev) =>
      prev.map((p) => (p.id === profileId ? { ...p, status: nextStatus } : p))
    )
    setActionMessage(
      nextStatus === 'oculto'
        ? 'El perfil fue configurado como PRIVADO / PAUSADO.'
        : 'El perfil fue activado y ya es visible en búsquedas.'
    )
  }

  const handleToggleWhatsAppVerified = async (profileId: string, currentVerified: boolean) => {
    const nextVal = !currentVerified
    const reason = window.prompt('Motivo obligatorio para cambiar la certificación de WhatsApp:')?.trim()
    if (!reason) return
    const { error } = await (supabase.rpc as any)('admin_set_whatsapp_verification', {
      target_profile_id: profileId,
      target_verified: nextVal,
      edit_reason: reason,
    })
    if (error) {
      setActionMessage(`No se pudo actualizar la certificación de WhatsApp: ${error.message}`)
      return
    }

    try {
      const raw = localStorage.getItem('laburante_v2_verified_wa')
      const parsed = raw ? JSON.parse(raw) : {}
      if (nextVal) {
        parsed[profileId] = { phone: 'admin-override', at: new Date().toISOString() }
      } else {
        delete parsed[profileId]
      }
      localStorage.setItem('laburante_v2_verified_wa', JSON.stringify(parsed))
    } catch {}

    setProfiles((prev) =>
      prev.map((p) => (p.id === profileId ? { ...p, whatsapp_verified: nextVal } : p))
    )
    setActionMessage(
      nextVal
        ? 'Número de WhatsApp certificado como verificado.'
        : 'Certificación de WhatsApp removida.'
    )
  }

  const openProfileEditor = async (profile: any) => {
    setEditingProfile(profile)
    setEditingResumeUrl(null)
    setCredentialsOpen(false)
    setEditReason('')
    setEditError(null)
    setSavingProfile(false)
    setEditForm({
      name: profile.name || '',
      bio: profile.bio || '',
      provincia: profile.provincia || '',
      localidad: profile.localidad || '',
      zona_trabajo: profile.zona_trabajo || '',
      modalidad: profile.modalidad || 'presencial',
      hybrid_presencial_pct: typeof profile.hybrid_presencial_pct === 'number' ? profile.hybrid_presencial_pct : 50,
      hybrid_remoto_pct: typeof profile.hybrid_remoto_pct === 'number' ? profile.hybrid_remoto_pct : 50,
      disponibilidad: profile.disponibilidad || 'disponible',
      status: profile.status || 'activo',
      intent: profile.intent || '',
      account_type: profile.account_type || 'persona',
      company_plan: profile.company_plan || 'gratis',
      skills: (profile.skills || []).map((skill: any) => ({ ...(typeof skill === 'object' ? skill : {}), name: typeof skill === 'string' ? skill : skill.name })).filter((skill: any) => skill.name),
      services: (profile.services || []).map((service: any) => ({ ...service, title: service.title || '', description: service.description || '', precio_orientativo: service.precio_orientativo || '' })),
      contact_methods: (profile.contact_methods || []).map((contact: any) => ({ ...contact, type: contact.type || 'email', value: contact.value || '', is_public: contact.is_public !== false })),
      languages: (profile.profile_languages || []).map((language: any) => ({ ...language, language: language.language || '', level: language.level || 'intermedio', is_public: language.is_public !== false })),
      email: '',
      password: '',
    })
    setEditSkillQuery('')
    const { data: email } = await (supabase.rpc as any)('admin_get_user_email', { target_user_id: profile.id })
    setEditForm((current: any) => ({ ...current, email: email || '' }))
    const resume = await getAuthorizedResumeUrl(profile.id)
    setEditingResumeUrl(resume.url)
  }

  const updateEditRelation = (field: 'services' | 'contact_methods' | 'languages', index: number, key: string, value: unknown) => {
    setEditForm((current: any) => ({
      ...current,
      [field]: (current[field] || []).map((item: any, itemIndex: number) => itemIndex === index ? { ...item, [key]: value } : item),
    }))
  }

  const removeEditRelation = (field: 'services' | 'contact_methods' | 'languages', index: number) => {
    setEditForm((current: any) => ({ ...current, [field]: (current[field] || []).filter((_: unknown, itemIndex: number) => itemIndex !== index) }))
  }

  const addEditSkill = (value = editSkillQuery) => {
    const name = value.trim()
    if (!name) return
    setEditForm((current: any) => {
      const { skills, changed } = applySkillUpdate(current.skills || [], name)
      if (!changed) return current
      return { ...current, skills }
    })
    setEditSkillQuery('')
  }

  const removeEditSkill = (index: number) => {
    setEditForm((current: any) => ({ ...current, skills: (current.skills || []).filter((_: unknown, itemIndex: number) => itemIndex !== index) }))
  }

  const handleUpdateCredentials = async () => {
    if (!editingProfile || (!editForm.email.trim() && !editForm.password)) {
      setActionMessage('Ingresá un nuevo email o una contraseña para actualizar el acceso.')
      return
    }
    const reason = window.prompt('Motivo obligatorio para cambiar las credenciales:')?.trim()
    if (!reason) return
    setCredentialsSaving(true)
    const { data, error } = await supabase.functions.invoke('admin-update-user-credentials', {
      body: {
        target_user_id: editingProfile.id,
        new_email: editForm.email.trim() || null,
        new_password: editForm.password || null,
        reason,
      },
    })
    setCredentialsSaving(false)
    if (error || data?.error) {
      setActionMessage(`No se pudo actualizar el acceso: ${data?.error || error?.message || 'Error de autenticación'}.`)
      return
    }
    const updatedEmail = editForm.email.trim()
    if (updatedEmail) {
      setProfiles((prev) => prev.map((p) => p.id === editingProfile.id ? { ...p, auth_email: updatedEmail } : p))
    }
    setEditForm((current: any) => ({ ...current, password: '' }))
    setCredentialsOpen(false)
    setActionMessage('Datos de acceso actualizados correctamente.')
  }

  const handleSaveProfile = async () => {
    if (savingProfile) return
    setEditError(null)

    if (!editingProfile) return

    const validation = validateAdminProfileEdit(editingProfile, editForm, editReason)
    if (!validation.isValid) {
      setEditError(validation.error || 'No se pudo validar el formulario.')
      return
    }

    const profilePatch = buildAdminProfilePatch(editingProfile, editForm)
    const { currentSkills, skillsPatch, servicesPatch, contactsPatch, languagesPatch } =
      buildAdminRelationPatches(editingProfile, editForm)
    const rpcPayload: Record<string, unknown> = {
      target_profile_id: editingProfile.id,
      profile_patch: profilePatch,
      edit_reason: editReason.trim(),
    }
    if (skillsPatch !== undefined) rpcPayload.skills_patch = skillsPatch
    if (servicesPatch !== undefined) rpcPayload.services_patch = servicesPatch
    if (contactsPatch !== undefined) rpcPayload.contact_methods_patch = contactsPatch
    if (languagesPatch !== undefined) rpcPayload.languages_patch = languagesPatch

    setSavingProfile(true)
    try {
      const { error } = await (supabase.rpc as any)('admin_update_profile', rpcPayload)

      if (error) {
        console.error('admin_update_profile_failed', { code: error.code || 'rpc_error' })
        setEditError(formatAdminProfileSaveError(error))
        setSavingProfile(false)
        return
      }

      const localUpdates: Record<string, unknown> = { ...profilePatch }
      if (skillsPatch !== undefined) localUpdates.skills = currentSkills
      if (servicesPatch !== undefined) localUpdates.services = servicesPatch
      if (contactsPatch !== undefined) localUpdates.contact_methods = contactsPatch
      if (languagesPatch !== undefined) localUpdates.profile_languages = languagesPatch
      setProfiles((prev) => prev.map((p) => p.id === editingProfile.id ? { ...p, ...localUpdates } : p))
      setEditingProfile(null)
      setSavingProfile(false)
      setActionMessage('Perfil actualizado desde Administración y registrado en auditoría.')
    } catch (err: any) {
      console.error('admin_update_profile_exception', err)
      setEditError(formatAdminProfileSaveError(err))
      setSavingProfile(false)
    }
  }

  const handleDeleteAccount = (profile: any) => {
    if (!ADMIN_ACCOUNT_DELETE_AVAILABLE) {
      setActionMessage('La eliminación administrativa está deshabilitada hasta verificar el despliegue de su Edge Function en Supabase.')
      return
    }
    if (profile.id === user?.id) {
      setActionMessage('La cuenta administradora activa no se puede eliminar desde este panel.')
      return
    }
    setAccountToDelete(profile)
    setDeleteReason('')
    setDeleteError(null)
    setDeleteStage(null)
  }

  const executeDeleteAccount = async () => {
    if (!accountToDelete || isDeletingAccount) return
    const trimmedReason = deleteReason.trim()
    if (trimmedReason.length < 10) {
      setDeleteError('El motivo debe tener al menos 10 caracteres explicativos.')
      return
    }
    setIsDeletingAccount(true)
    setDeleteError(null)
    setDeleteStage(null)

    try {
      const { data, error } = await supabase.functions.invoke('admin-delete-account', {
        body: { target_user_id: accountToDelete.id, deletion_reason: trimmedReason },
      })

      // supabase-js descarta el body JSON de respuestas non-2xx y lo deja en error.context.
      // Para obtener el detalle real del error (phase, mensaje descriptivo), se lo lee de allí.
      const responseBody: Record<string, unknown> | null =
        data ?? (error as any)?.context ?? null

      if (error || responseBody?.error) {
        const errorMsg = (responseBody?.error as string) || error?.message || 'Error de eliminación'
        const stage = (responseBody?.phase as string) || 'desconocida'
        setDeleteError(`Fallo en etapa ${stage}: ${errorMsg}. Podés reintentar para completar las etapas pendientes.`)
        setDeleteStage(stage)
        setIsDeletingAccount(false)
        return
      }

      setProfiles((prev) => prev.filter((p) => p.id !== accountToDelete.id))
      setWaRequests((prev) => prev.filter((request) => request.profile_id !== accountToDelete.id))
      try {
        const raw = localStorage.getItem('laburante_v2_verified_wa')
        const verified = raw ? JSON.parse(raw) : {}
        delete verified[accountToDelete.id]
        localStorage.setItem('laburante_v2_verified_wa', JSON.stringify(verified))
        const requestsRaw = localStorage.getItem('laburante_v2_wa_verification_requests')
        const requests = requestsRaw ? JSON.parse(requestsRaw) : []
        localStorage.setItem('laburante_v2_wa_verification_requests', JSON.stringify(requests.filter((request: any) => request.profile_id !== accountToDelete.id)))
      } catch {}

      const deletedName = accountToDelete.name
      setAccountToDelete(null)
      setIsDeletingAccount(false)
      setActionMessage(`Cuenta de ${deletedName} eliminada definitivamente y auditada.`)
      await loadData()
    } catch (err: any) {
      setDeleteError(`Error de red o invocación: ${err?.message || 'Fallo inesperado'}`)
      setIsDeletingAccount(false)
    }
  }

  const pendingReportsCount = reports.filter((r) => r.status === 'pendiente').length
  const pendingWaCount = waRequests.filter((r) => r.status === 'pendiente').length
  const jobStatusCounts = jobRequests.reduce<Record<string, number>>((acc, job) => {
    acc[job.status] = (acc[job.status] || 0) + 1
    return acc
  }, {})
  const budgetedJobs = jobRequests.filter((job) => job.budget_amount !== null && job.budget_amount !== '').length
  const closedJobs = jobRequests.filter((job) => ['completado', 'cancelado'].includes(job.status)).length
  const unresolvedCases = jobRequests.filter((job) => job.status === 'completado' && (!job.client_outcome || !job.professional_outcome)).length
  const completionRate = jobRequests.length ? Math.round((closedJobs / jobRequests.length) * 100) : 0
  const averageProfileCompletion = profiles.length ? Math.round(profiles.reduce((sum, profile) => sum + (profile.completion_percent || 0), 0) / profiles.length) : 0
  const recoverySummary = classifyAdminRecovery(authUsers, profiles)
  const recoveryRows = recoveryFilter === 'todos'
    ? recoverySummary.rows
    : recoverySummary.rows.filter((row) => row.category === recoveryFilter)
  const dashboardMetric = (value: string | number, available = Boolean(lastSuccessfulLoadAt)) => {
    if (loading && !lastSuccessfulLoadAt) return '…'
    return available ? value : '—'
  }

  const filteredProfiles = profiles.filter((p) => {
    if (profileFilter === 'activos' && p.status !== 'activo') return false
    if (profileFilter === 'privados' && p.status !== 'oculto') return false
    if (profileFilter === 'verificados' && p.whatsapp_verified !== true) return false
    if (profileFilter === 'suspendidos' && p.status !== 'suspendido') return false
    if (profileFilter === 'incompletos' && p.completion_percent >= 100) return false
    const authStatus = p.last_sign_in_status as AdminAuthActivityStatus
    if (!matchesLastLoginFilter(authStatus, p.last_sign_in_at, lastLoginFilter)) return false
    if (!matchesProfileVisibilityFilter(p.profile_visibility_status, profileVisibilityFilter)) return false
    if (!matchesCardVisibilityFilter(p.card_visibility_status, cardVisibilityFilter)) return false
    const filters = adminFilters
    const searchable = normalizeSearchText([p.name, p.slug, p.bio, p.provincia, p.localidad, p.auth_email, ...(p.skills || []).map((skill: any) => skill.name), ...(p.services || []).map((service: any) => service.title)].filter(Boolean).join(' '))
    if (filters.query && !searchable.includes(normalizeSearchText(filters.query))) return false
    if (filters.provincia && p.provincia !== filters.provincia) return false
    if (filters.localidad && p.localidad !== filters.localidad) return false
    if (filters.modalidad && p.modalidad !== filters.modalidad) return false
    if (filters.disponibilidad && p.disponibilidad !== filters.disponibilidad) return false
    if (filters.accountType && p.account_type !== filters.accountType) return false
    const declaredIntent = normalizeProfileIntent(p.intent)
    const historicalProvider = declaredIntent === null && isProviderProfile({
      ...p,
      skills: p.skills || [],
      services: p.services || [],
      contact_methods: p.contact_methods || [],
    })
    if (filters.providerKind === 'proveedor' && !(declaredIntent === 'ofrecer' || declaredIntent === 'ambas' || historicalProvider)) return false
    if (filters.providerKind === 'buscar' && declaredIntent !== 'buscar') return false
    if (filters.providerKind === 'sin_declarar' && declaredIntent !== null) return false
    if (filters.verification === 'verificado' && !p.whatsapp_verified) return false
    if (filters.verification === 'pendiente' && p.whatsapp_verified) return false
    if (filters.completion === 'completo' && p.completion_percent < 100) return false
    if (filters.completion === 'incompleto' && p.completion_percent >= 100) return false
    const accountCreatedAt = p.auth_created_at || p.created_at
    if (filters.dateFrom && new Date(accountCreatedAt) < new Date(`${filters.dateFrom}T00:00:00`)) return false
    if (filters.dateTo && new Date(accountCreatedAt) > new Date(`${filters.dateTo}T23:59:59`)) return false
    if (filters.category) {
      const category = CATEGORIES.find((item) => item.name === filters.category)
      const categoryText = normalizeSearchText([category?.name, ...(category?.subcategories || [])].filter(Boolean).join(' '))
      const workText = normalizeSearchText([...(p.skills || []).map((skill: any) => skill.name), ...(p.services || []).map((service: any) => service.title)].join(' '))
      if (!categoryText.split(' ').some((term) => term.length > 3 && workText.includes(term))) return false
    }
    return true
  })
  const sortedProfiles = sortAdminProfiles(filteredProfiles, profilesSort)

  const selectedProvince = PROVINCES.find((province) => province.name === adminFilters.provincia)
  const setAdminFilter = (key: keyof typeof adminFilters, value: string) => {
    setAdminFilters((current) => ({ ...current, [key]: value }))
    setProfilesPage(1)
  }
  const resetAdminFilters = () => {
    setProfileFilter('todos')
    setLastLoginFilter('todos')
    setProfileVisibilityFilter('todos')
    setCardVisibilityFilter('todos')
    setProfilesSort('created_recent')
    setProfilesPage(1)
    setAdminFilters({ query: '', provincia: '', localidad: '', category: '', modalidad: '', disponibilidad: '', accountType: '', providerKind: 'todos', verification: 'todos', completion: 'todos', dateFrom: '', dateTo: '' })
  }
  const handleSaveSettings = async () => {
    const digits = settingsForm.replace(/\D/g, '')
    if (digits.length < 8) {
      setActionMessage('Ingresá un número oficial de WhatsApp válido.')
      return
    }
    setSettingsSaving(true)
    const result = await saveOperationalSetting('official_whatsapp', digits)
    setSettingsSaving(false)
    setActionMessage(result.error ? `No se pudo guardar la configuración: ${result.error.message}. Aplicá migration_admin_settings_and_job_archiving.sql.` : 'Configuración operativa guardada. Los nuevos enlaces usarán este número.')
  }

  const handleApproveWA = async (req: WhatsAppVerificationRequest) => {
    const res = await adminApproveWhatsAppVerification(req.id, req.code)
    if (!res.error) {
      setWaRequests((prev) => prev.map((r) => r.id === req.id ? { ...r, status: 'aprobado' as const, reviewed_at: new Date().toISOString() } : r))
      setProfiles((prev) => prev.map((p) => {
        if (p.id !== req.profile_id) return p
        const contacts = p.contact_methods || []
        const whatsappIndex = contacts.findIndex((contact: any) => contact.type === 'whatsapp')
        const nextContacts = whatsappIndex < 0
          ? [...contacts, { type: 'whatsapp', value: req.phone_declared, is_public: false }]
          : contacts.map((contact: any, index: number) => index === whatsappIndex
            ? { ...contact, value: req.phone_declared }
            : contact)
        return { ...p, whatsapp_verified: true, contact_methods: nextContacts }
      }))
      setActionMessage(`✅ WhatsApp de ${req.profile_name} (${req.phone_declared}) certificado y aprobado.`)
    } else {
      setActionMessage(`No se pudo aprobar la verificación: ${res.error}`)
    }
  }

  const handleRejectWA = async (req: WhatsAppVerificationRequest) => {
    const res = await adminRejectWhatsAppVerification(req.id)
    if (!res.error) {
      setWaRequests((prev) => prev.map((r) => r.id === req.id ? { ...r, status: 'rechazado' as const, reviewed_at: new Date().toISOString() } : r))
      setActionMessage(`Solicitud de ${req.profile_name} rechazada.`)
    }
  }

  const handleSimulateCleanup = async () => {
    setCleanupSimulating(true)
    const res = await adminCleanupAbandonedAccounts(true)
    setCleanupSimulating(false)
    if (res.error) {
      setActionMessage(`Error al evaluar registros abandonados: ${res.error}`)
    } else {
      setCleanupResults(res.results || [])
      setActionMessage(`Simulación completada. Cuentas detectadas como abandonadas: ${(res.results || []).length}. (Modo dry_run: ninguna cuenta fue eliminada)`)
    }
  }

  const handleAdminResend = async (userId: string) => {
    if (resendLoading[userId]) return
    setResendLoading((prev) => ({ ...prev, [userId]: true }))
    setActionMessage(null)
    const result = await adminResendUserVerification(userId)
    setResendLoading((prev) => ({ ...prev, [userId]: false }))

    if (result.error) {
      if (result.remainingSeconds && result.remainingSeconds > 0) {
        // Cooldown activo: iniciar countdown visual
        setResendCooldowns((prev) => ({ ...prev, [userId]: result.remainingSeconds! }))
        const timer = setInterval(() => {
          setResendCooldowns((prev) => {
            const current = (prev[userId] || 1) - 1
            if (current <= 0) {
              clearInterval(timer)
              const { [userId]: _, ...rest } = prev
              return rest
            }
            return { ...prev, [userId]: current }
          })
        }, 1000)
        setActionMessage(`Cooldown activo: esperá ${result.remainingSeconds}s antes de volver a reenviar.`)
      } else {
        setActionMessage(`Error al reenviar verificación: ${result.error}`)
      }
      return
    }

    // Éxito: aplicar cooldown visual de 60s
    const cooldownSecs = result.remainingSeconds || 60
    setResendCooldowns((prev) => ({ ...prev, [userId]: cooldownSecs }))
    const timer = setInterval(() => {
      setResendCooldowns((prev) => {
        const current = (prev[userId] || 1) - 1
        if (current <= 0) {
          clearInterval(timer)
          const { [userId]: _, ...rest } = prev
          return rest
        }
        return { ...prev, [userId]: current }
      })
    }, 1000)
    setActionMessage('✅ Correo de verificación reenviado correctamente.')
  }

  const handleTriggerRemindersBatch = async () => {
    if (remindersBatchLoading) return
    setRemindersBatchLoading(true)
    setRemindersBatchResult(null)
    setActionMessage(null)
    const result = await adminTriggerRemindersBatch()
    setRemindersBatchLoading(false)
    if (result.error) {
      setActionMessage(`Error al ejecutar lote de recordatorios: ${result.error}`)
    } else {
      setRemindersBatchResult({
        sent: result.sent || 0,
        skipped: result.skipped || 0,
        total_candidates: result.total_candidates || 0,
      })
      setActionMessage(`✅ Lote ejecutado: ${result.sent} enviados, ${result.skipped} omitidos de ${result.total_candidates} candidatos.`)
    }
  }

  const handlePreviewReactivationCampaign = async (audience: RecoveryAudience) => {
    if (reactivationCampaignLoading || reactivationCampaignSending) return
    setReactivationCampaignLoading(true)
    setActionMessage(null)
    try {
      const { data, error } = await supabase.functions.invoke('admin-reactivation-campaign', { body: { mode: 'preview', audience } })
      if (error || data?.error) throw new Error(data?.error || error?.message || 'No se pudo generar la vista previa.')
      setReactivationCampaign(data)
      setActionMessage('Vista previa de reactivación generada. No se envió ningún mensaje.')
    } catch (error: any) {
      setActionMessage(`No se pudo preparar la campaña: ${error.message}`)
    } finally {
      setReactivationCampaignLoading(false)
    }
  }

  const handleSendReactivationCampaign = async () => {
    if (!reactivationCampaign?.campaign_id || reactivationCampaignSending) return
    if (!['auth_without_profile', 'profile_incomplete', 'inactive_profile'].includes(reactivationCampaign.audience)) {
      setActionMessage('La vista previa quedó desactualizada. Volvé a calcular los destinatarios antes de enviar.')
      return
    }
    const recipients = Array.isArray(reactivationCampaign.recipients) ? reactivationCampaign.recipients : []
    const emailRecipients = recipients.filter((recipient: any) => recipient.email_enabled && recipient.email)
    const sample = emailRecipients.slice(0, 3).map((recipient: any) => `${recipient.name} <${recipient.email}>`).join('\n')
    const more = emailRecipients.length > 3 ? `\n… y ${emailRecipients.length - 3} más.` : ''
    const confirmation = `Vas a contactar por email a ${emailRecipients.length} de ${reactivationCampaign.eligible} cuentas (${reactivationCampaign.audience_label || 'destinatarios seleccionados'}).\n\n${sample || 'No hay destinatarios con email habilitado.'}${more}\n\nLa operación es idempotente: los ya enviados no se duplican y los fallidos se pueden reintentar. ¿Continuar?`
    if (!window.confirm(confirmation)) return
    setReactivationCampaignSending(true)
    setActionMessage(null)
    try {
      const { data, error } = await supabase.functions.invoke('admin-reactivation-campaign', { body: { mode: 'send', audience: reactivationCampaign.audience, campaign_id: reactivationCampaign.campaign_id, send_email: true } })
      if (error || data?.error) throw new Error(data?.error || error?.message || 'No se pudo enviar la campaña.')
      setReactivationCampaign(data)
      const result = data.result || {}
      setActionMessage(`Proceso finalizado: ${result.email_sent || 0} emails enviados, ${result.email_skipped || 0} omitidos y ${result.email_failed || 0} fallidos. Las fallas quedan disponibles para reintento.`)
    } catch (error: any) {
      setActionMessage(`No se pudo enviar la campaña: ${error.message}`)
    } finally {
      setReactivationCampaignSending(false)
    }
  }

  const handleAdminModerateRec = async (id: string, newStatus: string) => {
    try {
      const reason = window.prompt('Motivo obligatorio de moderación de la reseña:')?.trim()
      if (!reason) return
      const { error } = await (supabase.rpc as any)('admin_moderate_recommendation', {
        target_id: id,
        target_status: newStatus,
        moderation_reason: reason,
      })
      if (error) {
        setActionMessage(`No se pudo actualizar la reseña: ${error.message}. Aplicá la migración de guardrails de reseñas en Supabase.`)
        return
      }

      setRecommendations((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status: newStatus } : r))
      )
      setActionMessage(`Reseña marcada como ${newStatus}.`)
    } catch (err: any) {
      setActionMessage(`Error al moderar reseña: ${err.message}`)
    }
  }

  const loadCompanyOperations = async () => {
    setCompanyOpsLoading(true)
    try {
      const [inquiriesRes, interviewsRes] = await Promise.all([
        (supabase.from('company_candidate_inquiries') as any)
          .select('*')
          .order('created_at', { ascending: false }),
        (supabase.from('interviews') as any)
          .select('*')
          .order('created_at', { ascending: false }),
      ])
      setCompanyOps({
        inquiries: inquiriesRes.data || [],
        interviews: interviewsRes.data || [],
      })
    } catch (err) {
      console.warn('Error cargando operaciones de empresa:', err)
    } finally {
      setCompanyOpsLoading(false)
    }
  }

  const handleUpdateInquiryStatus = async (inquiryId: string, nextStatus: 'pendiente' | 'aceptada' | 'rechazada' | 'cerrada') => {
    try {
      const { error } = await (supabase.from('company_candidate_inquiries') as any)
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('id', inquiryId)
      if (error) {
        setActionMessage(`Error al actualizar solicitud: ${error.message}`)
        return
      }
      setCompanyOps((prev) => ({
        ...prev,
        inquiries: prev.inquiries.map((inq) => inq.id === inquiryId ? { ...inq, status: nextStatus } : inq),
      }))
      setActionMessage(`Estado de la solicitud actualizado a "${nextStatus}".`)
    } catch (err: any) {
      setActionMessage(`Error al actualizar solicitud: ${err.message}`)
    }
  }

  const handleUpdateInterviewStatus = async (interviewId: string, nextStatus: 'propuesta' | 'confirmada' | 'realizada' | 'cancelada') => {
    try {
      const { error } = await (supabase.from('interviews') as any)
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('id', interviewId)
      if (error) {
        setActionMessage(`Error al actualizar entrevista: ${error.message}`)
        return
      }
      setCompanyOps((prev) => ({
        ...prev,
        interviews: prev.interviews.map((item) => item.id === interviewId ? { ...item, status: nextStatus } : item),
      }))
      setActionMessage(`Entrevista actualizada a "${nextStatus}".`)
    } catch (err: any) {
      setActionMessage(`Error al actualizar entrevista: ${err.message}`)
    }
  }

  const openInterviewEditor = (interview: any) => {
    setEditingInterview(interview)
    setInterviewEditForm({
      scheduled_at: interview.scheduled_at ? new Date(interview.scheduled_at).toISOString().slice(0, 16) : '',
      location_or_link: interview.location_or_link || '',
      notes: interview.notes || '',
      modality: interview.modality || 'virtual',
      status: interview.status || 'propuesta',
    })
  }

  const handleSaveInterviewDetails = async () => {
    if (!editingInterview) return
    try {
      const { error } = await (supabase.from('interviews') as any)
        .update({
          scheduled_at: interviewEditForm.scheduled_at ? new Date(interviewEditForm.scheduled_at).toISOString() : null,
          location_or_link: interviewEditForm.location_or_link.trim() || null,
          notes: interviewEditForm.notes.trim() || null,
          modality: interviewEditForm.modality,
          status: interviewEditForm.status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', editingInterview.id)
      if (error) {
        setActionMessage(`Error al actualizar entrevista: ${error.message}`)
        return
      }
      setCompanyOps((prev) => ({
        ...prev,
        interviews: prev.interviews.map((item) =>
          item.id === editingInterview.id
            ? {
                ...item,
                scheduled_at: interviewEditForm.scheduled_at ? new Date(interviewEditForm.scheduled_at).toISOString() : null,
                location_or_link: interviewEditForm.location_or_link.trim() || null,
                notes: interviewEditForm.notes.trim() || null,
                modality: interviewEditForm.modality,
                status: interviewEditForm.status,
              }
            : item
        ),
      }))
      setEditingInterview(null)
      setActionMessage('Entrevista actualizada exitosamente.')
    } catch (err: any) {
      setActionMessage(`Error al actualizar entrevista: ${err.message}`)
    }
  }

  const filteredRecommendations = recommendations.filter((rec) => {
    if (recStatusFilter === 'pendientes' && rec.status !== 'pendiente') return false
    if (recStatusFilter === 'visibles' && rec.status !== 'visible') return false
    if (recStatusFilter === 'ocultas' && rec.status !== 'oculto') return false
    if (recStatusFilter === 'caducadas' && rec.status !== 'caducada') return false
    if (recStatusFilter === 'anonimas' && rec.from_user_id !== null) return false

    if (recSearch.trim()) {
      const targetProfile = profiles.find((p) => p.id === rec.to_profile_id)
      const term = recSearch.toLowerCase()
      const matchesTarget = targetProfile?.name?.toLowerCase().includes(term) || targetProfile?.slug?.toLowerCase().includes(term)
      const matchesAuthor = rec.from_name?.toLowerCase().includes(term)
      const matchesText = rec.text?.toLowerCase().includes(term) || rec.context?.toLowerCase().includes(term)
      if (!matchesTarget && !matchesAuthor && !matchesText) return false
    }

    return true
  })

  const filteredUnconfirmed = unconfirmedRegistrations
    .filter((reg: any) => {
      if (unconfirmedFilter !== 'todos' && reg.status !== unconfirmedFilter) return false
      if (unconfirmedSearch.trim()) {
        const q = unconfirmedSearch.trim().toLowerCase()
        const matchName = (reg.name || '').toLowerCase().includes(q)
        const matchEmail = (reg.email || '').toLowerCase().includes(q)
        if (!matchName && !matchEmail) return false
      }
      return true
    })
    .sort((a: any, b: any) => {
      const daysA = Number(a.days_elapsed || 0)
      const daysB = Number(b.days_elapsed || 0)
      return unconfirmedSort === 'antiguedad_desc' ? daysB - daysA : daysA - daysB
    })

  const pendingReviewsCount = recommendations.filter((r) => r.status === 'pendiente').length

  const profileMap = new Map(profiles.map((p) => [p.id, p]))

  // Agrupar aceptaciones legales por user_id
  const legalAcceptancesByUser = new Map<string, any[]>()
  legalAcceptances.forEach((acc) => {
    const list = legalAcceptancesByUser.get(acc.user_id) || []
    list.push(acc)
    legalAcceptancesByUser.set(acc.user_id, list)
  })

  // Mapear cada perfil con su estado legal comprobable
  const legalUsersList = profiles.map((p) => {
    const userAccs = legalAcceptancesByUser.get(p.id) || []
    const currentAcc = userAccs.find((a) => a.terms_version === CURRENT_TERMS_VERSION && a.is_of_legal_age === true)
    const latestAnyAcc = userAccs.length > 0 ? userAccs[0] : null

    let status: 'vigente' | 'anterior' | 'pendiente' = 'pendiente'
    if (currentAcc) {
      status = 'vigente'
    } else if (latestAnyAcc) {
      status = 'anterior'
    }

    return {
      profile: p,
      status,
      currentAcceptance: currentAcc || null,
      latestAcceptance: latestAnyAcc || null,
      allAcceptances: userAccs,
    }
  })

  const legalVigenteCount = legalUsersList.filter((u) => u.status === 'vigente').length
  const legalAnteriorCount = legalUsersList.filter((u) => u.status === 'anterior').length
  const legalPendienteCount = legalUsersList.filter((u) => u.status === 'pendiente').length

  const filteredLegalUsers = legalUsersList.filter((item) => {
    if (legalFilter !== 'todos' && item.status !== legalFilter) return false
    if (legalSearch.trim()) {
      const q = legalSearch.toLowerCase().trim()
      const matchName = (item.profile.name || '').toLowerCase().includes(q)
      const matchEmail = (item.profile.auth_email || '').toLowerCase().includes(q)
      const matchSlug = (item.profile.slug || '').toLowerCase().includes(q)
      if (!matchName && !matchEmail && !matchSlug) return false
    }
    return true
  })

  const filteredCompanyInquiries = companyOps.inquiries.filter((inq) => {
    if (companyOpsFilterType === 'entrevistas') return false
    if (companyOpsFilterStatus !== 'todos' && inq.status !== companyOpsFilterStatus) return false
    if (companyOpsSearch.trim()) {
      const q = companyOpsSearch.toLowerCase()
      const comp = profileMap.get(inq.company_id)
      const cand = profileMap.get(inq.profile_id)
      const matchComp = comp?.name?.toLowerCase().includes(q) || comp?.slug?.toLowerCase().includes(q)
      const matchCand = cand?.name?.toLowerCase().includes(q) || cand?.slug?.toLowerCase().includes(q)
      const matchMsg = inq.message?.toLowerCase().includes(q)
      if (!matchComp && !matchCand && !matchMsg) return false
    }
    return true
  })

  const filteredCompanyInterviews = companyOps.interviews.filter((itv) => {
    if (companyOpsFilterType === 'solicitudes') return false
    if (companyOpsFilterStatus !== 'todos' && itv.status !== companyOpsFilterStatus) return false
    if (companyOpsSearch.trim()) {
      const q = companyOpsSearch.toLowerCase()
      const host = profileMap.get(itv.host_id)
      const cand = profileMap.get(itv.candidate_id)
      const matchHost = host?.name?.toLowerCase().includes(q) || host?.slug?.toLowerCase().includes(q)
      const matchCand = cand?.name?.toLowerCase().includes(q) || cand?.slug?.toLowerCase().includes(q)
      const matchTitle = itv.title?.toLowerCase().includes(q)
      const matchNotes = itv.notes?.toLowerCase().includes(q)
      const matchLink = itv.location_or_link?.toLowerCase().includes(q)
      if (!matchHost && !matchCand && !matchTitle && !matchNotes && !matchLink) return false
    }
    return true
  })

  return (
    <div className="container py-8 md:py-12 max-w-5xl mx-auto space-y-8">
      {/* Admin Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-6 border-b border-[var(--color-laburante-border)]">
        <div>
          <div className="flex items-center gap-2 text-indigo-600 mb-1">
            <ShieldAlert size={20} />
            <span className="text-xs font-bold uppercase tracking-wider">Panel de Moderación y Auditoría</span>
          </div>
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-[var(--color-laburante-text)]">
            Administración de LABURANTE
          </h1>
          <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-0.5">
            Sesión de administrador activa: <strong className="text-[var(--color-laburante-text)]">{user.email}</strong>
          </p>
        </div>

        <button
          onClick={loadData}
          disabled={loading}
          className="py-2 px-4 rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refrescar datos
        </button>
      </div>

      {actionMessage && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2 animate-in fade-in">
          <CheckCircle size={16} />
          {actionMessage}
        </div>
      )}

      {dashboardError && (
        <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">No se pudo actualizar el dashboard.</p>
            <p className="mt-0.5">{dashboardError}</p>
            {lastSuccessfulLoadAt && <p className="mt-1 text-[11px] text-rose-700/80">Se muestran los últimos datos válidos; última actualización: {new Date(lastSuccessfulLoadAt).toLocaleString('es-AR')}.</p>}
          </div>
        </div>
      )}

      {dashboardWarning && !dashboardError && (
        <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">Actualización parcial</p>
            <p className="mt-0.5">{dashboardWarning}</p>
          </div>
        </div>
      )}

      {/* Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
        <div className="p-3 sm:p-4 rounded-2xl border border-indigo-200 bg-indigo-50/60">
          <p className="text-xs text-indigo-700 font-medium">Cuentas Auth</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-indigo-900 mt-1">
            {dashboardMetric(authUsers.length, authUsersLoaded)}
          </p>
          <p className="mt-1 text-[10px] text-indigo-800/70">Usuarios registrados en Auth</p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">Perfiles registrados</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-[var(--color-laburante-text)] mt-1">
            {dashboardMetric(profiles.length)}
          </p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-indigo-200 bg-indigo-50/60">
          <p className="text-xs text-indigo-700 font-medium">Cuentas Empresa</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-indigo-900 mt-1">{dashboardMetric(profiles.filter((p) => p.account_type === 'empresa').length)}</p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">Perfiles activos</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-emerald-600 mt-1">
            {dashboardMetric(profiles.filter((p) => p.status === 'activo').length)}
          </p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">Privados / Pausados</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-amber-600 mt-1">
            {dashboardMetric(profiles.filter((p) => p.status === 'oculto').length)}
          </p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">WhatsApp Verificados</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-emerald-700 mt-1">
            {dashboardMetric(profiles.filter((p) => p.whatsapp_verified).length)}
          </p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">Verificaciones pendientes</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-indigo-600 mt-1">
            {dashboardMetric(pendingWaCount)}
          </p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-amber-200 bg-amber-50/60">
          <p className="text-xs text-amber-800 font-medium">Completitud promedio</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-amber-900 mt-1">{dashboardMetric(`${averageProfileCompletion}%`)}</p>
        </div>
        <div className="p-3 sm:p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
          <p className="text-xs text-[var(--color-laburante-text-muted)] font-medium">Bajas registradas</p>
          <p className="font-heading text-xl sm:text-2xl font-bold text-rose-600 mt-1">
            {dashboardMetric(deletions.length)}
          </p>
        </div>
      </div>

      {/* Dashboard Grid (when no module is selected) */}
      {!activeTab && (
        <div className="space-y-4 sm:space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-heading text-lg font-bold text-[var(--color-laburante-text)]">
                Módulos de administración
              </h2>
              <p className="text-xs text-[var(--color-laburante-text-secondary)]">
                Seleccioná una sección para gestionar la plataforma o auditar registros.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2 sm:gap-3 [&>button>div:last-child>p]:hidden sm:[&>button>div:last-child>p]:block">
            {/* 1. Edad y aceptación legal */}
            <button
              type="button"
              onClick={() => setActiveTab('legal')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 hover:border-indigo-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-indigo-600 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Scale size={18} />
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-200">
                    {legalVigenteCount} vigentes
                  </span>
                  {legalPendienteCount > 0 && (
                    <span className="text-[10px] text-amber-700 font-semibold">
                      {legalPendienteCount} pendientes
                    </span>
                  )}
                </div>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-indigo-950 group-hover:text-indigo-900 flex items-center gap-1.5">
                  Edad y aceptación legal
                </h3>
                <p className="text-xs text-indigo-950/70 mt-1 leading-relaxed">
                  Auditoría de mayoría de edad (18+), términos vigentes y fechas de aceptación registradas.
                </p>
              </div>
            </button>

            {/* 2. Métricas y Analytics */}
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-slate-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-900 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <BarChart3 size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
                  {completionRate}% completados
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Métricas y Operatoria
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Embudo de solicitudes, pedidos presupuestados y análisis del flujo de trabajo.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('engagement')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-cyan-200 bg-cyan-50/40 hover:bg-cyan-50 hover:border-cyan-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-cyan-700 text-white shadow-xs group-hover:scale-105 transition-transform"><TrendingUp size={18} /></div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-cyan-100 text-cyan-900">Semanal</span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-cyan-950">Crecimiento y cohortes</h3>
                <p className="text-xs text-cyan-950/70 mt-1 leading-relaxed">Conexiones registradas por cohorte de alta, con límites explícitos de la medición.</p>
              </div>
            </button>

            {/* Mapa de presencia */}
            <button
              type="button"
              onClick={() => setActiveTab('presence')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-orange-200 bg-orange-50/40 hover:bg-orange-50 hover:border-orange-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-orange-500 text-white shadow-xs group-hover:scale-105 transition-transform"><MapPinned size={18} /></div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-100 text-orange-900">24 jurisdicciones</span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-orange-950">Mapa de presencia</h3>
                <p className="text-xs text-orange-950/70 mt-1 leading-relaxed">Visualizá dónde hay profesionales activos publicados, sin exponer perfiles individuales.</p>
              </div>
            </button>

            {/* 3. Pedidos */}
            <button
              type="button"
              onClick={() => setActiveTab('jobs')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-slate-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-800 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <ClipboardList size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800">
                  {jobRequests.length} pedidos
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Pedidos de trabajo
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Gestión y seguimiento de solicitudes de presupuesto, acuerdos y reclamos asociados.
                </p>
              </div>
            </button>

            {/* 4. Verificaciones WhatsApp */}
            <button
              type="button"
              onClick={() => setActiveTab('verifications')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-emerald-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-emerald-600 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <ShieldCheck size={18} />
                </div>
                {pendingWaCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-300">
                    {pendingWaCount} pendientes
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                    Al día
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Verificaciones WhatsApp
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Revisión y certificación de números telefónicos solicitados por profesionales.
                </p>
              </div>
            </button>

            {/* 5. Confirmaciones de correo */}
            <button
              type="button"
              onClick={() => setActiveTab('confirmations')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-amber-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-amber-600 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Mail size={18} />
                </div>
                {unconfirmedRegistrations.length > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    {unconfirmedRegistrations.length} esperando
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                    0 pendientes
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Confirmaciones de correo
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Altas pendientes de validación, reenvíos asistidos y limpieza de cuentas abandonadas.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => { setActiveTab('support'); void loadSupportTickets() }}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-amber-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-amber-600 text-white shadow-xs group-hover:scale-105 transition-transform"><LifeBuoy size={18} /></div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900">Casos</span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">Soporte</h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">Casos con historial, clasificación, estados y adjuntos autorizados.</p>
              </div>
            </button>

            {/* Usuarios por recuperar */}
            <button
              type="button"
              onClick={() => setActiveTab('recovery')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-rose-200 bg-rose-50/40 hover:bg-rose-50 hover:border-rose-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-rose-600 text-white shadow-xs group-hover:scale-105 transition-transform"><AlertCircle size={18} /></div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-900 border border-rose-200">
                  {dashboardMetric(recoverySummary.rows.length, authUsersLoaded)}
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-rose-950">Usuarios por recuperar</h3>
                <p className="text-xs text-rose-950/70 mt-1 leading-relaxed">Cuentas Auth sin perfil, perfiles incompletos y tarjetas pendientes, sin contar dos veces.</p>
              </div>
            </button>

            {/* 7. Empresas y planes */}
            <button
              type="button"
              onClick={() => setActiveTab('companies')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-indigo-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-800 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Building2 size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900">
                  {profiles.filter((p) => p.account_type === 'empresa').length} empresas
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Cuentas Empresa
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Administración de organizaciones, planes corporativos y permisos de contratación.
                </p>
              </div>
            </button>

            {/* 8. Operaciones Empresa */}
            <button
              type="button"
              onClick={() => { setActiveTab('company_ops'); loadCompanyOperations() }}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-indigo-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-800 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Briefcase size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800">
                  {companyOps.inquiries.length + companyOps.interviews.length} registros
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Operaciones de Empresa
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Consultas directas a candidatos, entrevistas agendadas y estados de selección.
                </p>
              </div>
            </button>

            {/* 9. Reportes y denuncias */}
            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-rose-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-rose-600 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <AlertTriangle size={18} />
                </div>
                {pendingReportsCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                    {pendingReportsCount} pendientes
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                    0 pendientes
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Reportes y moderación
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Denuncias de usuarios, perfiles reportados y solicitudes en revisión.
                </p>
              </div>
            </button>

            {/* 10. Perfiles de usuario */}
            <button
              type="button"
              onClick={() => setActiveTab('profiles')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-slate-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-900 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Users size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800">
                  {profiles.length} perfiles
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Directorio de Perfiles
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Búsqueda, edición administrativa, reseteo de claves y visibilidad de usuarios.
                </p>
              </div>
            </button>

            {/* 11. Bajas y Motivos */}
            <button
              type="button"
              onClick={() => setActiveTab('deletions')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-rose-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-rose-700 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Trash2 size={18} />
                </div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800">
                  {deletions.length} bajas
                </span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Bajas de cuentas
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Registro de bajas voluntarias, motivos declarados y feedback de egreso.
                </p>
              </div>
            </button>

            {/* 12. Reseñas y recomendaciones */}
            <button
              type="button"
              onClick={() => setActiveTab('reviews')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-amber-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-amber-500 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <Star size={18} />
                </div>
                {pendingReviewsCount > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                    {pendingReviewsCount} pendientes
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600">
                    {recommendations.length} total
                  </span>
                )}
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Reseñas y testimonios
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Moderación, aprobación y auditoría de recomendaciones entre usuarios.
                </p>
              </div>
            </button>

            {/* 13. Auditoría administrativa */}
            <button
              type="button"
              onClick={() => { setActiveTab('audit'); setAdminAuditPage(1) }}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 hover:border-indigo-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-indigo-700 text-white shadow-xs group-hover:scale-105 transition-transform"><ClipboardList size={18} /></div>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-900">{adminAuditTotal} eventos</span>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-indigo-950">Auditoría administrativa</h3>
                <p className="text-xs text-indigo-950/70 mt-1 leading-relaxed">Historial privado y paginado de cambios sensibles, actor, motivo y resultado.</p>
              </div>
            </button>

            {/* 14. Configuración operativa */}
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className="group p-3 sm:p-4 min-h-[124px] sm:min-h-[146px] rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] hover:border-slate-300 text-left transition-all duration-200 shadow-2xs hover:shadow-md cursor-pointer flex flex-col justify-between gap-2 sm:gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="p-2 sm:p-2.5 rounded-xl bg-slate-700 text-white shadow-xs group-hover:scale-105 transition-transform">
                  <KeyRound size={18} />
                </div>
              </div>
              <div>
                <h3 className="font-heading font-bold text-base text-[var(--color-laburante-text)]">
                  Configuración operativa
                </h3>
                <p className="text-xs text-[var(--color-laburante-text-secondary)] mt-1 leading-relaxed">
                  Canales oficiales de WhatsApp, contacto institucional y variables globales.
                </p>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* Navigation Bar when inside a specific module */}
      {activeTab && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-[var(--color-laburante-surface-alt)]/60 border border-[var(--color-laburante-border)] p-3 sm:px-4 rounded-2xl">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--color-laburante-surface)] hover:bg-white text-xs font-bold text-[var(--color-laburante-text)] border border-[var(--color-laburante-border)] transition-colors shadow-2xs cursor-pointer"
            >
              <ArrowLeft size={14} />
              Volver al panel principal
            </button>
            <div className="h-4 w-px bg-[var(--color-laburante-border)] hidden sm:block" />
            <span className="text-xs font-semibold text-[var(--color-laburante-text-secondary)]">
              Módulo activo: <strong className="text-[var(--color-laburante-text)] capitalize">
                {activeTab === 'legal' && 'Edad y aceptación legal'}
                {activeTab === 'analytics' && 'Métricas y Operatoria'}
                {activeTab === 'recovery' && 'Usuarios por recuperar'}
                {activeTab === 'engagement' && 'Crecimiento y cohortes'}
                {activeTab === 'presence' && 'Mapa de presencia'}
                {activeTab === 'jobs' && 'Pedidos de trabajo'}
                {activeTab === 'verifications' && 'Verificaciones WhatsApp'}
                {activeTab === 'confirmations' && 'Confirmaciones de correo'}
                {activeTab === 'support' && 'Casos de soporte'}
                {activeTab === 'companies' && 'Cuentas Empresa'}
                {activeTab === 'company_ops' && 'Operaciones Empresa'}
                {activeTab === 'reports' && 'Reportes y moderación'}
                {activeTab === 'profiles' && 'Directorio de Perfiles'}
                {activeTab === 'deletions' && 'Bajas de cuentas'}
                {activeTab === 'reviews' && 'Reseñas'}
                {activeTab === 'audit' && 'Auditoría administrativa'}
                {activeTab === 'settings' && 'Configuración operativa'}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto pb-1 sm:pb-0 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab(null)}
              className="text-[11px] text-[var(--color-laburante-text-muted)] hover:text-[var(--color-laburante-text)] underline cursor-pointer"
            >
              Ver todos los módulos
            </button>
          </div>
        </div>
      )}

      {activeTab === 'legal' && (
        <div className="space-y-6">
          {/* Header informativo y de alcance legal */}
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
            <div className="flex items-center gap-2 text-indigo-900">
              <Scale size={20} />
              <h2 className="font-heading text-lg font-bold">Auditoría de mayoría de edad y aceptación legal</h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-indigo-950/80">
              Registro inmutable de aceptaciones de Términos y Condiciones y declaración expresa de ser mayor de 18 años.
              Versión vigente actual del sistema: <strong className="font-mono bg-indigo-100 text-indigo-900 px-1.5 py-0.5 rounded text-[11px]">{CURRENT_TERMS_VERSION}</strong>.
            </p>
            <div className="mt-3 text-[11px] leading-relaxed text-indigo-900/70 border-t border-indigo-200/60 pt-2 flex items-center gap-1.5">
              <span>ℹ️</span>
              <span>
                <strong>Criterio de auditoría:</strong> La ausencia de registro refleja cuentas creadas con anterioridad a la implementación del registro inmutable o pendientes de revalidación. La manifestación es voluntaria del usuario y no constituye comprobación biométrica ni documental de identidad.
              </span>
            </div>
          </div>

          {/* Tarjetas de métricas del módulo */}
          <div className="grid gap-3 sm:grid-cols-4">
            <article className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-4 shadow-2xs">
              <p className="text-xs font-semibold text-[var(--color-laburante-text-muted)]">Usuarios en directorio</p>
              <p className="mt-1 font-heading text-2xl font-extrabold text-[var(--color-laburante-text)]">{profiles.length}</p>
              <p className="text-[11px] text-[var(--color-laburante-text-secondary)] mt-1">Total de perfiles registrados</p>
            </article>

            <article className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-2xs">
              <p className="text-xs font-semibold text-emerald-900">Aceptación vigente (18+)</p>
              <p className="mt-1 font-heading text-2xl font-extrabold text-emerald-950">{legalVigenteCount}</p>
              <p className="text-[11px] text-emerald-800 mt-1">Con versión {CURRENT_TERMS_VERSION}</p>
            </article>

            <article className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-2xs">
              <p className="text-xs font-semibold text-amber-900">Versión anterior</p>
              <p className="mt-1 font-heading text-2xl font-extrabold text-amber-950">{legalAnteriorCount}</p>
              <p className="text-[11px] text-amber-800 mt-1">Aceptaron versiones previas</p>
            </article>

            <article className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 shadow-2xs">
              <p className="text-xs font-semibold text-slate-700">Sin registro / Pendiente</p>
              <p className="mt-1 font-heading text-2xl font-extrabold text-slate-900">{legalPendienteCount}</p>
              <p className="text-[11px] text-slate-600 mt-1">Cuentas históricas o sin registrar</p>
            </article>
          </div>

          {/* Filtros y búsqueda */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-[var(--color-laburante-surface)] border border-[var(--color-laburante-border)] p-4 rounded-2xl shadow-2xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'todos', label: 'Todos', count: legalUsersList.length },
                  { key: 'vigente', label: 'Vigentes (18+)', count: legalVigenteCount },
                  { key: 'anterior', label: 'Versión previa', count: legalAnteriorCount },
                  { key: 'pendiente', label: 'Sin registro', count: legalPendienteCount },
                ] as const
              ).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setLegalFilter(f.key)
                    setLegalPage(1)
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    legalFilter === f.key
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)] hover:text-[var(--color-laburante-text)]'
                  }`}
                >
                  {f.label} ({f.count})
                </button>
              ))}
            </div>

            <div className="relative min-w-[240px] sm:w-72">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar por nombre, slug o correo..."
                value={legalSearch}
                onChange={(e) => {
                  setLegalSearch(e.target.value)
                  setLegalPage(1)
                }}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-[var(--color-laburante-text)] focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* Tabla de auditoría */}
          <div className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] overflow-hidden shadow-2xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/60 text-[var(--color-laburante-text-muted)] font-semibold uppercase text-[10px] tracking-wider">
                    <th className="py-3 px-4">Usuario / Cuenta</th>
                    <th className="py-3 px-4">Tipo de cuenta</th>
                    <th className="py-3 px-4">Mayoría de edad (18+)</th>
                    <th className="py-3 px-4">Versión de términos</th>
                    <th className="py-3 px-4">Fecha y hora (UTC / Local)</th>
                    <th className="py-3 px-4 text-right">Historial</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-laburante-border)]">
                  {filteredLegalUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[var(--color-laburante-text-muted)]">
                        No se encontraron usuarios que coincidan con los filtros aplicados.
                      </td>
                    </tr>
                  ) : (
                    filteredLegalUsers
                      .slice((legalPage - 1) * 20, legalPage * 20)
                      .map(({ profile, status, currentAcceptance, latestAcceptance, allAcceptances }) => {
                        const accToDisplay = currentAcceptance || latestAcceptance
                        return (
                          <tr key={profile.id} className="hover:bg-[var(--color-laburante-surface-alt)]/40 transition-colors">
                            {/* Usuario */}
                            <td className="py-3.5 px-4">
                              <div className="font-semibold text-[var(--color-laburante-text)]">
                                {profile.name || 'Sin nombre'}
                              </div>
                              <div className="text-[11px] text-[var(--color-laburante-text-muted)] font-mono">
                                {profile.slug ? `@${profile.slug}` : profile.id.slice(0, 8)}
                              </div>
                              {profile.auth_email && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {profile.auth_email}
                                </div>
                              )}
                            </td>

                            {/* Tipo de cuenta */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <span className="capitalize px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-700">
                                {profile.account_type === 'empresa' ? 'Empresa' : 'Personal'}
                              </span>
                            </td>

                            {/* Mayoría de edad (18+) */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {status === 'vigente' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200">
                                  <CheckCircle size={12} />
                                  Declaró +18 años
                                </span>
                              ) : status === 'anterior' ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-amber-100 text-amber-900 border border-amber-200">
                                  <Clock size={12} />
                                  Registrado previo
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                                  <AlertCircle size={12} />
                                  Pendiente / Previa a regla
                                </span>
                              )}
                            </td>

                            {/* Versión de términos */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {status === 'vigente' && currentAcceptance ? (
                                <span className="font-mono text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 font-semibold text-[11px]">
                                  {currentAcceptance.terms_version} (Vigente)
                                </span>
                              ) : status === 'anterior' && latestAcceptance ? (
                                <span className="font-mono text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200 text-[11px]">
                                  {latestAcceptance.terms_version} (Anterior)
                                </span>
                              ) : (
                                <span className="text-[11px] text-[var(--color-laburante-text-muted)] italic">
                                  Sin registro
                                </span>
                              )}
                            </td>

                            {/* Fecha y hora */}
                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {accToDisplay ? (
                                <div>
                                  <div className="text-[11px] text-[var(--color-laburante-text)] font-medium">
                                    {new Date(accToDisplay.accepted_at).toLocaleDateString('es-AR', {
                                      day: '2-digit',
                                      month: '2-digit',
                                      year: 'numeric',
                                    })}
                                  </div>
                                  <div className="text-[10px] text-[var(--color-laburante-text-muted)]">
                                    {new Date(accToDisplay.accepted_at).toLocaleTimeString('es-AR', {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })} hs
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-[var(--color-laburante-text-muted)] italic">
                                  No disponible
                                </span>
                              )}
                            </td>

                            {/* Historial / Registros */}
                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              {allAcceptances.length > 0 ? (
                                <span className="text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded-full">
                                  {allAcceptances.length} {allAcceptances.length === 1 ? 'registro' : 'registros'}
                                </span>
                              ) : (
                                <span className="text-[11px] text-slate-400">0</span>
                              )}
                            </td>
                          </tr>
                        )
                      })
                  )}
                </tbody>
              </table>
            </div>

            {/* Paginación */}
            {filteredLegalUsers.length > 20 && (
              <div className="p-4 border-t border-[var(--color-laburante-border)] flex items-center justify-between text-xs">
                <span className="text-[var(--color-laburante-text-muted)]">
                  Mostrando {(legalPage - 1) * 20 + 1} - {Math.min(legalPage * 20, filteredLegalUsers.length)} de {filteredLegalUsers.length} usuarios
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={legalPage === 1}
                    onClick={() => setLegalPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1 rounded-lg border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] disabled:opacity-40 cursor-pointer"
                  >
                    Anterior
                  </button>
                  <span className="px-2 font-bold text-slate-700">
                    Página {legalPage} de {Math.ceil(filteredLegalUsers.length / 20)}
                  </span>
                  <button
                    type="button"
                    disabled={legalPage >= Math.ceil(filteredLegalUsers.length / 20)}
                    onClick={() => setLegalPage((p) => p + 1)}
                    className="px-3 py-1 rounded-lg border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] disabled:opacity-40 cursor-pointer"
                  >
                    Siguiente
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'analytics' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
            <div className="flex items-center gap-2 text-indigo-800"><TrendingUp size={18} /><h2 className="font-heading text-lg font-bold">Vista operativa de LABURANTE</h2></div>
            <p className="mt-1 text-xs leading-relaxed text-indigo-950/75">Indicadores reales para entender dónde se generan pedidos, presupuestos y casos sin cierre. Se actualiza junto con “Refrescar datos”.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[['Pedidos de presupuesto', jobRequests.length, 'bg-white'], ['Con presupuesto', budgetedJobs, 'bg-amber-50'], ['Casos cerrados', closedJobs, 'bg-emerald-50'], ['Cierres pendientes', unresolvedCases, 'bg-rose-50']].map(([label, value, tone]) => <article key={String(label)} className={`rounded-2xl border border-[var(--color-laburante-border)] ${tone} p-5`}><p className="text-xs font-semibold text-[var(--color-laburante-text-muted)]">{label}</p><p className="mt-2 font-heading text-3xl font-extrabold text-[var(--color-laburante-text)]">{value}</p></article>)}
          </div>
          <div className="grid gap-5 lg:grid-cols-[1.2fr_.8fr]">
            <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5">
              <div className="flex items-center justify-between gap-3"><h3 className="font-heading font-bold">Embudo de solicitudes</h3><span className="text-xs font-bold text-indigo-700">{completionRate}% cerradas</span></div>
              <div className="mt-5 space-y-3">{[['solicitado', 'Solicitadas', 'bg-indigo-500'], ['presupuestado', 'Presupuestadas', 'bg-amber-500'], ['aceptado', 'Aceptadas', 'bg-cyan-500'], ['en_progreso', 'En progreso', 'bg-violet-500'], ['completado', 'Completadas', 'bg-emerald-500'], ['cancelado', 'Canceladas', 'bg-rose-500']].map(([key, label, color]) => { const count = jobStatusCounts[key] || 0; const width = jobRequests.length ? Math.max(4, Math.round((count / jobRequests.length) * 100)) : 4; return <div key={key}><div className="mb-1 flex justify-between text-xs"><span className="font-semibold">{label}</span><span className="text-[var(--color-laburante-text-muted)]">{count}</span></div><div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${color}`} style={{ width: `${width}%` }} /></div></div> })}</div>
            </section>
            <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5"><h3 className="font-heading font-bold">Lectura rápida</h3><div className="mt-4 space-y-3 text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]"><p><strong className="text-[var(--color-laburante-text)]">Presupuestos:</strong> {budgetedJobs} de {jobRequests.length} pedidos recibieron una propuesta.</p><p><strong className="text-[var(--color-laburante-text)]">Cierre:</strong> {unresolvedCases} casos completados todavía necesitan respuesta de una de las partes.</p><p><strong className="text-[var(--color-laburante-text)]">Empresas:</strong> {profiles.filter((p) => p.account_type === 'empresa').length} cuentas registradas para búsquedas y proyectos.</p></div></section>
          </div>
        </div>
      )}

      {activeTab === 'recovery' && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5">
            <div className="flex items-center gap-2 text-rose-900"><AlertCircle size={18} /><h2 className="font-heading text-lg font-bold">Usuarios por recuperar</h2></div>
            <p className="mt-1 text-xs leading-relaxed text-rose-950/75">Clasificación operativa derivada de Auth, profiles y profile_cards. Cada cuenta entra en una sola categoría principal; no se envían mensajes ni se modifica ningún registro desde esta vista.</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {([
              ['auth_without_profile', 'Auth sin perfil'],
              ['profile_partially_loaded', 'Perfil parcial'],
              ['whatsapp_verified_profile_incomplete', 'WhatsApp + incompleto'],
              ['profile_complete_card_pending', 'Tarjeta pendiente'],
              ['inconsistent_record', 'Inconsistentes'],
            ] as const).map(([category, label]) => (
              <button key={category} type="button" onClick={() => setRecoveryFilter(category)} className={`rounded-2xl border p-4 text-left transition-colors ${recoveryFilter === category ? 'border-rose-400 bg-rose-50' : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)]'}`}>
                <p className="text-xs font-semibold text-[var(--color-laburante-text-muted)]">{label}</p>
                <p className="mt-1 font-heading text-2xl font-extrabold text-[var(--color-laburante-text)]">{dashboardMetric(recoverySummary.counts[category], authUsersLoaded)}</p>
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold text-[var(--color-laburante-text)]">Fuente de conciliación</p>
              <p className="mt-1 text-[11px] text-[var(--color-laburante-text-secondary)]">Auth: {dashboardMetric(authUsers.length, authUsersLoaded)} · profiles: {dashboardMetric(profiles.length)} · diferencia: {dashboardMetric(authUsers.length - profiles.length, authUsersLoaded)}</p>
            </div>
            <select value={recoveryFilter} onChange={(event) => setRecoveryFilter(event.target.value as typeof recoveryFilter)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs">
              <option value="todos">Todas las categorías</option>
              <option value="auth_without_profile">Auth sin perfil</option>
              <option value="profile_partially_loaded">Perfil parcial</option>
              <option value="whatsapp_verified_profile_incomplete">WhatsApp + incompleto</option>
              <option value="profile_complete_card_pending">Tarjeta pendiente</option>
              <option value="inconsistent_record">Inconsistentes</option>
            </select>
          </div>

          {!authUsersLoaded ? (
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">La conciliación Auth todavía no está disponible. Actualizá el panel para reintentar.</div>
          ) : recoveryRows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">No hay registros en esta categoría.</div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="border-b border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-muted)]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Cuenta</th>
                    <th className="px-4 py-3 font-semibold">Registro</th>
                    <th className="px-4 py-3 font-semibold">Perfil</th>
                    <th className="px-4 py-3 font-semibold">Profesional</th>
                    <th className="px-4 py-3 font-semibold">WhatsApp</th>
                    <th className="px-4 py-3 font-semibold">Tarjeta</th>
                    <th className="px-4 py-3 font-semibold">Etapa pendiente</th>
                    <th className="px-4 py-3 font-semibold">Última actividad conocida</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-laburante-border)]">
                  {recoveryRows.map((row) => (
                    <tr key={`${row.category}-${row.userId}`}>
                      <td className="px-4 py-3"><p className="font-semibold">{row.name}</p><p className="mt-1 font-mono text-[10px] text-[var(--color-laburante-text-muted)]">{row.userId}</p></td>
                      <td className="px-4 py-3 whitespace-nowrap">{row.createdAt ? new Date(row.createdAt).toLocaleDateString('es-AR') : '—'}</td>
                      <td className="px-4 py-3">{row.hasProfile ? (row.basicInfoLoaded ? 'Básico cargado' : 'Vacío') : 'No existe'}</td>
                      <td className="px-4 py-3">{row.professionalInfoLoaded ? 'Cargada' : 'Pendiente'}</td>
                      <td className="px-4 py-3">{row.whatsappVerified ? 'Verificado' : 'Pendiente'}</td>
                      <td className="px-4 py-3">{row.cardPublished ? 'Publicada' : row.cardCreated ? 'Creada' : 'No creada'}</td>
                      <td className="px-4 py-3"><span className="rounded-full bg-rose-50 px-2 py-1 text-[10px] font-semibold text-rose-800">{describeAdminRecoveryCategory(row.category)}</span><p className="mt-1 text-[11px] text-[var(--color-laburante-text-secondary)]">{row.stage}</p></td>
                      <td className="px-4 py-3 whitespace-nowrap">{row.lastActivityAt ? new Date(row.lastActivityAt).toLocaleString('es-AR') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'engagement' && (
        <GrowthCohorts />
      )}

      {activeTab === 'presence' && <ProvincePresenceMap />}

      {activeTab === 'jobs' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs text-indigo-950">
            <p className="font-bold">Pedidos administrables</p>
            <p className="mt-1 leading-relaxed">Consultá el contexto completo del pedido y aplicá únicamente acciones administrativas registradas.</p>
          </div>
          {jobRequests.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">No hay pedidos disponibles.</div>
          ) : (
            <div className="space-y-3">
              {jobRequests.map((job) => (
                <article key={job.id} className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-heading font-bold text-sm">{job.title}</h3>
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-800">{job.status}</span>
                        {job.archived_at && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-bold uppercase text-gray-700">Archivado</span>}
                      </div>
                      <p className="truncate text-[11px] text-[var(--color-laburante-text-muted)]">ID: {job.id}</p>
                      <p className="text-xs text-[var(--color-laburante-text-secondary)]">Cliente: {job.client_profile?.name || job.client_name || 'Sin perfil'} · Profesional: {job.professional_profile?.name || 'Sin perfil'}</p>
                      <p className="text-[11px] text-[var(--color-laburante-text-muted)]">{new Date(job.created_at).toLocaleDateString()} · Reportes vinculados: {job.linked_reports?.length || 0}</p>
                    </div>
                    <button type="button" onClick={() => openJobDetails(job)} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-indigo-700 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-800"><Eye size={14} /> Ver pedido</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: WhatsApp Verification Requests */}
      {activeTab === 'verifications' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 text-xs text-indigo-950 space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-indigo-900">
              <ShieldCheck size={15} className="text-indigo-600" />
              Solicitudes de verificación de WhatsApp
            </p>
            <p className="text-[11px] text-indigo-800 leading-relaxed">
              Los profesionales envían un mensaje con su nombre y código único a la Línea Oficial de WhatsApp. Comprobá la referencia unívoca en el panel y aprobá la certificación para el perfil correspondiente.
            </p>
          </div>

          {/* Filtros y búsqueda */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1">
              <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                placeholder="Buscar por referencia (LB-...), nombre o teléfono..."
                value={waSearch}
                onChange={(e) => setWaSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] focus:outline-hidden focus:border-indigo-500"
              />
            </div>
            <div className="flex items-center gap-1 overflow-x-auto">
              {(['todos', 'pendiente', 'aprobado', 'rechazado'] as const).map((filterStatus) => {
                const count = filterStatus === 'todos'
                  ? waRequests.length
                  : waRequests.filter((r) => r.status === filterStatus).length
                return (
                  <button
                    key={filterStatus}
                    type="button"
                    onClick={() => setWaStatusFilter(filterStatus)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize transition-colors whitespace-nowrap cursor-pointer ${
                      waStatusFilter === filterStatus
                        ? 'bg-indigo-700 text-white'
                        : 'bg-[var(--color-laburante-surface)] text-[var(--color-laburante-text-secondary)] border border-[var(--color-laburante-border)] hover:bg-slate-50'
                    }`}
                  >
                    {filterStatus === 'todos' ? 'Todas' : filterStatus === 'pendiente' ? 'Pendientes' : filterStatus === 'aprobado' ? 'Aprobadas' : 'Rechazadas'} ({count})
                  </button>
                )
              })}
            </div>
          </div>

          {(() => {
            const filteredWaRequests = waRequests.filter((req) => {
              if (waStatusFilter !== 'todos' && req.status !== waStatusFilter) return false
              if (waSearch.trim()) {
                const q = waSearch.toLowerCase().trim()
                const qDigits = q.replace(/[^0-9]/g, '')
                const matchName = (req.profile_name || '').toLowerCase().includes(q)
                const matchCode = (req.code || '').toLowerCase().includes(q)
                const matchPhone = qDigits && (req.phone_declared || '').replace(/[^0-9]/g, '').includes(qDigits)
                if (!matchName && !matchCode && !matchPhone) return false
              }
              return true
            })

            if (filteredWaRequests.length === 0) {
              return (
                <div className="p-10 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs text-[var(--color-laburante-text-secondary)]">
                  {waRequests.length === 0
                    ? 'No hay solicitudes de verificación por el momento.'
                    : 'No se encontraron solicitudes que coincidan con la búsqueda o filtro.'}
                </div>
              )
            }

            return (
              <div className="space-y-3">
                {filteredWaRequests.map((req) => {
                  const requestsForProfile = waRequests.filter((r) => r.profile_id === req.profile_id)
                  const hasDuplicates = requestsForProfile.length > 1
                  const cleanCurrentPhone = (req.phone_declared || '').replace(/[^0-9]/g, '')
                  const samePhoneRequests = cleanCurrentPhone
                    ? waRequests.filter((r) => (r.phone_declared || '').replace(/[^0-9]/g, '') === cleanCurrentPhone && r.profile_id !== req.profile_id)
                    : []
                  const isExpired = req.expires_at ? new Date(req.expires_at).getTime() < Date.now() : false

                  return (
                    <div
                      key={req.id}
                      className={`p-5 rounded-2xl border bg-[var(--color-laburante-surface)] space-y-3 ${
                        req.status === 'pendiente'
                          ? isExpired
                            ? 'border-amber-400 bg-amber-50/20'
                            : 'border-indigo-300'
                          : 'border-[var(--color-laburante-border)]'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                              req.status === 'pendiente'
                                ? isExpired
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                                : req.status === 'aprobado'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {req.status === 'pendiente'
                              ? isExpired
                                ? '⚠️ Vencida'
                                : '⏳ Pendiente'
                              : req.status === 'aprobado'
                              ? '✅ Aprobada'
                              : '❌ Rechazada'}
                          </span>
                          {hasDuplicates && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200" title="Historial de solicitudes registradas para este perfil">
                              Total solicitudes este perfil: {requestsForProfile.length}
                            </span>
                          )}
                          {samePhoneRequests.length > 0 && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200" title="Mismo número telefónico utilizado en otra cuenta">
                              Mismo teléfono en otra cuenta ({samePhoneRequests.length})
                            </span>
                          )}
                          <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                            {req.profile_name}
                          </h4>
                          {req.profile_slug && (
                            <Link to={`/p/${req.profile_slug}`} target="_blank" className="text-[11px] text-[var(--color-laburante-indigo)] hover:underline">
                              @{req.profile_slug}
                            </Link>
                          )}
                        </div>
                        <span className="text-xs text-[var(--color-laburante-text-muted)]">
                          Solicitud: {new Date(req.created_at).toLocaleDateString()} {new Date(req.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                        <div>
                          <span className="text-[var(--color-laburante-text-muted)] block">Nombre del solicitante:</span>
                          <p className="font-bold text-[var(--color-laburante-text)]">{req.profile_name}</p>
                        </div>
                        <div>
                          <span className="text-[var(--color-laburante-text-muted)] block">Número de WhatsApp:</span>
                          <p className="font-bold text-[var(--color-laburante-text)] font-mono">{req.phone_declared}</p>
                        </div>
                        <div>
                          <span className="text-[var(--color-laburante-text-muted)] block">Referencia unívoca:</span>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="font-mono font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded-md">
                              {req.code}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(req.code)
                                setCopiedCode(req.code)
                                setTimeout(() => setCopiedCode(null), 2000)
                              }}
                              className="p-1 rounded-md text-gray-500 hover:text-indigo-700 hover:bg-indigo-50 cursor-pointer transition-colors"
                              title="Copiar referencia"
                            >
                              <Copy size={12} />
                            </button>
                            {copiedCode === req.code && (
                              <span className="text-[10px] text-emerald-600 font-semibold">¡Copiada!</span>
                            )}
                          </div>
                        </div>
                        <div>
                          <span className="text-[var(--color-laburante-text-muted)] block">Fecha de vencimiento:</span>
                          {req.expires_at ? (
                            <p className={`font-medium ${isExpired ? 'text-rose-600 font-bold' : 'text-[var(--color-laburante-text)]'}`}>
                              {new Date(req.expires_at).toLocaleDateString()} {new Date(req.expires_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              {isExpired && ' (Vencida)'}
                            </p>
                          ) : (
                            <p className="text-slate-500 font-medium">Sin vencimiento (histórica)</p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-laburante-border)]/50">
                        <div className="flex items-center gap-3">
                          {cleanCurrentPhone && (
                            <a
                              href={`https://wa.me/${cleanCurrentPhone}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 transition-colors"
                            >
                              <MessageCircle size={13} />
                              Abrir chat WhatsApp
                              <ExternalLink size={11} />
                            </a>
                          )}
                          {req.reviewed_at && (
                            <span className="text-[11px] text-[var(--color-laburante-text-muted)]">
                              Resuelta: {new Date(req.reviewed_at).toLocaleDateString()} {new Date(req.reviewed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>

                        {req.status === 'pendiente' && (
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleApproveWA(req)}
                              className="py-1.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
                            >
                              <Check size={14} />
                              Aprobar y Certificar ✓
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectWA(req)}
                              className="py-1.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                            >
                              <XCircle size={14} />
                              Rechazar
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })()}
        </div>
      )}

      {/* Tab: Confirmaciones y Registros Pendientes */}
      {activeTab === 'confirmations' && (
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-indigo-50/70 border border-indigo-200 text-indigo-950 space-y-3">
            <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
              <div>
                <p className="font-heading font-bold flex items-center gap-1.5 text-indigo-900"><RefreshCw size={15} /> Recuperación de cuentas por email</p>
                <p className="text-[11px] text-indigo-800 mt-1 leading-relaxed">Primero calculá la lista exacta y revisá nombres y correos. La vista previa no envía mensajes; el envío exige una segunda confirmación y respeta las preferencias de cada cuenta.</p>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button type="button" onClick={() => handlePreviewReactivationCampaign('auth_without_profile')} disabled={reactivationCampaignLoading || reactivationCampaignSending} className="py-2 px-3 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold disabled:opacity-50">{reactivationCampaignLoading ? 'Calculando…' : 'Auth sin perfil'}</button>
                <button type="button" onClick={() => handlePreviewReactivationCampaign('profile_incomplete')} disabled={reactivationCampaignLoading || reactivationCampaignSending} className="py-2 px-3 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-semibold disabled:opacity-50">{reactivationCampaignLoading ? 'Calculando…' : 'Perfil incompleto'}</button>
                <button type="button" onClick={handleSendReactivationCampaign} disabled={!reactivationCampaign || reactivationCampaignSending || reactivationCampaignLoading} className="py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50">{reactivationCampaignSending ? 'Enviando…' : 'Confirmar envío'}</button>
              </div>
            </div>
            {reactivationCampaign && <div className="rounded-xl bg-white/80 border border-indigo-200 p-3 space-y-2 text-[11px]">
              <p className="font-bold text-indigo-900">Vista previa: {reactivationCampaign.audience_label || 'destinatarios seleccionados'}</p>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-center">
                <div><strong className="block text-lg">{reactivationCampaign.eligible}</strong>Elegibles</div>
                <div><strong className="block text-lg">{reactivationCampaign.channels?.in_app || 0}</strong>Internas</div>
                <div><strong className="block text-lg">{reactivationCampaign.channels?.email || 0}</strong>Email</div>
                <div><strong className="block text-lg">{reactivationCampaign.channels?.email_excluded_by_preference || 0}</strong>Sin email</div>
                <div><strong className="block text-lg">{reactivationCampaign.channels?.push || 0}</strong>Push</div>
                <div><strong className="block text-lg">{reactivationCampaign.already_contacted || 0}</strong>Ya contactados</div>
              </div>
              <p><strong>Mensaje:</strong> {reactivationCampaign.title} — {reactivationCampaign.message}</p>
              <p><strong>Destino:</strong> {reactivationCampaign.link}</p>
              <div className="max-h-64 overflow-auto rounded-lg border border-indigo-100">
                <table className="w-full text-left">
                  <thead className="sticky top-0 bg-indigo-50 text-indigo-900"><tr><th className="px-2 py-1.5">Persona</th><th className="px-2 py-1.5">Correo</th><th className="px-2 py-1.5">Estado</th></tr></thead>
                  <tbody>{(reactivationCampaign.recipients || []).map((recipient: any) => <tr key={recipient.id} className="border-t border-indigo-50"><td className="px-2 py-1.5">{recipient.name}</td><td className="px-2 py-1.5 break-all">{recipient.email || 'Sin correo'}</td><td className="px-2 py-1.5">{recipient.email_enabled ? 'Se contactará' : 'Omitido por preferencia'}</td></tr>)}</tbody>
                </table>
              </div>
              {reactivationCampaign.result && <p className={reactivationCampaign.result.email_failed > 0 ? 'font-bold text-rose-700' : 'font-bold text-emerald-700'}><strong>Resultado:</strong> {reactivationCampaign.result.email_sent || 0} enviados, {reactivationCampaign.result.email_skipped || 0} omitidos, {reactivationCampaign.result.email_failed || 0} fallidos. {reactivationCampaign.result.email_failed > 0 ? 'Revisá y reintentá los fallidos.' : 'Proceso completado sin fallas de envío.'}</p>}
            </div>}
          </div>
          <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 text-xs text-amber-950 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="font-bold flex items-center gap-1.5 text-amber-900">
                <Mail size={15} className="text-amber-700" />
                Registros pendientes de confirmación de correo
              </p>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                Supervisión del ciclo de vida de cuentas registradas: Día 0 (Registro), Día 7 (Recordatorio 1), Día 14 (Recordatorio 2), Día 21+ (Candidato a limpieza solo si no presenta ninguna actividad ni rol protegido).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSimulateCleanup}
                disabled={cleanupSimulating}
                className="py-2 px-3.5 rounded-xl bg-amber-800 hover:bg-amber-900 text-white font-heading font-semibold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                title="Ejecutar simulación server-side de cuentas abandonadas sin borrar datos reales"
              >
                <RefreshCw size={13} className={cleanupSimulating ? 'animate-spin' : ''} />
                <span>{cleanupSimulating ? 'Evaluando...' : 'Simular Limpieza (dry_run)'}</span>
              </button>
              <button
                type="button"
                onClick={handleTriggerRemindersBatch}
                disabled={remindersBatchLoading}
                className="py-2 px-3.5 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white font-heading font-semibold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-2xs"
                title="Ejecutar pipeline real de recordatorios automáticos (mismo código que el scheduler diario)"
              >
                <Mail size={13} className={remindersBatchLoading ? 'animate-pulse' : ''} />
                <span>{remindersBatchLoading ? 'Ejecutando...' : 'Ejecutar ronda de recordatorios'}</span>
              </button>
            </div>
          </div>

          {cleanupResults && (
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-800 space-y-2">
              <div className="flex items-center justify-between font-bold">
                <span>Resultado de Simulación (dry_run): {cleanupResults.length} cuentas califican como abandonadas</span>
                <button
                  type="button"
                  onClick={() => setCleanupResults(null)}
                  className="text-[11px] text-slate-500 hover:underline cursor-pointer"
                >
                  Cerrar
                </button>
              </div>
              {cleanupResults.length === 0 ? (
                <p className="text-[11px] text-slate-600">No hay cuentas que cumplan estrictamente los criterios de registro abandonado (21+ días sin confirmar y sin ninguna actividad).</p>
              ) : (
                <ul className="space-y-1 list-disc list-inside text-[11px] text-slate-700">
                  {cleanupResults.map((r) => (
                    <li key={r.user_id}>
                      <strong>{r.name}</strong> ({r.email}) — Antigüedad: {r.days_elapsed} días — Estado: {r.action_taken}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {remindersBatchResult && (
            <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 space-y-1">
              <div className="flex items-center justify-between font-bold">
                <span>Resultado del lote de recordatorios</span>
                <button type="button" onClick={() => setRemindersBatchResult(null)} className="text-[11px] text-indigo-600 hover:underline cursor-pointer">Cerrar</button>
              </div>
              <div className="grid grid-cols-3 gap-3 mt-2 text-center">
                <div className="p-2 rounded-xl bg-white border border-indigo-200">
                  <p className="font-heading text-xl font-bold text-indigo-700">{remindersBatchResult.sent}</p>
                  <p className="text-[11px] text-indigo-600">Enviados</p>
                </div>
                <div className="p-2 rounded-xl bg-white border border-indigo-200">
                  <p className="font-heading text-xl font-bold text-slate-600">{remindersBatchResult.skipped}</p>
                  <p className="text-[11px] text-slate-500">Omitidos</p>
                </div>
                <div className="p-2 rounded-xl bg-white border border-indigo-200">
                  <p className="font-heading text-xl font-bold text-slate-700">{remindersBatchResult.total_candidates}</p>
                  <p className="text-[11px] text-slate-500">Candidatos</p>
                </div>
              </div>
            </div>
          )}


          {/* Filtros de confirmaciones */}
          <div className="p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] flex flex-col lg:flex-row items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-1.5 flex-wrap w-full lg:w-auto">
              <span className="font-semibold text-[var(--color-laburante-text-muted)] mr-1">Filtrar:</span>
              {(['todos', 'pendiente', 'recordatorio_1', 'recordatorio_2', 'limpieza_programada', 'excluido_actividad'] as const).map((filterKey) => (
                <button
                  key={filterKey}
                  type="button"
                  onClick={() => setUnconfirmedFilter(filterKey)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer text-[11px] ${
                    unconfirmedFilter === filterKey
                      ? 'bg-amber-600 text-white font-bold'
                      : 'border border-[var(--color-laburante-border)] text-[var(--color-laburante-text-secondary)] hover:bg-[var(--color-laburante-surface-alt)]'
                  }`}
                >
                  {filterKey === 'todos' ? 'Todos' :
                   filterKey === 'pendiente' ? 'Pendientes (0-6d)' :
                   filterKey === 'recordatorio_1' ? 'Recordatorio 1 (7-13d)' :
                   filterKey === 'recordatorio_2' ? 'Recordatorio 2 (14-20d)' :
                   filterKey === 'limpieza_programada' ? 'Candidatos Limpieza (21d+)' :
                   'Excluidos con Actividad'}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-full lg:w-auto justify-end">
              <input
                type="text"
                value={unconfirmedSearch}
                onChange={(e) => setUnconfirmedSearch(e.target.value)}
                placeholder="Buscar por nombre o email..."
                className="px-3 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs w-full sm:w-56"
              />
              <select
                value={unconfirmedSort}
                onChange={(e) => setUnconfirmedSort(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs text-[var(--color-laburante-text-secondary)]"
              >
                <option value="antiguedad_desc">Más antiguos primero</option>
                <option value="antiguedad_asc">Más recientes primero</option>
              </select>
            </div>
          </div>

          {/* Listado de cuentas */}
          {filteredUnconfirmed.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs text-[var(--color-laburante-text-secondary)]">
              No se encontraron cuentas sin confirmar para los filtros seleccionados.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredUnconfirmed.map((reg: any) => (
                <div
                  key={reg.user_id}
                  className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          reg.status === 'excluido_actividad'
                            ? 'bg-indigo-100 text-indigo-900 border border-indigo-200'
                            : reg.status === 'limpieza_programada'
                            ? 'bg-rose-100 text-rose-900 border border-rose-200'
                            : reg.status === 'recordatorio_2'
                            ? 'bg-amber-100 text-amber-900 border border-amber-200'
                            : reg.status === 'recordatorio_1'
                            ? 'bg-yellow-100 text-yellow-900 border border-yellow-200'
                            : 'bg-slate-100 text-slate-800 border border-slate-200'
                        }`}
                      >
                        {reg.status === 'excluido_actividad' ? '🛡️ Excluido por actividad' :
                         reg.status === 'limpieza_programada' ? '⚠️ Programado para limpieza' :
                         reg.status === 'recordatorio_2' ? '📬 Recordatorio 2' :
                         reg.status === 'recordatorio_1' ? '📧 Recordatorio 1' :
                         '⏳ Pendiente inicial'}
                      </span>
                      <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                        {reg.name}
                      </h4>
                      <span className="text-xs text-[var(--color-laburante-text-muted)] font-mono">
                        {reg.email}
                      </span>
                    </div>
                    <span className="text-xs font-semibold text-[var(--color-laburante-text-secondary)]">
                      {reg.days_elapsed} día{reg.days_elapsed === 1 ? '' : 's'} transcurrido{reg.days_elapsed === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div>
                      <span className="text-[var(--color-laburante-text-muted)]">Fecha de registro:</span>
                      <p className="font-medium text-[var(--color-laburante-text)]">
                        {new Date(reg.created_at).toLocaleDateString()} {new Date(reg.created_at).toLocaleTimeString()}
                      </p>
                    </div>

                    <div>
                      <span className="text-[var(--color-laburante-text-muted)]">Reenvíos solicitados:</span>
                      <p className="font-medium text-[var(--color-laburante-text)]">
                        {reg.resend_count || 0} reenvío{reg.resend_count === 1 ? '' : 's'}
                        {reg.last_resend_at ? ` (último: ${new Date(reg.last_resend_at).toLocaleDateString()})` : ''}
                      </p>
                    </div>

                    <div>
                      <span className="text-[var(--color-laburante-text-muted)]">Próxima acción / Fecha prevista:</span>
                      <p className="font-medium text-[var(--color-laburante-text)]">
                        {reg.status === 'excluido_actividad'
                          ? 'Conservación protegida'
                          : reg.scheduled_cleanup_at
                          ? new Date(reg.scheduled_cleanup_at).toLocaleDateString()
                          : 'Día 21 posterior al alta'}
                      </p>
                    </div>

                    <div>
                      <span className="text-[var(--color-laburante-text-muted)]">Actividad asociada:</span>
                      <p className={`font-semibold ${reg.has_activity ? 'text-indigo-700' : 'text-slate-500'}`}>
                        {reg.activity_details || (reg.has_activity ? 'Actividad detectada' : 'Sin actividad')}
                      </p>
                    </div>
                  </div>

                  {/* Acción: Reenviar verificación (solo para cuentas pendientes sin actividad) */}
                  {reg.status !== 'excluido_actividad' && (
                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => handleAdminResend(reg.user_id)}
                        disabled={!!resendLoading[reg.user_id] || !!resendCooldowns[reg.user_id]}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                          resendCooldowns[reg.user_id]
                            ? 'bg-slate-100 text-slate-500 border border-slate-200'
                            : resendLoading[reg.user_id]
                            ? 'bg-indigo-50 text-indigo-400 border border-indigo-200'
                            : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                        }`}
                      >
                        <Mail size={13} />
                        {resendCooldowns[reg.user_id]
                          ? `Esperar ${resendCooldowns[reg.user_id]}s`
                          : resendLoading[reg.user_id]
                          ? 'Enviando...'
                          : 'Reenviar verificación'}
                      </button>
                      {(reg.manual_resend_count || 0) > 0 && (
                        <span className="text-[11px] text-[var(--color-laburante-text-muted)]">
                          {reg.manual_resend_count} reenvío{reg.manual_resend_count === 1 ? '' : 's'} manual{reg.manual_resend_count === 1 ? '' : 'es'}
                          {reg.last_manual_resend_at ? ` · último: ${new Date(reg.last_manual_resend_at).toLocaleDateString()}` : ''}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: Casos de soporte */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-950">
            <p className="flex items-center gap-1.5 font-bold"><LifeBuoy size={15} className="text-amber-700" /> Soporte estructurado</p>
            <p className="mt-1 leading-relaxed">Cada caso conserva el mensaje inicial. Los administradores pueden responder, clasificar, cerrar o solicitar una única imagen privada.</p>
          </div>
          <div className="grid gap-4 lg:grid-cols-[330px_1fr]">
            <div className="overflow-hidden rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
              <div className="space-y-2 border-b border-[var(--color-laburante-border)] p-3">
                <div className="flex items-center justify-between"><span className="font-heading text-xs font-bold">Bandeja de casos</span><button type="button" onClick={() => void loadSupportTickets()} className="text-[11px] text-indigo-700 hover:underline"><RefreshCw size={12} className="inline" /> Actualizar</button></div>
                <input value={supportSearch} onChange={(event) => { setSupportPage(1); setSupportSearch(event.target.value) }} placeholder="Buscar número o título" className="w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-xs" />
                <div className="grid grid-cols-2 gap-2"><select value={supportStatusFilter} onChange={(event) => { setSupportPage(1); setSupportStatusFilter(event.target.value) }} className="rounded-xl border border-[var(--color-laburante-border)] px-2 py-2 text-xs"><option value="activos">Activos</option><option value="todos">Todos</option><option value="resuelto">Resueltos</option><option value="cancelado">Cancelados</option><option value="suspendido">Suspendidos</option></select><select value={supportCategoryFilter} onChange={(event) => { setSupportPage(1); setSupportCategoryFilter(event.target.value) }} className="rounded-xl border border-[var(--color-laburante-border)] px-2 py-2 text-xs"><option value="todas">Todas</option>{Object.entries(SUPPORT_CATEGORY_LABELS).filter(([key]) => key !== 'sin_clasificar').map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div>
              </div>
              {supportTickets.length === 0 ? <p className="p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">No hay casos en este filtro.</p> : <div className="max-h-[620px] divide-y divide-[var(--color-laburante-border)] overflow-y-auto">{supportTickets.map((ticket) => <button key={ticket.id} type="button" onClick={() => void loadSupportDetail(ticket)} className={`w-full p-4 text-left hover:bg-[var(--color-laburante-surface-alt)] ${selectedSupportTicket?.id === ticket.id ? 'bg-amber-50' : ''}`}><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-bold text-indigo-700">{ticket.case_number}</span>{ticket.admin_unread && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">Nuevo</span>}</div><p className="mt-1 truncate text-xs font-semibold">{ticket.title}</p><p className="mt-1 text-[10px] text-[var(--color-laburante-text-muted)]">{SUPPORT_STATUS_LABELS[ticket.status as keyof typeof SUPPORT_STATUS_LABELS]} · {new Date(ticket.last_activity_at).toLocaleString()}</p></button>)}</div>}
              <div className="flex items-center justify-between border-t border-[var(--color-laburante-border)] p-3 text-[11px] text-[var(--color-laburante-text-muted)]"><span>{supportTotal} casos</span><div className="flex gap-1"><button type="button" disabled={supportPage <= 1} onClick={() => setSupportPage((page) => page - 1)} className="rounded-lg border px-2 py-1 disabled:opacity-40">Anterior</button><button type="button" disabled={supportPage * 25 >= supportTotal} onClick={() => setSupportPage((page) => page + 1)} className="rounded-lg border px-2 py-1 disabled:opacity-40">Siguiente</button></div></div>
            </div>
            <div className="flex min-h-[500px] flex-col rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)]">
              {!selectedSupportTicket ? <div className="flex flex-1 items-center justify-center p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">Seleccioná un caso para revisar su historial.</div> : <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--color-laburante-border)] p-4"><div><p className="text-[11px] font-bold text-indigo-700">{selectedSupportTicket.case_number}</p><h3 className="mt-1 font-heading font-bold">{selectedSupportTicket.title}</h3><p className="mt-1 text-[11px] text-[var(--color-laburante-text-muted)]">Solicitante: {supportUserProfile?.name || 'Cuenta sin perfil disponible'}</p></div><div className="flex items-center gap-2"><select value={selectedSupportTicket.status} disabled={supportSaving} onChange={(event) => void handleSupportStatus(event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] px-2 py-2 text-xs">{Object.entries(SUPPORT_STATUS_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select><select value={selectedSupportTicket.category} disabled={supportSaving} onChange={async (event) => { setSupportSaving(true); await supabase.rpc('admin_update_support_ticket', { p_ticket_id: selectedSupportTicket.id, p_status: selectedSupportTicket.status, p_category: event.target.value, p_priority: selectedSupportTicket.priority }); setSupportSaving(false); await loadSupportTickets() }} className="max-w-[150px] rounded-xl border border-[var(--color-laburante-border)] px-2 py-2 text-xs">{Object.entries(SUPPORT_CATEGORY_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></div></div>
                <div className="flex-1 space-y-3 overflow-y-auto p-4"><div className="rounded-2xl bg-[var(--color-laburante-surface-alt)] p-4"><p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-[var(--color-laburante-text-muted)]">Mensaje inicial · {supportUserProfile?.name || 'Usuario'}</p><p className="whitespace-pre-wrap text-sm leading-relaxed">{selectedSupportTicket.initial_message}</p></div>{supportMessages.map((item) => <div key={item.id} className="rounded-2xl bg-indigo-50 p-4"><p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-indigo-700">{item.author_role === 'admin' ? 'Respuesta del equipo LABURANTE' : 'Mensaje del usuario'} · {new Date(item.created_at).toLocaleString()}</p><p className="whitespace-pre-wrap text-sm leading-relaxed">{item.content}</p></div>)}{supportAttachment && <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs"><p className="flex items-center gap-2 font-semibold text-emerald-900"><Paperclip size={14} />{supportAttachment.original_name} · {Math.round(supportAttachment.size_bytes / 1024)} KB</p>{supportAttachmentUrl && <a href={supportAttachmentUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block font-semibold text-emerald-800 underline">Abrir imagen privada</a>}</div>}</div>
                <div className="border-t border-[var(--color-laburante-border)] p-4"><textarea value={supportReply} onChange={(event) => setSupportReply(event.target.value)} maxLength={5000} rows={3} placeholder="Responder al usuario…" className="w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /><div className="mt-2 flex flex-wrap items-center justify-between gap-2"><label className="inline-flex items-center gap-2 text-xs text-[var(--color-laburante-text-secondary)]"><input type="checkbox" checked={supportRequestCapture} onChange={(event) => setSupportRequestCapture(event.target.checked)} />Solicitar una imagen (un uso)</label><button type="button" disabled={supportSaving || !supportReply.trim()} onClick={() => void handleSupportReply()} className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"><Send size={14} />Enviar respuesta</button></div></div>
              </>}
            </div>
          </div>
        </div>
      )}

      {/* Tab 1: Reports */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          {reports.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-sm text-[var(--color-laburante-text-secondary)]">
              No hay reportes registrados por el momento.
            </div>
          ) : (
            reports.map((rep) => (
              <div
                key={rep.id}
                className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        rep.status === 'pendiente'
                          ? 'bg-rose-100 text-rose-800'
                          : rep.status === 'revisado'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {rep.status}
                    </span>
                    <span className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                      Motivo: {rep.reason.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <span className="text-xs text-[var(--color-laburante-text-muted)]">
                    {new Date(rep.created_at).toLocaleDateString()} {new Date(rep.created_at).toLocaleTimeString()}
                  </span>
                </div>

                <div className="text-xs text-[var(--color-laburante-text-secondary)] space-y-1">
                  <p>
                    <strong>Perfil reportado:</strong>{' '}
                    {rep.profiles?.name ? (
                      <Link to={`/p/${rep.profiles.slug}`} target="_blank" className="text-[var(--color-laburante-indigo)] underline font-semibold">
                        {rep.profiles.name} ({formatProfileLocation(rep.profiles)})
                      </Link>
                    ) : (
                      <span>ID: {rep.profile_id}</span>
                    )}
                  </p>
                  {rep.description && (
                    <p className="bg-[var(--color-laburante-surface-alt)] p-2.5 rounded-xl text-[11px] text-[var(--color-laburante-text)]">
                      "{rep.description}"
                    </p>
                  )}
                  {rep.job_request_id && (
                    <button
                      type="button"
                      onClick={() => openJobDetailsById(rep.job_request_id)}
                      disabled={jobLoadingId === rep.job_request_id}
                      className="text-[var(--color-laburante-indigo)] underline font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      {jobLoadingId === rep.job_request_id ? 'Cargando pedido...' : `Ver pedido vinculado #${rep.job_request_id}`}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {rep.status === 'pendiente' && (
                    <button
                      onClick={() => handleUpdateReportStatus(rep.id, 'revisado')}
                      className="py-1.5 px-3 rounded-lg border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-xs font-medium cursor-pointer"
                    >
                      Marcar como revisado
                    </button>
                  )}
                  {rep.status !== 'resuelto' && (
                    <button
                      onClick={() => handleUpdateReportStatus(rep.id, 'resuelto')}
                      className="py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Resolver reporte
                    </button>
                  )}
                  {rep.profiles?.id && (
                    <button
                      onClick={() => handleToggleProfileStatus(rep.profiles.id, rep.profiles.status)}
                      className="py-1.5 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Slash size={12} />
                      {rep.profiles.status === 'suspendido' ? 'Reactivar perfil' : 'Suspender perfil'}
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Tab 2: All Profiles */}
      {activeTab === 'profiles' && (
        <div className="space-y-4">
          {/* Profile Filter pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[var(--color-laburante-text-muted)] mr-1 flex items-center gap-1">
              <Filter size={13} /> Filtrar:
            </span>
            {(['todos', 'activos', 'privados', 'verificados', 'suspendidos', 'incompletos'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setProfileFilter(f)}
                className={`py-1.5 px-3 rounded-xl text-xs font-semibold transition-colors capitalize cursor-pointer ${
                  profileFilter === f
                    ? 'btn-dark'
                    : 'border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-[var(--color-laburante-text)]">Filtros de auditoría</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      setActionMessage('Evaluando perfiles incompletos...')
                      const { data, error } = await (supabase.rpc as any)('admin_process_incomplete_profile_reminders', {
                        p_limit: 30,
                      })
                      if (error) {
                        setActionMessage(`Error al procesar perfiles incompletos: ${error.message}`)
                      } else {
                        const count = Array.isArray(data) ? data.length : 0
                        setActionMessage(`Proceso finalizado: ${count} recordatorios de perfil incompleto enviados.`)
                      }
                    } catch (e: any) {
                      setActionMessage(`Error: ${e.message}`)
                    }
                  }}
                  className="py-1 px-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white font-heading font-semibold text-[11px] transition-colors cursor-pointer shadow-2xs"
                  title="Enviar avisos in-app a perfiles incompletos (<70% útil, cooldown 30 días)"
                >
                  Procesar recordatorios incompletos
                </button>
                <button type="button" onClick={resetAdminFilters} className="text-[11px] font-semibold text-[var(--color-laburante-indigo)] hover:underline">Limpiar filtros</button>
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <input value={adminFilters.query} onChange={(event) => setAdminFilter('query', event.target.value)} placeholder="Nombre, oficio, contacto..." className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs sm:col-span-2" />
              <select value={adminFilters.accountType} onChange={(event) => setAdminFilter('accountType', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Tipo de cuenta</option><option value="persona">Persona</option><option value="empresa">Empresa</option></select>
              <select value={adminFilters.providerKind} onChange={(event) => setAdminFilter('providerKind', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">Intención: todas</option><option value="proveedor">Ofrece servicios</option><option value="buscar">Solo busca</option><option value="sin_declarar">Sin declarar</option></select>
              <select value={adminFilters.provincia} onChange={(event) => { setAdminFilter('provincia', event.target.value); setAdminFilter('localidad', '') }} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Provincia</option>{PROVINCES.map((province) => <option key={province.name} value={province.name}>{province.name}</option>)}</select>
              <select value={adminFilters.localidad} onChange={(event) => setAdminFilter('localidad', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Localidad</option>{(selectedProvince?.localidades || []).map((localidad) => <option key={localidad} value={localidad}>{localidad}</option>)}</select>
              <select value={adminFilters.category} onChange={(event) => setAdminFilter('category', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Categoría / rubro</option>{CATEGORIES.filter((category) => !category.hidden).map((category) => <option key={category.id} value={category.name}>{category.name}</option>)}</select>
              <select value={adminFilters.modalidad} onChange={(event) => setAdminFilter('modalidad', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Modalidad</option><option value="presencial">Presencial</option><option value="remoto">Remoto</option><option value="ambas">Ambas</option></select>
              <select value={adminFilters.disponibilidad} onChange={(event) => setAdminFilter('disponibilidad', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="">Disponibilidad</option><option value="disponible">Disponible</option><option value="ocupado">Ocupado</option><option value="no_disponible">No disponible</option></select>
              <select value={adminFilters.verification} onChange={(event) => setAdminFilter('verification', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">WhatsApp: todos</option><option value="verificado">Verificado</option><option value="pendiente">Sin verificar</option></select>
              <select value={adminFilters.completion} onChange={(event) => setAdminFilter('completion', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">Datos del perfil: todos</option><option value="completo">Datos al 100%</option><option value="incompleto">Datos incompletos</option></select>
              <select value={profileVisibilityFilter} onChange={(event) => { setProfileVisibilityFilter(event.target.value as AdminProfileVisibilityFilter); setProfilesPage(1) }} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">Visibilidad perfil: todas</option><option value="visible">Perfil visible (activo)</option><option value="no_visible">Perfil no visible (pausado/susp.)</option><option value="pausado">Solo pausados</option><option value="suspendido">Solo suspendidos</option></select>
              <select value={cardVisibilityFilter} onChange={(event) => { setCardVisibilityFilter(event.target.value as AdminCardVisibilityFilter); setProfilesPage(1) }} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">Tarjeta digital: todas</option><option value="publicada">Tarjeta visible</option><option value="sin_tarjeta">Sin tarjeta</option><option value="en_preparacion">En preparación</option><option value="deshabilitada">Deshabilitada</option><option value="no_disponible_por_perfil">No visible (perfil pausado)</option><option value="error">Error de consulta</option></select>
              <select value={lastLoginFilter} onChange={(event) => { setLastLoginFilter(event.target.value as AdminLastLoginFilter); setProfilesPage(1) }} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="todos">Último ingreso: todos</option><option value="ultimos_7_dias">Últimos 7 días</option><option value="ultimos_30_dias">Últimos 30 días</option><option value="ultimos_90_dias">Últimos 90 días</option><option value="mas_30_dias">Más de 30 días / nunca</option><option value="nunca">Sin conexiones registradas</option></select>
              <select value={profilesSort} onChange={(event) => { setProfilesSort(event.target.value as AdminProfilesSort); setProfilesPage(1) }} className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs"><option value="created_recent">Creación de cuenta: más recientes</option><option value="created_old">Creación de cuenta: más antiguas</option><option value="signin_recent">Última conexión: más reciente</option><option value="signin_old">Última conexión: más antigua</option></select>
              <label className="flex items-center gap-2 rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-[11px] text-[var(--color-laburante-text-muted)]">Desde<input type="date" value={adminFilters.dateFrom} onChange={(event) => setAdminFilter('dateFrom', event.target.value)} className="min-w-0 flex-1 bg-transparent text-xs text-[var(--color-laburante-text)]" /></label>
              <label className="flex items-center gap-2 rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-[11px] text-[var(--color-laburante-text-muted)]">Hasta<input type="date" value={adminFilters.dateTo} onChange={(event) => setAdminFilter('dateTo', event.target.value)} className="min-w-0 flex-1 bg-transparent text-xs text-[var(--color-laburante-text)]" /></label>
            </div>
            <p className="text-[11px] text-[var(--color-laburante-text-muted)]">Mostrando {filteredProfiles.length} de {profiles.length} cuentas.</p>
          </div>

          <div className="space-y-3">
            {filteredProfiles.length === 0 ? (
              <div className="p-8 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs text-[var(--color-laburante-text-secondary)]">
                No hay perfiles que coincidan con el filtro seleccionado.
              </div>
            ) : (
              paginateAdminProfiles(sortedProfiles, profilesPage, PROFILES_PER_PAGE)
                .map((p) => (
                <div
                  key={p.id}
                  className="p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                        {p.name}
                      </h3>

                      {/* Status badge */}
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase ${
                          p.status === 'activo'
                            ? 'bg-emerald-100 text-emerald-800'
                            : p.status === 'oculto'
                            ? 'bg-amber-100 text-amber-800'
                            : p.status === 'suspendido'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-gray-100 text-gray-800'
                        }`}
                      >
                        {p.status === 'oculto' ? '🔒 Privado' : p.status}
                      </span>

                      {/* WhatsApp verification badge */}
                      {p.whatsapp_verified ? (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center gap-1">
                          <ShieldCheck size={11} className="text-emerald-600" />
                          <span>WhatsApp Verificado</span>
                        </span>
                      ) : (
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          Sin verificar
                        </span>
                      )}
                      {/* Card visibility badge */}
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          p.card_visibility_status === 'published'
                            ? 'bg-sky-100 text-sky-800 border border-sky-200'
                            : p.card_visibility_status === 'error'
                            ? 'bg-rose-100 text-rose-800'
                            : p.card_visibility_status === 'not_created'
                            ? 'bg-slate-100 text-slate-600'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {describeCardVisibility(p.card_visibility_status as AdminCardVisibilityStatus)}
                      </span>
                    </div>

                    <p className="text-xs text-[var(--color-laburante-text-secondary)]">
                      {formatProfileLocation(p)} · {describeProfileVisibility(p.profile_visibility_status)} · Cuenta creada el {new Date(p.auth_created_at || p.created_at).toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}
                    </p>
                    <p className="text-[11px] text-[var(--color-laburante-text-muted)]">
                      Último ingreso: {describeLastSignIn((p.last_sign_in_status || 'service_unavailable') as AdminAuthActivityStatus, p.last_sign_in_at)}
                    </p>
                    {p.auth_email && (
                      <p className="text-[11px] font-medium text-indigo-900 flex items-center gap-1.5" title="Email de acceso a la cuenta">
                        <Mail size={12} className="text-indigo-600 shrink-0" />
                        <span className="text-[10px] uppercase font-semibold text-indigo-600 tracking-wider">Acceso:</span>
                        <span className="font-mono">{p.auth_email}</span>
                      </p>
                    )}
                    <p className="text-[11px] font-medium text-[var(--color-laburante-text-muted)]">
                      Modalidad: {formatModality(p.modalidad, p.hybrid_presencial_pct, p.hybrid_remoto_pct)}
                    </p>
                    {(() => {
                      const waContact = (p.contact_methods || []).find((c: any) => c.type === 'whatsapp')
                      return waContact?.value ? (
                        <p className="text-[11px] font-medium text-emerald-700">
                          WhatsApp: {waContact.value}
                        </p>
                      ) : null
                    })()}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
                      <span className={`font-bold ${p.readiness_is_ready ? 'text-emerald-700' : 'text-indigo-700'}`}>
                        Puesta a punto: {p.readiness_percentage}%
                      </span>
                      <span className={`font-bold ${p.completion_percent < 70 ? 'text-rose-700' : p.completion_percent < 100 ? 'text-amber-700' : 'text-emerald-700'}`}>
                        Datos del perfil: {p.completion_percent}%
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/p/${p.slug}`}
                      target="_blank"
                      className="py-1.5 px-3 rounded-xl border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-xs font-semibold flex items-center gap-1"
                    >
                      <Eye size={13} />
                      Ver
                    </Link>

                    <button
                      onClick={() => openProfileEditor(p)}
                      className="py-1.5 px-3 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 text-xs font-semibold flex items-center gap-1"
                    >
                      <Pencil size={13} /> Editar
                    </button>

                    {/* WhatsApp verify toggle */}
                    <button
                      onClick={() => handleToggleWhatsAppVerified(p.id, p.whatsapp_verified)}
                      className={`py-1.5 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer ${
                        p.whatsapp_verified
                          ? 'border border-gray-300 hover:bg-gray-100 text-gray-700'
                          : 'bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800'
                      }`}
                      title={p.whatsapp_verified ? 'Quitar verificación' : 'Certificar número'}
                    >
                      <ShieldCheck size={13} />
                      {p.whatsapp_verified ? 'Quitar Verificado' : 'Certificar WhatsApp'}
                    </button>

                    <button
                      onClick={() => handleDeleteAccount(p)}
                      disabled={!ADMIN_ACCOUNT_DELETE_AVAILABLE}
                      title={ADMIN_ACCOUNT_DELETE_AVAILABLE ? 'Eliminar cuenta mediante Edge Function' : 'Acción deshabilitada: falta verificar el despliegue de la Edge Function'}
                      className="py-1.5 px-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 text-xs font-semibold flex items-center gap-1"
                    >
                      <Trash2 size={13} /> Eliminar
                    </button>

                    {/* Visibility toggle */}
                    <button
                      onClick={() => handleToggleProfileVisibility(p.id, p.status)}
                      className="py-1.5 px-3 rounded-xl border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-xs font-medium cursor-pointer"
                      title={p.status === 'oculto' ? 'Hacer público' : 'Ocultar / Poner Privado'}
                    >
                      {p.status === 'oculto' ? 'Hacer Público' : 'Poner Privado'}
                    </button>

                    {/* Suspend toggle */}
                    <button
                      onClick={() => handleToggleProfileStatus(p.id, p.status)}
                      className={`py-1.5 px-3 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        p.status === 'suspendido'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-rose-600 hover:bg-rose-700 text-white'
                      }`}
                    >
                      {p.status === 'suspendido' ? 'Reactivar' : 'Suspender'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {filteredProfiles.length > PROFILES_PER_PAGE && (
            <div className="flex items-center justify-between border-t border-[var(--color-laburante-border)] pt-4 text-xs text-[var(--color-laburante-text-secondary)]">
              <span>
                Página {profilesPage} de {Math.ceil(filteredProfiles.length / PROFILES_PER_PAGE)} (Total: {filteredProfiles.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={profilesPage <= 1}
                  onClick={() => setProfilesPage((prev) => Math.max(1, prev - 1))}
                  className="px-3 py-1.5 rounded-lg border border-[var(--color-laburante-border)] bg-white disabled:opacity-40 cursor-pointer font-semibold"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={profilesPage >= Math.ceil(filteredProfiles.length / PROFILES_PER_PAGE)}
                  onClick={() => setProfilesPage((prev) => prev + 1)}
                  className="px-3 py-1.5 rounded-lg border border-[var(--color-laburante-border)] bg-white disabled:opacity-40 cursor-pointer font-semibold"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="max-w-2xl space-y-4">
          <section className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5">
            <div className="flex items-center gap-2 text-indigo-900"><KeyRound size={18} /><h2 className="font-heading text-lg font-bold">Configuración operativa</h2></div>
            <p className="mt-2 text-xs leading-relaxed text-indigo-950/75">Estos valores se guardan en Supabase y reemplazan los enlaces operativos sin tocar los botones ni la verificación existente.</p>
          </section>
          <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-5 space-y-3">
            <label className="block text-xs font-bold text-[var(--color-laburante-text)]">WhatsApp oficial de LABURANTE</label>
            <input value={settingsForm} onChange={(event) => setSettingsForm(event.target.value)} placeholder="549..." inputMode="tel" className="w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2.5 text-sm" />
            <p className="text-[11px] text-[var(--color-laburante-text-muted)]">Actual: {operationalSettings.officialWhatsAppFormatted}. Usá el formato internacional, sin espacios ni símbolos.</p>
            {operationalSettings.source === 'fallback' && <p className="text-[11px] font-semibold text-amber-800">No se pudo confirmar la configuración remota. El valor mostrado es un respaldo integrado y no se considera confirmado por Admin hasta leer Supabase.</p>}
            <button type="button" onClick={handleSaveSettings} disabled={settingsSaving} className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50"><Save size={14} /> {settingsSaving ? 'Guardando...' : 'Guardar configuración'}</button>
          </section>
        </div>
      )}


      {/* Tab: Operaciones de Empresa */}
      {activeTab === 'company_ops' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs text-indigo-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="font-bold flex items-center gap-1.5 text-indigo-900">
                <Briefcase size={16} className="text-indigo-600" />
                Operaciones originadas en Empresas
              </p>
              <p className="mt-1 leading-relaxed text-indigo-950/80">
                Supervisá y gestioná solicitudes de contacto directo a candidatos y entrevistas agendadas. Permite cancelar procesos trabados, reprogramar entrevistas o actualizar datos de conexión.
              </p>
            </div>
            <button
              type="button"
              onClick={loadCompanyOperations}
              disabled={companyOpsLoading}
              className="px-3 py-1.5 rounded-xl border border-indigo-300 bg-white hover:bg-indigo-100 text-indigo-900 font-semibold shrink-0 cursor-pointer text-xs flex items-center gap-1.5"
            >
              <RefreshCw size={12} className={companyOpsLoading ? 'animate-spin' : ''} />
              Actualizar operaciones
            </button>
          </div>

          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-3 p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-[var(--color-laburante-text-secondary)]">Tipo:</span>
              <select
                value={companyOpsFilterType}
                onChange={(e) => setCompanyOpsFilterType(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-transparent font-medium"
              >
                <option value="todos">Todos ({companyOps.inquiries.length + companyOps.interviews.length})</option>
                <option value="solicitudes">Solicitudes de Candidato ({companyOps.inquiries.length})</option>
                <option value="entrevistas">Entrevistas ({companyOps.interviews.length})</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-semibold text-[var(--color-laburante-text-secondary)]">Estado:</span>
              <select
                value={companyOpsFilterStatus}
                onChange={(e) => setCompanyOpsFilterStatus(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-transparent font-medium"
              >
                <option value="todos">Todos los estados</option>
                <option value="pendiente">Pendiente</option>
                <option value="aceptada">Aceptada</option>
                <option value="rechazada">Rechazada</option>
                <option value="cerrada">Cerrada / Cancelada</option>
                <option value="propuesta">Entrevista Propuesta</option>
                <option value="confirmada">Entrevista Confirmada</option>
                <option value="realizada">Entrevista Realizada</option>
                <option value="cancelada">Entrevista Cancelada</option>
              </select>
            </div>

            <div className="flex-1 min-w-[200px]">
              <input
                type="text"
                placeholder="Buscar por empresa, candidato o notas..."
                value={companyOpsSearch}
                onChange={(e) => setCompanyOpsSearch(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
              />
            </div>
          </div>

          {/* Listado de Solicitudes */}
          {(companyOpsFilterType === 'todos' || companyOpsFilterType === 'solicitudes') && (
            <div className="space-y-3">
              <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)] flex items-center gap-2">
                <Users size={16} className="text-indigo-600" />
                Solicitudes de contacto directo ({filteredCompanyInquiries.length})
              </h3>
              {filteredCompanyInquiries.length === 0 ? (
                <div className="p-6 rounded-2xl border border-dashed border-[var(--color-laburante-border)] text-center text-xs text-[var(--color-laburante-text-secondary)]">
                  No hay solicitudes de contacto que coincidan con los filtros.
                </div>
              ) : (
                filteredCompanyInquiries.map((inq) => {
                  const comp = profileMap.get(inq.company_id)
                  const cand = profileMap.get(inq.profile_id)
                  return (
                    <div
                      key={inq.id}
                      className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              inq.status === 'aceptada'
                                ? 'bg-emerald-100 text-emerald-800'
                                : inq.status === 'rechazada'
                                ? 'bg-rose-100 text-rose-800'
                                : inq.status === 'cerrada'
                                ? 'bg-slate-100 text-slate-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {inq.status === 'cerrada' ? 'Cerrada / Cancelada' : inq.status}
                          </span>
                          <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                            Tipo: {inq.process_type || 'entrevista'}
                          </span>
                        </div>
                        <span className="text-xs text-[var(--color-laburante-text-muted)]">
                          {new Date(inq.created_at).toLocaleDateString()} {new Date(inq.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                        <div>
                          <p className="text-[var(--color-laburante-text-muted)]">Empresa solicitante:</p>
                          {comp ? (
                            <Link to={`/p/${comp.slug}`} target="_blank" className="font-bold text-[var(--color-laburante-indigo)] hover:underline inline-flex items-center gap-1">
                              {comp.name} (@{comp.slug})
                              <ExternalLink size={11} />
                            </Link>
                          ) : (
                            <span className="font-mono text-[11px]">ID: {inq.company_id}</span>
                          )}
                        </div>
                        <div>
                          <p className="text-[var(--color-laburante-text-muted)]">Candidato convocado:</p>
                          {cand ? (
                            <Link to={`/p/${cand.slug}`} target="_blank" className="font-bold text-[var(--color-laburante-indigo)] hover:underline inline-flex items-center gap-1">
                              {cand.name} (@{cand.slug})
                              <ExternalLink size={11} />
                            </Link>
                          ) : (
                            <span className="font-mono text-[11px]">ID: {inq.profile_id}</span>
                          )}
                        </div>
                      </div>

                      {inq.message && (
                        <div className="p-3 rounded-xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-xs text-[var(--color-laburante-text)] italic">
                          "{inq.message}"
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--color-laburante-border)]/40">
                        {inq.status !== 'aceptada' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateInquiryStatus(inq.id, 'aceptada')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Marcar Aceptada
                          </button>
                        )}
                        {inq.status !== 'rechazada' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateInquiryStatus(inq.id, 'rechazada')}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 hover:bg-rose-50 text-rose-800 text-xs font-semibold cursor-pointer"
                          >
                            Marcar Rechazada
                          </button>
                        )}
                        {inq.status !== 'cerrada' ? (
                          <button
                            type="button"
                            onClick={() => handleUpdateInquiryStatus(inq.id, 'cerrada')}
                            className="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer ml-auto"
                          >
                            Cancelar / Cerrar proceso
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleUpdateInquiryStatus(inq.id, 'pendiente')}
                            className="px-3 py-1.5 rounded-lg border border-amber-300 hover:bg-amber-50 text-amber-900 text-xs font-semibold cursor-pointer ml-auto"
                          >
                            Reabrir como Pendiente
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}

          {/* Listado de Entrevistas */}
          {(companyOpsFilterType === 'todos' || companyOpsFilterType === 'entrevistas') && (
            <div className="space-y-3 pt-4">
              <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)] flex items-center gap-2">
                <Calendar size={16} className="text-indigo-600" />
                Entrevistas agendadas ({filteredCompanyInterviews.length})
              </h3>
              {filteredCompanyInterviews.length === 0 ? (
                <div className="p-6 rounded-2xl border border-dashed border-[var(--color-laburante-border)] text-center text-xs text-[var(--color-laburante-text-secondary)]">
                  No hay entrevistas que coincidan con los filtros.
                </div>
              ) : (
                filteredCompanyInterviews.map((itv) => {
                  const host = profileMap.get(itv.host_id)
                  const cand = profileMap.get(itv.candidate_id)
                  return (
                    <div
                      key={itv.id}
                      className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              itv.status === 'confirmada'
                                ? 'bg-emerald-100 text-emerald-800'
                                : itv.status === 'realizada'
                                ? 'bg-indigo-100 text-indigo-800'
                                : itv.status === 'cancelada'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {itv.status}
                          </span>
                          <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                            {itv.title}
                          </h4>
                          <span className="text-[11px] text-[var(--color-laburante-text-muted)] font-medium">
                            · Modalidad: {itv.modality}
                          </span>
                        </div>
                        <span className="text-xs text-[var(--color-laburante-text-muted)]">
                          {new Date(itv.created_at).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <p className="text-[var(--color-laburante-text-muted)]">Empresa / Host:</p>
                          {host ? (
                            <Link to={`/p/${host.slug}`} target="_blank" className="font-bold text-[var(--color-laburante-indigo)] hover:underline inline-flex items-center gap-1">
                              {host.name} (@{host.slug})
                              <ExternalLink size={11} />
                            </Link>
                          ) : (
                            <span className="font-mono text-[11px]">ID: {itv.host_id}</span>
                          )}
                        </div>

                        <div>
                          <p className="text-[var(--color-laburante-text-muted)]">Candidato:</p>
                          {cand ? (
                            <Link to={`/p/${cand.slug}`} target="_blank" className="font-bold text-[var(--color-laburante-indigo)] hover:underline inline-flex items-center gap-1">
                              {cand.name} (@{cand.slug})
                              <ExternalLink size={11} />
                            </Link>
                          ) : (
                            <span className="font-mono text-[11px]">ID: {itv.candidate_id}</span>
                          )}
                        </div>

                        <div>
                          <p className="text-[var(--color-laburante-text-muted)]">Fecha agendada:</p>
                          <p className="font-semibold text-[var(--color-laburante-text)]">
                            {itv.scheduled_at ? new Date(itv.scheduled_at).toLocaleString() : 'No definida'}
                          </p>
                        </div>
                      </div>

                      {itv.location_or_link && (
                        <div className="text-xs text-[var(--color-laburante-text-secondary)]">
                          <strong>Ubicación / Enlace de reunión:</strong>{' '}
                          {itv.location_or_link.startsWith('http') ? (
                            <a href={itv.location_or_link} target="_blank" rel="noopener noreferrer" className="text-indigo-600 underline font-medium">
                              {itv.location_or_link}
                            </a>
                          ) : (
                            <span>{itv.location_or_link}</span>
                          )}
                        </div>
                      )}

                      {itv.notes && (
                        <div className="p-3 rounded-xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-xs text-[var(--color-laburante-text)]">
                          <strong>Notas:</strong> {itv.notes}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--color-laburante-border)]/40">
                        {itv.status !== 'confirmada' && itv.status !== 'realizada' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateInterviewStatus(itv.id, 'confirmada')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Confirmar
                          </button>
                        )}
                        {itv.status === 'confirmada' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateInterviewStatus(itv.id, 'realizada')}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Marcar Realizada
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openInterviewEditor(itv)}
                          className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-semibold cursor-pointer"
                        >
                          <Pencil size={12} className="inline mr-1" />
                          Editar / Reprogramar
                        </button>
                        {itv.status !== 'cancelada' && (
                          <button
                            type="button"
                            onClick={() => handleUpdateInterviewStatus(itv.id, 'cancelada')}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 hover:bg-rose-50 text-rose-800 text-xs font-semibold cursor-pointer ml-auto"
                          >
                            Cancelar entrevista
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'companies' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs text-indigo-950">
            <p className="font-bold">Cuentas Empresa</p>
            <p className="mt-1 leading-relaxed">Acá aparecen las cuentas que buscan profesionales. Toda cuenta nueva inicia en Gratis; revisá cada solicitud y usá Plan para activar o quitar Pago. Sólo Pago habilita publicar y derivar oportunidades.</p>
          </div>
          {profiles.filter((p) => p.account_type === 'empresa').length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-8 text-center text-xs text-[var(--color-laburante-text-secondary)]">Todavía no hay cuentas Empresa sincronizadas. Verificá la migración de Supabase y refrescá los datos.</div>
          ) : profiles.filter((p) => p.account_type === 'empresa').map((company) => (
            <div key={company.id} className="flex flex-col gap-3 rounded-2xl border border-indigo-200 bg-[var(--color-laburante-surface)] p-5 sm:flex-row sm:items-center sm:justify-between">
              <div><div className="flex flex-wrap items-center gap-2"><Building2 size={17} className="text-indigo-600" /><h3 className="font-heading font-bold text-sm">{company.name}</h3><span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">EMPRESA</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${company.company_plan === 'pago' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'}`}>{company.company_plan === 'pago' ? 'ACTIVACIÓN COORDINADA' : 'CUENTA GRATUITA'}</span></div><p className="mt-1 text-xs text-[var(--color-laburante-text-secondary)]">{formatProfileLocation(company)} · Alta {new Date(company.created_at).toLocaleDateString()}</p>{company.auth_email && (<p className="mt-0.5 text-[11px] font-medium text-indigo-900 flex items-center gap-1.5" title="Email de acceso a la cuenta"><Mail size={12} className="text-indigo-600 shrink-0" /><span className="text-[10px] uppercase font-semibold text-indigo-600 tracking-wider">Acceso:</span><span className="font-mono">{company.auth_email}</span></p>)}</div>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">Plan<select value={company.company_plan || 'gratis'} onChange={(event) => handleSetCompanyPlan(company, event.target.value as 'gratis' | 'pago')} className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs font-bold text-amber-900"><option value="gratis">Gratis</option><option value="pago">Pago</option></select></label>
                <button onClick={() => openProfileEditor(company)} className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800"><Pencil size={13} /> Editar</button>
                <button onClick={() => handleToggleProfileStatus(company.id, company.status)} className="rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-xs font-semibold">{company.status === 'suspendido' ? 'Reactivar cuenta' : 'Suspender cuenta'}</button>
                <button onClick={() => handleDeleteAccount(company)} disabled={!ADMIN_ACCOUNT_DELETE_AVAILABLE} title={ADMIN_ACCOUNT_DELETE_AVAILABLE ? 'Eliminar cuenta mediante Edge Function' : 'Acción deshabilitada: falta verificar el despliegue de la Edge Function'} className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800"><Trash2 size={13} /> Eliminar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {accountToDelete && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 p-4 sm:p-6 flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Confirmar eliminación de cuenta">
          <div className="relative mx-auto my-2 w-full max-w-lg rounded-2xl bg-[var(--color-laburante-surface)] p-6 shadow-2xl border border-rose-200">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-rose-600">Acción Administrativa Destructiva</p>
                <h2 className="mt-1 font-heading text-xl font-bold text-gray-900">Eliminar cuenta definitivamente</h2>
              </div>
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={() => setAccountToDelete(null)}
                className="rounded-lg p-1 text-[var(--color-laburante-text-muted)] hover:bg-[var(--color-laburante-surface-alt)] disabled:opacity-50"
                aria-label="Cerrar"
              >
                <XCircle size={20} />
              </button>
            </div>

            <div className="mb-4 rounded-xl border border-rose-100 bg-rose-50/70 p-4 text-xs text-rose-900 space-y-2">
              <p>
                Estás a punto de eliminar definitivamente la cuenta de <strong>{accountToDelete.name}</strong> ({accountToDelete.account_type === 'empresa' ? 'Empresa' : 'Persona'}).
              </p>
              <p className="font-mono text-[11px] text-rose-800">ID: {accountToDelete.id}</p>
              {accountToDelete.auth_email && (
                <p className="font-mono text-[11px] text-rose-800">Email: {accountToDelete.auth_email}</p>
              )}
              <p className="text-[11px] text-rose-700 leading-relaxed border-t border-rose-200/60 pt-2">
                Esta acción revocará el acceso en Supabase Auth, purgará fotos y documentos en Storage, cancelará solicitudes activas y anonimizará las reseñas emitidas. No se pierden datos comerciales de terceros.
              </p>
            </div>

            {deleteError && (
              <div className="mb-4 rounded-xl border border-rose-300 bg-rose-100/90 p-3 text-xs text-rose-900">
                <p className="font-bold">Error durante el proceso:</p>
                <p className="mt-1">{deleteError}</p>
                {deleteStage && (
                  <p className="mt-1 text-[11px] font-medium text-rose-800">Etapa afectada: {deleteStage}</p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="text-xs font-bold text-gray-800">
                Motivo obligatorio de eliminación <span className="font-normal text-gray-500">(mínimo 10 caracteres)</span>
              </label>
              <textarea
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                disabled={isDeletingAccount}
                rows={3}
                placeholder="Explicá el motivo administrativo (ej. Solicitud expresa del titular, infracción grave de términos, cuenta duplicada verificada)..."
                className="w-full rounded-xl border border-[var(--color-laburante-border)] p-3 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
              <div className="flex justify-between text-[11px] text-gray-500">
                <span>{deleteReason.trim().length < 10 ? `Faltan ${10 - deleteReason.trim().length} caracteres` : 'Motivo válido'}</span>
                <span>{deleteReason.trim().length} caracteres</span>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={isDeletingAccount}
                onClick={() => setAccountToDelete(null)}
                className="rounded-xl border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deleteReason.trim().length < 10 || isDeletingAccount}
                onClick={executeDeleteAccount}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-bold shadow disabled:opacity-50 transition-colors"
              >
                {isDeletingAccount ? (
                  <>
                    <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    Eliminando en curso...
                  </>
                ) : (
                  <>
                    <Trash2 size={14} /> Confirmar eliminación definitiva
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingProfile && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/50 p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="Editar perfil">
          <div className="relative mx-auto my-2 w-full max-w-3xl max-h-[calc(100vh-2rem)] overflow-y-auto rounded-2xl bg-[var(--color-laburante-surface)] p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">Edición administrativa</p>
                <h2 className="mt-1 font-heading text-xl font-bold">{editingProfile.name}</h2>
                {editForm.email && (
                  <p className="mt-0.5 text-xs text-[var(--color-laburante-text-secondary)] font-mono">{editForm.email}</p>
                )}
                <p className="mt-1 text-xs text-[var(--color-laburante-text-secondary)]">Última conexión: {describeLastSignIn((editingProfile.last_sign_in_status || 'service_unavailable') as AdminAuthActivityStatus, editingProfile.last_sign_in_at)}</p>
              </div>
              <button type="button" onClick={() => setEditingProfile(null)} className="rounded-lg p-1 text-[var(--color-laburante-text-muted)] hover:bg-[var(--color-laburante-surface-alt)]" aria-label="Cerrar"><XCircle size={19} /></button>
            </div>
            {editError && (
              <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 animate-in fade-in">
                <span>{editError}</span>
                <button type="button" onClick={() => setEditError(null)} className="text-xs font-bold text-rose-700 hover:text-rose-900" aria-label="Cerrar aviso de error">✕</button>
              </div>
            )}
            <div className="mb-4 flex flex-wrap items-center gap-4 rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50 p-3">
              {editingProfile.photo_url ? <img src={editingProfile.photo_url} alt={`Foto de ${editingProfile.name}`} className="h-16 w-16 rounded-full object-cover" /> : <div className="flex h-16 w-16 items-center justify-center rounded-full bg-white text-xs text-[var(--color-laburante-text-muted)]">Sin foto</div>}
              <div className="space-y-1 text-xs">
                <p className="font-bold">Material del perfil</p>
                <p className={editingProfile.resume_url ? 'text-emerald-700' : 'text-[var(--color-laburante-text-muted)]'}>{editingProfile.resume_url ? 'CV cargado' : 'Sin CV cargado'}</p>
                {editingProfile.resume_url && editingResumeUrl && <a href={editingResumeUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-[var(--color-laburante-indigo)] hover:underline"><Eye size={12} /> Ver CV</a>}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold">Nombre<input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /></label>
              <label className="text-xs font-semibold">Tipo<input value={editForm.account_type === 'empresa' ? 'EMPRESA' : 'LABURANTE'} readOnly className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] bg-gray-100 px-3 py-2 text-sm text-gray-600" /></label>
              <label className="text-xs font-semibold">Provincia<input value={editForm.provincia} onChange={(e) => setEditForm({ ...editForm, provincia: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /></label>
              <label className="text-xs font-semibold">Localidad<input value={editForm.localidad} onChange={(e) => setEditForm({ ...editForm, localidad: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /></label>
              <label className="text-xs font-semibold">Zona de trabajo<input value={editForm.zona_trabajo} onChange={(e) => setEditForm({ ...editForm, zona_trabajo: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /></label>
              <label className="text-xs font-semibold">Modalidad<select value={editForm.modalidad} onChange={(e) => setEditForm({ ...editForm, modalidad: e.target.value, hybrid_presencial_pct: e.target.value === 'ambas' ? editForm.hybrid_presencial_pct || 50 : null })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm"><option value="presencial">Presencial</option><option value="remoto">Remoto</option><option value="ambas">Híbrido</option></select></label>
              <label className="text-xs font-semibold">Disponibilidad<select value={editForm.disponibilidad} onChange={(e) => setEditForm({ ...editForm, disponibilidad: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm"><option value="disponible">Disponible</option><option value="ocupado">Ocupado</option><option value="no_disponible">No disponible</option></select></label>
              <label className="text-xs font-semibold">Estado<input value={editForm.status} readOnly className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] bg-gray-100 px-3 py-2 text-sm text-gray-600" /></label>
              <label className="text-xs font-semibold">Intención<select value={editForm.intent} onChange={(e) => setEditForm({ ...editForm, intent: e.target.value })} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm"><option value="">Sin declarar</option><option value="ofrecer">Ofrecer trabajo</option><option value="buscar">Buscar trabajo</option><option value="ambas">Ambas</option></select></label>
              <label className="text-xs font-semibold">Plan Empresa<input value={editForm.company_plan} readOnly className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] bg-gray-100 px-3 py-2 text-sm text-gray-600" /></label>
            </div>
            {editForm.modalidad === 'ambas' && (
              <div className="mt-3 rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50 p-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--color-laburante-text-secondary)]">
                  <span>Presencial {Number(editForm.hybrid_presencial_pct) || 0}%</span>
                  <span>Remoto {100 - (Number(editForm.hybrid_presencial_pct) || 0)}%</span>
                </div>
                <input type="range" min={0} max={100} step={10} value={Number(editForm.hybrid_presencial_pct) || 0} onChange={(e) => setEditForm({ ...editForm, hybrid_presencial_pct: Number(e.target.value), hybrid_remoto_pct: 100 - Number(e.target.value) })} className="mt-2 w-full accent-[var(--color-laburante-indigo)]" aria-label="Porcentaje presencial en modalidad híbrida" />
              </div>
            )}
            <label className="mt-3 block text-xs font-semibold">Presentación<textarea value={editForm.bio} onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })} rows={4} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /></label>
            <section className="mt-4 rounded-2xl border border-[var(--color-laburante-border)] p-4">
              <div className="flex items-center justify-between gap-3"><h3 className="text-sm font-bold">Habilidades y oficios</h3><span className="text-[11px] text-[var(--color-laburante-text-muted)]">{(editForm.skills || []).length} seleccionadas</span></div>
              <div className="mt-3 flex gap-2"><input value={editSkillQuery} onChange={(event) => setEditSkillQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addEditSkill() } }} placeholder="Buscar o agregar habilidad" className="min-w-0 flex-1 rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /><button type="button" onClick={() => addEditSkill()} className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">Agregar</button></div>
              {editSkillQuery.trim() && <div className="mt-2 flex flex-wrap gap-1">{CATEGORIES.flatMap((category) => category.subcategories || []).filter((skill) => normalizeSearchText(skill).includes(normalizeSearchText(editSkillQuery)) && !(editForm.skills || []).some((item: any) => normalizeSearchText(item.name || '') === normalizeSearchText(skill))).slice(0, 8).map((skill) => <button key={skill} type="button" onClick={() => addEditSkill(skill)} className="rounded-lg border border-[var(--color-laburante-border)] px-2 py-1 text-[11px] hover:bg-indigo-50">+ {skill}</button>)}</div>}
              <div className="mt-3 flex flex-wrap gap-2">{(editForm.skills || []).map((skill: any, index: number) => <span key={`${skill.id || skill.name}-${index}`} className="inline-flex items-center gap-1 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-950">{skill.name}<button type="button" onClick={() => removeEditSkill(index)} className="text-amber-700 hover:text-rose-700" aria-label={`Quitar ${skill.name}`}><X size={13} /></button></span>)}</div>
            </section>
            <section className="mt-3 rounded-2xl border border-[var(--color-laburante-border)] p-4"><div className="flex items-center justify-between"><h3 className="text-sm font-bold">Servicios</h3><button type="button" onClick={() => setEditForm((current: any) => ({ ...current, services: [...(current.services || []), { title: '', description: '', precio_orientativo: '' }] }))} className="text-xs font-bold text-indigo-700">+ Agregar servicio</button></div><div className="mt-3 space-y-3">{(editForm.services || []).map((service: any, index: number) => <div key={service.id || index} className="rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/40 p-3"><div className="flex gap-2"><input value={service.title} onChange={(event) => updateEditRelation('services', index, 'title', event.target.value)} placeholder="Título del servicio" className="min-w-0 flex-1 rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-sm font-semibold" /><button type="button" onClick={() => removeEditRelation('services', index)} className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600" aria-label="Quitar servicio"><Trash2 size={16} /></button></div><div className="mt-2 grid gap-2 sm:grid-cols-[1fr_180px]"><input value={service.description || ''} onChange={(event) => updateEditRelation('services', index, 'description', event.target.value)} placeholder="Descripción" className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs" /><input value={service.precio_orientativo || ''} onChange={(event) => updateEditRelation('services', index, 'precio_orientativo', event.target.value)} placeholder="Precio orientativo" className="rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-xs" /></div></div>)}</div></section>
            <section className="mt-3 rounded-2xl border border-[var(--color-laburante-border)] p-4"><div className="flex items-center justify-between"><h3 className="text-sm font-bold">Medios de contacto</h3><button type="button" onClick={() => setEditForm((current: any) => ({ ...current, contact_methods: [...(current.contact_methods || []), { type: 'email', value: '', is_public: true }] }))} className="text-xs font-bold text-indigo-700">+ Agregar medio</button></div><div className="mt-3 space-y-2">{(editForm.contact_methods || []).map((contact: any, index: number) => <div key={contact.id || index} className="grid gap-2 sm:grid-cols-[150px_1fr_auto_auto]"><select value={contact.type} onChange={(event) => updateEditRelation('contact_methods', index, 'type', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-xs"><option value="whatsapp">WhatsApp</option><option value="telefono">Teléfono</option><option value="email">Email</option><option value="instagram">Instagram</option><option value="linkedin">LinkedIn</option><option value="portfolio">Portfolio</option><option value="web">Sitio web</option></select><input value={contact.value} onChange={(event) => updateEditRelation('contact_methods', index, 'value', event.target.value)} placeholder="Dato de contacto" className="rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={contact.is_public !== false} onChange={(event) => updateEditRelation('contact_methods', index, 'is_public', event.target.checked)} /> Público</label><button type="button" onClick={() => removeEditRelation('contact_methods', index)} className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600" aria-label="Quitar medio"><Trash2 size={16} /></button></div>)}</div></section>
            <section className="mt-3 rounded-2xl border border-[var(--color-laburante-border)] p-4"><div className="flex items-center justify-between"><h3 className="text-sm font-bold">Idiomas</h3><button type="button" onClick={() => setEditForm((current: any) => ({ ...current, languages: [...(current.languages || []), { language: '', level: 'intermedio', is_public: true }] }))} className="text-xs font-bold text-indigo-700">+ Agregar idioma</button></div><div className="mt-3 space-y-2">{(editForm.languages || []).map((language: any, index: number) => <div key={`${language.language}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_150px_auto_auto]"><input value={language.language} onChange={(event) => updateEditRelation('languages', index, 'language', event.target.value)} placeholder="Ej: Inglés" className="rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm" /><select value={language.level} onChange={(event) => updateEditRelation('languages', index, 'level', event.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-xs"><option value="basico">Básico</option><option value="intermedio">Intermedio</option><option value="avanzado">Avanzado</option><option value="bilingue">Bilingüe</option><option value="nativo">Nativo</option></select><label className="flex items-center gap-1 text-[11px]"><input type="checkbox" checked={language.is_public !== false} onChange={(event) => updateEditRelation('languages', index, 'is_public', event.target.checked)} /> Público</label><button type="button" onClick={() => removeEditRelation('languages', index)} className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600" aria-label="Quitar idioma"><Trash2 size={16} /></button></div>)}</div></section>
            <label className="mt-3 block text-xs font-semibold">Motivo obligatorio de auditoría<textarea value={editReason} onChange={(e) => setEditReason(e.target.value)} rows={2} placeholder="Por qué se realiza esta modificación..." className="mt-1 w-full rounded-xl border border-amber-300 bg-amber-50/40 px-3 py-2 text-sm" /></label>
            <div className="mt-4 border-t border-[var(--color-laburante-border)] pt-4">
              <button type="button" onClick={() => setCredentialsOpen((value) => !value)} className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800"><KeyRound size={14} /> {credentialsOpen ? 'Ocultar cambio de acceso' : 'Cambiar email o contraseña'}</button>
              {credentialsOpen && <div className="mt-3 grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3 sm:grid-cols-2">
                <label className="text-xs font-semibold">Email de acceso<input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} placeholder="Cargando email..." className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-sm" /></label>
                <label className="text-xs font-semibold">Nueva contraseña<input type="password" value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} placeholder="Dejar vacío para no cambiarla" minLength={6} className="mt-1 w-full rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-2 text-sm" /></label>
                <p className="flex items-center gap-1 text-[11px] text-indigo-900 sm:col-span-2"><Mail size={13} /> El usuario podrá ingresar con el email y la contraseña nuevos.</p>
                <button type="button" disabled={credentialsSaving} onClick={handleUpdateCredentials} className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-xs font-bold text-white disabled:opacity-60 sm:col-span-2"><KeyRound size={14} /> {credentialsSaving ? 'Actualizando...' : 'Guardar datos de acceso'}</button>
              </div>}
            </div>
            <button
              type="button"
              disabled={savingProfile}
              onClick={handleSaveProfile}
              className="btn-dark mt-5 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-60 cursor-pointer"
            >
              {savingProfile ? (
                <>
                  <span className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Guardando cambios...
                </>
              ) : (
                <>
                  <Save size={14} /> Guardar cambios
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Account Deletions */}
      {activeTab === 'deletions' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-rose-50/60 border border-rose-200 text-xs text-rose-950 space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-rose-900">
              <Trash2 size={15} className="text-rose-600" />
              Registro de bajas voluntarias de perfiles y cuentas
            </p>
            <p className="text-[11px] text-rose-800 leading-relaxed">
              Acá se auditan los motivos y explicaciones reales que dejaron los usuarios al dar de baja su cuenta de LABURANTE.
            </p>
          </div>

          {deletions.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs text-[var(--color-laburante-text-secondary)]">
              No hay registros de cuentas eliminadas por el momento.
            </div>
          ) : (
            <div className="space-y-3">
              {deletions.map((del) => (
                <div
                  key={del.id}
                  className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase bg-rose-100 text-rose-800">
                        Baja de cuenta
                      </span>
                      <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                        {del.profile_name}
                      </h4>
                      {del.profile_slug && (
                        <span className="text-[11px] text-[var(--color-laburante-text-muted)]">
                          (@{del.profile_slug})
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[var(--color-laburante-text-muted)]">
                      {new Date(del.created_at).toLocaleDateString()} {new Date(del.created_at).toLocaleTimeString()}
                    </span>
                  </div>

                  <div className="text-xs text-[var(--color-laburante-text-secondary)] space-y-2">
                    {del.user_email && (
                      <p>
                        <strong>Email del usuario:</strong> <span className="font-mono text-[11px]">{del.user_email}</span>
                      </p>
                    )}

                    <div className="flex items-center gap-2">
                      <strong>Motivo seleccionado:</strong>
                      <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold text-[11px]">
                        {REASON_LABELS[del.reason] || del.reason}
                      </span>
                    </div>

                    <div className="space-y-1 pt-1">
                      <strong className="text-[var(--color-laburante-text)]">Explicación del usuario:</strong>
                      <div className="p-3.5 rounded-xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-xs text-[var(--color-laburante-text)] leading-relaxed italic">
                        "{del.explanation}"
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab: Reviews / Reseñas */}
      {activeTab === 'reviews' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-amber-50/60 border border-amber-200 text-xs text-amber-950 space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-amber-900">
              <Star size={15} className="text-amber-600 fill-amber-500" />
              Gestión y moderación integral de reseñas
            </p>
            <p className="text-[11px] text-amber-800 leading-relaxed">
              Supervisá todas las reseñas y recomendaciones de la plataforma. Podés publicarlas, ocultarlas o eliminarlas de forma definitiva si son spam o reseñas anónimas no válidas.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const { data, error } = await (supabase.rpc as any)('admin_expire_pending_recommendations')
                    if (error) {
                      setActionMessage(`Error al procesar caducidad: ${error.message}`)
                    } else {
                      setActionMessage(`Proceso de caducidad ejecutado: ${data || 0} reseñas actualizadas.`)
                      // Actualizar reseñas locales
                      setRecommendations((prev) =>
                        prev.map((r) => {
                          if (r.status === 'pendiente' && r.expires_at && new Date(r.expires_at) <= new Date()) {
                            return { ...r, status: 'caducada' }
                          }
                          return r
                        })
                      )
                    }
                  } catch (e: any) {
                    setActionMessage(`Error: ${e.message}`)
                  }
                }}
                className="py-1.5 px-3 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-heading font-semibold text-xs transition-colors inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
              >
                <span>Procesar caducidad de pendientes (+30 días)</span>
              </button>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['todas', 'pendientes', 'visibles', 'ocultas', 'caducadas', 'anonimas'] as const).map((status) => (
                <button
                  key={status}
                  onClick={() => setRecStatusFilter(status)}
                  className={`py-1.5 px-3 rounded-xl text-xs font-semibold transition-colors capitalize cursor-pointer ${
                    recStatusFilter === status
                      ? 'btn-dark'
                      : 'border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] hover:bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)]'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>

            <div className="flex-1 max-w-xs">
              <input
                type="text"
                value={recSearch}
                onChange={(e) => setRecSearch(e.target.value)}
                placeholder="Buscar por perfil, autor o texto..."
                className="w-full rounded-xl border border-[var(--color-laburante-border)] bg-white px-3 py-1.5 text-xs focus:ring-2 focus:ring-[var(--color-laburante-indigo)]"
              />
            </div>
          </div>

          {filteredRecommendations.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-xs text-[var(--color-laburante-text-secondary)]">
              No se encontraron reseñas con los filtros seleccionados.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRecommendations.map((rec) => {
                const targetProfile = profiles.find((p) => p.id === rec.to_profile_id)
                const isAnonymous = !rec.from_user_id
                return (
                  <div
                    key={rec.id}
                    className={`p-5 rounded-2xl border bg-[var(--color-laburante-surface)] space-y-3 ${
                      rec.status === 'pendiente'
                        ? 'border-amber-300'
                        : rec.status === 'visible'
                        ? 'border-emerald-200'
                        : 'border-[var(--color-laburante-border)]'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-[var(--color-laburante-border)]/60">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            rec.status === 'visible'
                              ? 'bg-emerald-100 text-emerald-800'
                              : rec.status === 'pendiente'
                              ? 'bg-amber-100 text-amber-800'
                              : rec.status === 'caducada'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-800'
                          }`}
                        >
                          {rec.status === 'visible' ? 'Publicada' : rec.status === 'pendiente' ? 'Pendiente' : rec.status === 'caducada' ? 'Caducada' : 'Oculta'}
                        </span>
                        {isAnonymous ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                            Anónima (sin usuario)
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                            Usuario registrado
                          </span>
                        )}
                        <h4 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                          Autor: {rec.from_name}
                        </h4>
                      </div>
                      <span className="text-xs text-[var(--color-laburante-text-muted)]">
                        {new Date(rec.created_at).toLocaleDateString()} {new Date(rec.created_at).toLocaleTimeString()}
                      </span>
                    </div>

                    <div className="text-xs text-[var(--color-laburante-text-secondary)] space-y-1.5">
                      <p>
                        <strong>Perfil receptor:</strong>{' '}
                        {targetProfile ? (
                          <Link
                            to={`/p/${targetProfile.slug}#resenas`}
                            target="_blank"
                            className="text-[var(--color-laburante-indigo)] underline font-semibold"
                          >
                            {targetProfile.name} (@{targetProfile.slug})
                          </Link>
                        ) : (
                          <span>ID: {rec.to_profile_id}</span>
                        )}
                      </p>
                      {typeof rec.rating === 'number' && (
                        <p className="inline-flex items-center gap-1 font-semibold text-amber-700">
                          <Star size={14} className="fill-amber-400 text-amber-500" /> {rec.rating}/5 — puntuación explícita
                        </p>
                      )}
                      {rec.job_request_id && (
                        <p className="text-[11px] text-emerald-700">Experiencia vinculada: {rec.job_request_id}</p>
                      )}
                      {rec.context && (
                        <p className="text-[11px] text-[var(--color-laburante-indigo)] font-medium">
                          <strong>Trabajo realizado:</strong> {rec.context}
                        </p>
                      )}
                      <div className="p-3 rounded-xl bg-[var(--color-laburante-surface-alt)] border border-[var(--color-laburante-border)] text-xs text-[var(--color-laburante-text)] leading-relaxed italic">
                        "{rec.text}"
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--color-laburante-border)]/40">
                      {rec.status !== 'visible' && (
                        <button
                          type="button"
                          onClick={() => handleAdminModerateRec(rec.id, 'visible')}
                          className="py-1.5 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Eye size={13} />
                          Hacer visible
                        </button>
                      )}
                      {rec.status === 'visible' && (
                        <button
                          type="button"
                          onClick={() => handleAdminModerateRec(rec.id, 'oculto')}
                          className="py-1.5 px-3 rounded-lg border border-amber-300 hover:bg-amber-50 text-amber-900 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <EyeOff size={13} />
                          Ocultar
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab: Administrative audit */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs text-indigo-950">
            <p className="font-bold">Auditoría administrativa privada</p>
            <p className="mt-1 leading-relaxed">Sólo muestra eventos emitidos por funciones de servidor. No permite editar, borrar ni agregar registros desde el panel.</p>
          </div>
          {adminAuditEvents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-10 text-center text-xs text-[var(--color-laburante-text-secondary)]">No hay eventos para esta página o la migración todavía no fue aplicada.</div>
          ) : (
            <div className="space-y-2">
              {adminAuditEvents.map((event) => (
                <article key={event.id} className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-indigo-100 px-2 py-1 font-bold text-indigo-900">{event.action}</span><span className="rounded-full bg-slate-100 px-2 py-1 font-semibold text-slate-700">{event.result}</span></div>
                    <time className="text-[var(--color-laburante-text-muted)]">{new Date(event.created_at).toLocaleString('es-AR')}</time>
                  </div>
                  <p className="mt-2 text-[var(--color-laburante-text-secondary)]"><strong>Entidad:</strong> {event.entity_type} · {event.entity_id || 'sin ID'}</p>
                  <p className="mt-1 text-[var(--color-laburante-text-secondary)]"><strong>Actor:</strong> {event.actor_user_id} · <strong>Campos:</strong> {Array.isArray(event.changed_fields) ? event.changed_fields.join(', ') || 'sin cambios' : 'ver registro'}</p>
                  <p className="mt-2 rounded-xl bg-amber-50/70 p-2 text-amber-950"><strong>Motivo:</strong> {event.reason}</p>
                </article>
              ))}
            </div>
          )}
          <div className="flex items-center justify-between rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-3 text-xs">
            <span>Página {adminAuditPage} · {adminAuditTotal} eventos</span>
            <div className="flex gap-2"><button type="button" disabled={adminAuditPage <= 1} onClick={() => setAdminAuditPage((page) => Math.max(1, page - 1))} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Anterior</button><button type="button" disabled={adminAuditPage * 20 >= adminAuditTotal} onClick={() => setAdminAuditPage((page) => page + 1)} className="rounded-lg border px-3 py-1.5 disabled:opacity-40">Siguiente</button></div>
          </div>
        </div>
      )}

      {/* Tab: Settings */}
      {activeTab === 'settings' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-indigo-50/60 border border-indigo-200 text-xs text-indigo-950 space-y-1">
            <p className="font-bold flex items-center gap-1.5 text-indigo-900">
              <KeyRound size={15} className="text-indigo-600" />
              Configuración operativa de la plataforma
            </p>
            <p className="text-[11px] text-indigo-800 leading-relaxed">
              Número oficial de WhatsApp de LABURANTE para derivación de consultas, contacto y soporte institucional.
            </p>
          </div>
          <div className="p-5 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] space-y-4 max-w-lg">
            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                Línea oficial de WhatsApp
              </label>
              <input
                type="text"
                value={settingsForm}
                onChange={(e) => setSettingsForm(e.target.value)}
                placeholder="ej: 5491123456789"
                className="w-full rounded-xl border border-[var(--color-laburante-border)] px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={settingsSaving}
              onClick={handleSaveSettings}
              className="btn-dark px-4 py-2.5 rounded-xl text-xs font-bold disabled:opacity-50"
            >
              {settingsSaving ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
        </div>
      )}


      {/* Floating Administrative Modal: Editar Entrevista */}
      {editingInterview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setEditingInterview(null)}
        >
          <div
            className="relative w-full max-w-lg rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 shadow-2xl animate-in zoom-in-95 duration-150 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[var(--color-laburante-border)] pb-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-indigo-600">Gestión de Entrevista</p>
                <h3 className="font-heading text-lg font-bold text-[var(--color-laburante-text)] mt-0.5">
                  {editingInterview.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingInterview(null)}
                className="p-1 rounded-xl text-[var(--color-laburante-text-muted)] hover:bg-[var(--color-laburante-surface-alt)] cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-[var(--color-laburante-text)] mb-1">
                  Estado de la entrevista
                </label>
                <select
                  value={interviewEditForm.status}
                  onChange={(e) => setInterviewEditForm({ ...interviewEditForm, status: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
                >
                  <option value="propuesta">Propuesta</option>
                  <option value="confirmada">Confirmada</option>
                  <option value="realizada">Realizada</option>
                  <option value="cancelada">Cancelada</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-laburante-text)] mb-1">
                  Modalidad
                </label>
                <select
                  value={interviewEditForm.modality}
                  onChange={(e) => setInterviewEditForm({ ...interviewEditForm, modality: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
                >
                  <option value="virtual">Virtual</option>
                  <option value="presencial">Presencial</option>
                  <option value="telefonica">Telefónica</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-laburante-text)] mb-1">
                  Fecha y Hora programada
                </label>
                <input
                  type="datetime-local"
                  value={interviewEditForm.scheduled_at}
                  onChange={(e) => setInterviewEditForm({ ...interviewEditForm, scheduled_at: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-laburante-text)] mb-1">
                  Ubicación o Enlace de reunión (Google Meet, Zoom, etc.)
                </label>
                <input
                  type="text"
                  placeholder="https://meet.google.com/... o dirección"
                  value={interviewEditForm.location_or_link}
                  onChange={(e) => setInterviewEditForm({ ...interviewEditForm, location_or_link: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--color-laburante-text)] mb-1">
                  Notas / Observaciones
                </label>
                <textarea
                  rows={3}
                  placeholder="Instrucciones para la entrevista o notas internas..."
                  value={interviewEditForm.notes}
                  onChange={(e) => setInterviewEditForm({ ...interviewEditForm, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[var(--color-laburante-border)] bg-transparent text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--color-laburante-border)]">
              <button
                type="button"
                onClick={() => setEditingInterview(null)}
                className="px-4 py-2 rounded-xl border border-[var(--color-laburante-border)] text-xs font-semibold cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={handleSaveInterviewDetails}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                Guardar cambios
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Administrative Modal: Detalle de Pedido */}
      {selectedJob && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setSelectedJob(null)}
        >
          <div
            className="relative w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 shadow-2xl animate-in zoom-in-95 duration-150 space-y-6"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header with Close X */}
            <div className="flex flex-col gap-3 border-b border-[var(--color-laburante-border)] pb-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-indigo-800">
                    Detalle administrativo de pedido
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-bold uppercase text-slate-800">
                    {selectedJob.status || 'No disponible'}
                  </span>
                  {selectedJob.archived_at && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                      Archivado
                    </span>
                  )}
                </div>
                <h2 className="mt-2 font-heading text-xl sm:text-2xl font-bold text-[var(--color-laburante-text)]">
                  {selectedJob.title || 'Sin título'}
                </h2>
                <p className="mt-1 break-all text-[11px] text-[var(--color-laburante-text-muted)]">
                  ID: <span className="font-mono">{selectedJob.id}</span> · Creado el {selectedJob.created_at ? new Date(selectedJob.created_at).toLocaleString() : 'No registrado'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                className="p-1.5 rounded-xl text-[var(--color-laburante-text-muted)] hover:bg-[var(--color-laburante-surface-alt)] hover:text-[var(--color-laburante-text)] transition-colors self-start cursor-pointer"
                aria-label="Cerrar modal"
              >
                <X size={20} />
              </button>
            </div>

            {/* Grid of Sections */}
            <div className="grid gap-4 md:grid-cols-2">
              {/* Section: Pedido */}
              <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/30 p-4 text-xs space-y-2">
                <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">Descripción del trabajo</h3>
                <p className="whitespace-pre-wrap leading-relaxed text-[var(--color-laburante-text-secondary)]">
                  {selectedJob.description || 'No disponible'}
                </p>
                <div className="pt-2 border-t border-[var(--color-laburante-border)]/60 space-y-1 text-[11px]">
                  <p><strong>Urgencia:</strong> {selectedJob.urgency ? selectedJob.urgency.replace(/_/g, ' ') : 'No disponible'}</p>
                  <p><strong>Fecha preferida:</strong> {selectedJob.preferred_date || 'No informada'}</p>
                  <p><strong>Archivado:</strong> {selectedJob.archived_at ? new Date(selectedJob.archived_at).toLocaleString() : 'No'}</p>
                </div>
              </section>

              {/* Section: Participantes */}
              <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/30 p-4 text-xs space-y-2">
                <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">Participantes</h3>
                <div className="space-y-1">
                  <p>
                    <strong>Cliente:</strong> {selectedJob.client_profile?.name || selectedJob.client_name || 'No disponible'}
                    {selectedJob.client_contact ? ` · ${selectedJob.client_contact}` : ''}
                  </p>
                  <p><strong>Ubicación indicada:</strong> {selectedJob.client_location || 'No informada'}</p>
                </div>
                <div className="pt-2 border-t border-[var(--color-laburante-border)]/60 space-y-1">
                  <p><strong>Profesional:</strong> {selectedJob.professional_profile?.name || 'Sin perfil'}</p>
                  {selectedJob.professional_profile?.slug ? (
                    <Link
                      to={`/p/${selectedJob.professional_profile.slug}`}
                      target="_blank"
                      className="mt-1 inline-flex items-center gap-1 text-[var(--color-laburante-indigo)] underline font-medium"
                    >
                      Ver perfil público profesional
                    </Link>
                  ) : (
                    <span className="text-[var(--color-laburante-text-muted)] text-[11px]">Sin slug de perfil</span>
                  )}
                </div>
              </section>

              {/* Section: Presupuesto vigente */}
              <section className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs space-y-2">
                <h3 className="flex items-center gap-1.5 font-heading font-bold text-sm text-emerald-950">
                  <DollarSign size={16} className="text-emerald-700" /> Presupuesto vigente
                </h3>
                {selectedJob.budget_amount ? (
                  <div className="space-y-1.5 text-emerald-900">
                    <p className="text-base font-extrabold text-emerald-950">${selectedJob.budget_amount}</p>
                    <p><strong>Detalles / Condiciones:</strong> {selectedJob.budget_details || 'Sin detalles adicionales'}</p>
                    <p><strong>Tiempo estimado:</strong> {selectedJob.budget_estimated_time || 'No informado'}</p>
                    <p className="text-[11px] text-emerald-800/80">
                      <strong>Fecha del presupuesto:</strong> {selectedJob.budget_created_at ? new Date(selectedJob.budget_created_at).toLocaleString() : 'No registrado'}
                    </p>
                  </div>
                ) : (
                  <p className="text-emerald-800/80 italic">Aún no se ha emitido un presupuesto formal para este pedido.</p>
                )}
              </section>

              {/* Section: Resultados / Cancelación */}
              <section className={`rounded-2xl p-4 text-xs space-y-2 border ${
                selectedJob.status === 'cancelado' || selectedJob.cancelled_by || selectedJob.cancel_reason
                  ? 'border-rose-200 bg-rose-50/50 text-rose-950'
                  : 'border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/30'
              }`}>
                <h3 className="font-heading font-bold text-sm">
                  {selectedJob.status === 'cancelado' || selectedJob.cancelled_by || selectedJob.cancel_reason
                    ? 'Cancelación'
                    : 'Resultados informados'}
                </h3>
                {selectedJob.status === 'cancelado' || selectedJob.cancelled_by || selectedJob.cancel_reason ? (
                  <div className="space-y-1 text-rose-900">
                    <p><strong>Quién canceló:</strong> {selectedJob.cancelled_by ? (selectedJob.cancelled_by === 'cliente' ? 'Cliente' : 'Profesional') : 'No registrado'}</p>
                    <p><strong>Motivo de cancelación:</strong> {selectedJob.cancel_reason || 'Sin motivo especificado'}</p>
                  </div>
                ) : (
                  <div className="space-y-1 text-[var(--color-laburante-text-secondary)]">
                    <p><strong>Respuesta del cliente:</strong> {selectedJob.client_outcome || 'Sin respuesta'}</p>
                    <p><strong>Respuesta del profesional:</strong> {selectedJob.professional_outcome || 'Sin respuesta'}</p>
                    {selectedJob.outcome_note && <p><strong>Nota:</strong> {selectedJob.outcome_note}</p>}
                    <p className="text-[11px] text-[var(--color-laburante-text-muted)]">
                      <strong>Actualizado:</strong> {selectedJob.outcome_updated_at ? new Date(selectedJob.outcome_updated_at).toLocaleString() : 'No registrado'}
                    </p>
                  </div>
                )}
              </section>
            </div>

            {/* Section: Fotos y Adjuntos */}
            <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/20 p-4 text-xs space-y-3">
              <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                Fotos y archivos adjuntos ({selectedJob.photos?.length || 0})
              </h3>
              {selectedJob.photos && selectedJob.photos.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {selectedJob.photos.map((photo: string, idx: number) => {
                    const isValid = isValidPhotoUrl(photo)
                    return (
                      <div key={idx} className="group relative rounded-xl border border-[var(--color-laburante-border)] overflow-hidden bg-slate-100 aspect-square flex items-center justify-center">
                        {isValid ? (
                          <img
                            src={photo}
                            alt={`Adjunto ${idx + 1} del pedido`}
                            loading="lazy"
                            className="h-full w-full object-cover transition-transform group-hover:scale-105 cursor-pointer"
                            onClick={() => window.open(photo, '_blank')}
                            title="Click para abrir imagen en pestaña nueva"
                          />
                        ) : (
                          <p className="p-2 text-[10px] text-center text-slate-500 font-medium">
                            Archivo adjunto no compatible para vista previa.
                          </p>
                        )}
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="text-[var(--color-laburante-text-muted)] italic">
                  El pedido no incluye fotos ni archivos adjuntos.
                </p>
              )}
            </section>

            {/* Section: Reclamos y Reportes vinculados */}
            <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-xs space-y-3">
              <h3 className="font-heading font-bold text-sm text-amber-950">
                Reportes y reclamos vinculados ({selectedJob.linked_reports?.length || 0})
              </h3>
              {selectedJob.linked_reports?.length ? (
                <div className="space-y-2">
                  {selectedJob.linked_reports.map((report: any) => (
                    <article key={report.id} className="rounded-xl border border-amber-200 bg-white p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <p className="font-bold text-amber-950">
                          Reporte #{report.id.slice(0, 8)} · {report.reason ? report.reason.replace(/_/g, ' ') : 'Motivo no especificado'}
                        </p>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
                          {report.status || 'pendiente'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600">
                        Reportó: {report.reporter?.name || report.reporter_id || 'No identificado'} · {report.created_at ? new Date(report.created_at).toLocaleString() : 'Sin fecha'}
                      </p>
                      {report.description && (
                        <p className="mt-1 whitespace-pre-wrap rounded-lg bg-amber-50/50 p-2 text-[11px] text-slate-800">
                          "{report.description}"
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              ) : (
                <p className="text-amber-900/75 italic">
                  No hay reportes ni reclamos vinculados a este pedido.
                </p>
              )}
            </section>

            {/* Section: Acciones Administrativas */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-laburante-border)] pt-4">
              <div className="flex flex-wrap gap-2">
                {!['completado', 'cancelado'].includes(selectedJob.status) && (
                  <button
                    type="button"
                    onClick={() => handleAdminJobAction(selectedJob, 'finalized')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
                  >
                    <Check size={14} /> Finalizar pedido
                  </button>
                )}
                {!['completado', 'cancelado'].includes(selectedJob.status) && (
                  <button
                    type="button"
                    onClick={() => handleAdminJobAction(selectedJob, 'cancelled')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 px-3.5 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
                  >
                    <XCircle size={14} /> Cancelar pedido
                  </button>
                )}
                {selectedJob.archived_at ? (
                  <button
                    type="button"
                    onClick={() => handleAdminJobAction(selectedJob, 'unarchived')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 hover:bg-gray-100 px-3.5 py-2 text-xs font-bold text-gray-800 transition-colors cursor-pointer"
                  >
                    <Archive size={14} /> Desarchivar pedido
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAdminJobAction(selectedJob, 'archived')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 hover:bg-gray-100 px-3.5 py-2 text-xs font-bold text-gray-800 transition-colors cursor-pointer"
                  >
                    <Archive size={14} /> Archivar pedido
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedJob(null)}
                className="rounded-xl border border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] px-4 py-2 text-xs font-semibold text-[var(--color-laburante-text-secondary)] transition-colors cursor-pointer"
              >
                Cerrar detalle
              </button>
            </div>

            {/* Section: Historial Administrativo y Nota de Trazabilidad */}
            <section className="rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/30 p-4 text-xs space-y-2">
              <h3 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                Historial de moderación administrativa
              </h3>
              {selectedJob.audit?.length ? (
                <div className="space-y-1.5">
                  {selectedJob.audit.map((event: any) => (
                    <p key={event.id} className="text-[11px] text-[var(--color-laburante-text-secondary)]">
                      <strong className="text-[var(--color-laburante-text)]">{event.action}</strong> por {event.admin?.name || event.admin_user_id} el {new Date(event.created_at).toLocaleString()} · {event.previous_status || 'sin estado'} → {event.new_status || 'sin estado'}
                    </p>
                  ))}
                </div>
              ) : (
                <p className="text-[var(--color-laburante-text-secondary)] italic">
                  No hay acciones administrativas registradas para este pedido.
                </p>
              )}
              <p className="text-[10px] text-[var(--color-laburante-text-muted)] border-t border-[var(--color-laburante-border)]/60 pt-2 leading-relaxed">
                ℹ️ Este dato no puede reconstruirse históricamente con la estructura actual (transiciones directas de usuarios sin intervención administrativa).
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
