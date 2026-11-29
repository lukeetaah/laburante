import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth-store'
import { supabase } from '@/lib/supabase'
import { useProfileStore } from '@/stores/profile-store'
import { PROVINCES } from '@/data/provinces'
import { CATEGORIES } from '@/data/categories'
import { normalizeSearchText } from '@/lib/search-intent'
import { formatModality, type WorkModality } from '@/lib/profile-format'
import { Plus, Trash2, CheckCircle2, ShieldAlert, ShieldCheck, ArrowRight, User, Eye, EyeOff, AlertTriangle, Upload, FileText, Languages, Mail, Search, X, QrCode } from 'lucide-react'
import WhatsAppVerificationModal from '@/components/profile/WhatsAppVerificationModal'
import DeleteAccountModal from '@/components/profile/DeleteAccountModal'
import AvatarCropModal from '@/components/profile/AvatarCropModal'
import { captureAppError } from '@/lib/sentry'
import { removeOwnedProfileAsset, uploadProfileAsset } from '@/lib/profile-asset-upload'
import { hasProviderContent, isProviderProfile, normalizeProfileIntent, type ProfileIntent } from '@/lib/profile-publication'
import { loadEmailNotificationsEnabled, saveEmailNotificationsEnabled } from '@/lib/notification-preferences'
import { toEditableContactMethod } from '@/lib/contact-methods'
import { registerCustomProposedSkills, type ProposedSkillsClient } from '@/lib/proposed-skills'
import { getDefaultDigitalCardConfig, saveDigitalCardConfig } from '@/lib/digital-card'

export default function CreateProfile() {
  const { user, loading: authLoading } = useAuthStore()
  const { myProfile, fetchMyProfile, createProfile } = useProfileStore()
  const navigate = useNavigate()

  const [name, setName] = useState('')
  const [bio, setBio] = useState('')
  const [provincia, setProvincia] = useState('')
  const [localidad, setLocalidad] = useState('')
  const [zonaTrabajo, setZonaTrabajo] = useState('')
  const [modalidad, setModalidad] = useState<WorkModality>('presencial')
  const [initialModalidad, setInitialModalidad] = useState<WorkModality>('presencial')
  const [hybridPresencialPct, setHybridPresencialPct] = useState(50)
  const [hybridPercentagesEdited, setHybridPercentagesEdited] = useState(false)
  const hybridRemotoPct = 100 - hybridPresencialPct
  const [disponibilidad, setDisponibilidad] = useState<'disponible' | 'ocupado' | 'no_disponible'>('disponible')
  const [status, setStatus] = useState<'activo' | 'oculto'>('activo')
  const [intent, setIntent] = useState<ProfileIntent | null>(null)
  const [isEditing, setIsEditing] = useState(false)
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('')
  const [cropModalFile, setCropModalFile] = useState<File | null>(null)
  const [cropModalOpen, setCropModalOpen] = useState(false)
  const [resumeFile, setResumeFile] = useState<File | null>(null)
  const [existingPhotoUrl, setExistingPhotoUrl] = useState('')
  const [existingResumeUrl, setExistingResumeUrl] = useState('')
  const [existingResumeName, setExistingResumeName] = useState('')

  // Modals state
  const [whatsappModalOpen, setWhatsappModalOpen] = useState(false)
  const [allowChangeVerifiedWA, setAllowChangeVerifiedWA] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)

  // Dynamic lists
  const [skills, setSkills] = useState<string[]>([''])
  const [skillModes, setSkillModes] = useState<('select' | 'custom')[]>(['select'])
  const [skillQuery, setSkillQuery] = useState('')
  const [showCategoryBrowser, setShowCategoryBrowser] = useState(false)
  const [services, setServices] = useState<{ title: string; description: string; precio_orientativo: string }[]>([
    { title: '', description: '', precio_orientativo: '' }
  ])
  const [contactMethods, setContactMethods] = useState<{ type: string; value: string; is_public: boolean }[]>([
    { type: 'whatsapp', value: '', is_public: true }
  ])
  const [languages, setLanguages] = useState<{ language: string; level: 'basico' | 'intermedio' | 'avanzado' | 'bilingue' | 'nativo'; is_public: boolean }[]>([])

  // Explicit voluntary consent checkbox (CRITICAL REQUIREMENT)
  const [consentGranted, setConsentGranted] = useState(false)
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] = useState(true)
  const [activateDigitalCard, setActivateDigitalCard] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isPublishedProvider = myProfile ? isProviderProfile(myProfile) : false
  const isCompletingProviderProfile = !isEditing || (myProfile ? !hasProviderContent(myProfile) : true)
  const declaredIntent = normalizeProfileIntent(myProfile?.intent) || normalizeProfileIntent(user?.user_metadata?.intent)
  const effectiveIntent = intent ?? declaredIntent
  const hasProviderIntent = effectiveIntent === 'ofrecer' || effectiveIntent === 'ambas'
  const isSeekerOnly = effectiveIntent === 'buscar' && (myProfile?.account_type || user?.user_metadata?.account_type) !== 'empresa'

  useEffect(() => {
    if (!user) return

    void loadEmailNotificationsEnabled(user.id).then(setEmailNotificationsEnabled)

    fetchMyProfile().then((existing) => {
      if (existing) {
        setIsEditing(true)
        setName(existing.name || '')
        setBio(existing.bio || '')
        setProvincia(existing.provincia || '')
        setLocalidad(existing.localidad || '')
        setZonaTrabajo(existing.zona_trabajo || '')
        const existingModalidad = existing.modalidad || 'presencial'
        setModalidad(existingModalidad)
        setInitialModalidad(existingModalidad)
        if (typeof existing.hybrid_presencial_pct === 'number' && typeof existing.hybrid_remoto_pct === 'number') {
          setHybridPresencialPct(existing.hybrid_presencial_pct)
          setHybridPercentagesEdited(true)
        } else {
          setHybridPresencialPct(50)
          setHybridPercentagesEdited(false)
        }
        setDisponibilidad(existing.disponibilidad || 'disponible')
        setStatus(existing.status === 'oculto' ? 'oculto' : 'activo')
        setIntent(normalizeProfileIntent(existing.intent) || normalizeProfileIntent(user.user_metadata?.intent) || null)
        setExistingPhotoUrl(existing.photo_url || '')
        setExistingResumeUrl(existing.resume_url || '')
        setExistingResumeName(existing.resume_name || '')
        if (existing.skills && existing.skills.length > 0) {
          setSkills(existing.skills)
          setSkillModes(existing.skills.map((skill) => isKnownWorkOption(skill) ? 'select' : 'custom'))
        }
        if (existing.services && existing.services.length > 0) {
          setServices(
            existing.services.map((s) => ({
              title: s.title,
              description: s.description || '',
              precio_orientativo: s.precio_orientativo || '',
            }))
          )
        }
        if (existing.contact_methods && existing.contact_methods.length > 0) {
          setContactMethods(
            existing.contact_methods.map(toEditableContactMethod)
          )
        }
        if (existing.languages && existing.languages.length > 0) setLanguages(existing.languages)
        setConsentGranted(true)
      } else if (user.user_metadata) {
        if (user.user_metadata.name) setName(user.user_metadata.name)
        if (user.user_metadata.provincia) setProvincia(user.user_metadata.provincia)
        if (user.user_metadata.localidad) setLocalidad(user.user_metadata.localidad)
        if (user.user_metadata.phone) {
          setContactMethods([{ type: 'whatsapp', value: user.user_metadata.phone, is_public: true }])
        }
        setIntent(normalizeProfileIntent(user.user_metadata.intent))
      }
    })
  }, [user, fetchMyProfile])

  if (authLoading) {
    return <div className="container py-20 text-center text-sm">Cargando...</div>
  }

  if (!user) {
    return (
      <div className="container py-20 text-center max-w-md mx-auto space-y-4">
        <div className="h-12 w-12 rounded-full bg-[var(--color-laburante-surface-alt)] mx-auto flex items-center justify-center text-[var(--color-laburante-accent)]">
          <User size={24} />
        </div>
        <h2 className="font-heading text-2xl font-bold text-[var(--color-laburante-text)]">
          Iniciá sesión para publicar tu perfil
        </h2>
        <p className="text-xs sm:text-sm text-[var(--color-laburante-text-secondary)] leading-relaxed">
          Para que puedas editar o dar de baja tu perfil en cualquier momento, necesitás tener una cuenta gratuita en LABURANTE.
        </p>
        <div className="pt-2 flex flex-col sm:flex-row gap-3 justify-center">
          <Link
            to="/ingresar"
            className="py-3 px-6 rounded-xl bg-[var(--color-laburante-text)] text-white text-xs font-heading font-semibold hover:bg-black transition-colors"
          >
            Iniciar sesión
          </Link>
          <Link
            to="/registrar"
            className="py-3 px-6 rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] text-[var(--color-laburante-text)] text-xs font-heading font-semibold hover:bg-[var(--color-laburante-surface-alt)] transition-colors"
          >
            Crear cuenta gratis
          </Link>
        </div>
      </div>
    )
  }

  // Skills handlers
  const workOptions = CATEGORIES.flatMap((category) => category.subcategories || [])
  const isKnownWorkOption = (value: string) => workOptions.some((option) => normalizeSearchText(option) === normalizeSearchText(value))

  const filteredSkillSuggestions = skillQuery.trim()
    ? workOptions.filter((opt) => normalizeSearchText(opt).includes(normalizeSearchText(skillQuery.trim())) && !skills.includes(opt)).slice(0, 8)
    : []

  const handleSelectSkillItem = (skillName: string) => {
    const clean = skillName.trim()
    if (!clean) return
    const current = skills.filter((s) => s.trim())
    if (!current.includes(clean)) {
      setSkills([...current, clean])
      setSkillModes([...skillModes, isKnownWorkOption(clean) ? 'select' : 'custom'])
    }
    setSkillQuery('')
  }

  const handleRemoveSkillItem = (skillName: string) => {
    const nextSkills = skills.filter((s) => s !== skillName)
    setSkills(nextSkills.length ? nextSkills : [''])
  }

  const handleAddSkill = () => {
    setSkills([...skills, ''])
    setSkillModes([...skillModes, 'select'])
  }
  const handleRemoveSkill = (idx: number) => {
    setSkills(skills.filter((_, i) => i !== idx))
    setSkillModes(skillModes.filter((_, i) => i !== idx))
  }
  const handleSkillChange = (idx: number, val: string) => {
    const updated = [...skills]
    updated[idx] = val
    setSkills(updated)
  }
  const handleSkillModeChange = (idx: number, val: string) => {
    const updatedModes = [...skillModes]
    const updatedSkills = [...skills]
    if (val === '__other__') {
      updatedModes[idx] = 'custom'
      updatedSkills[idx] = ''
    } else {
      updatedModes[idx] = 'select'
      updatedSkills[idx] = val
    }
    setSkillModes(updatedModes)
    setSkills(updatedSkills)
  }

  // Services handlers
  const handleAddService = () => setServices([...services, { title: '', description: '', precio_orientativo: '' }])
  const handleRemoveService = (idx: number) => setServices(services.filter((_, i) => i !== idx))
  const handleServiceChange = (idx: number, field: string, val: string) => {
    const updated = [...services]
    updated[idx] = { ...updated[idx], [field]: val }
    setServices(updated)
  }

  // Contact handlers
  const handleAddContact = () => {
    const existingTypes = new Set(contactMethods.map((c) => c.type))
    const availableTypes = ['email', 'telefono', 'instagram', 'linkedin', 'portfolio', 'web']
    if (!myProfile?.whatsapp_verified) {
      availableTypes.push('whatsapp')
    }
    const nextType = availableTypes.find((t) => !existingTypes.has(t)) || 'email'
    setContactMethods([...contactMethods, { type: nextType, value: '', is_public: true }])
  }

  const handleRemoveContact = (idx: number) => {
    const target = contactMethods[idx]
    if (myProfile?.whatsapp_verified && target?.type === 'whatsapp' && !allowChangeVerifiedWA) {
      return
    }
    setContactMethods(contactMethods.filter((_, i) => i !== idx))
  }

  const handleContactChange = (idx: number, field: string, val: string) => {
    const target = contactMethods[idx]
    if (myProfile?.whatsapp_verified && target?.type === 'whatsapp' && !allowChangeVerifiedWA) {
      return
    }
    const updated = [...contactMethods]
    updated[idx] = { ...updated[idx], [field]: val }
    setContactMethods(updated)
  }

  const handleAddLanguage = () => setLanguages([...languages, { language: '', level: 'intermedio', is_public: true }])
  const handleRemoveLanguage = (idx: number) => setLanguages(languages.filter((_, i) => i !== idx))
  const handleLanguageChange = (idx: number, field: 'language' | 'level' | 'is_public', value: string | boolean) => {
    const updated = [...languages]
    updated[idx] = { ...updated[idx], [field]: value } as typeof updated[number]
    setLanguages(updated)
  }

  const handleModalidadChange = (value: WorkModality) => {
    setModalidad(value)
    if (value === 'ambas' && initialModalidad !== 'ambas') {
      setHybridPercentagesEdited(true)
    }
  }

  const handleHybridPctChange = (value: number) => {
    setHybridPresencialPct(value)
    setHybridPercentagesEdited(true)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!consentGranted) {
      setError('Tenés que confirmar el consentimiento para publicar tu perfil y datos de contacto.')
      return
    }

    if (!name.trim()) {
      setError('Ingresá tu nombre o nombre profesional.')
      return
    }

    if (!localidad.trim()) {
      setError('Ingresá tu localidad o barrio.')
      return
    }

    if (!provincia.trim()) {
      setError('Elegí tu provincia.')
      return
    }

    setSubmitting(true)
    setError(null)

    let currentStage = 'storage_upload'
    let currentResource = 'asset'
    let uploadedPhotoUrl: string | null = null
    let uploadedResumeUrl: string | null = null

    const cleanupUnreferencedUploads = async () => {
      if (!user?.id || (!uploadedPhotoUrl && !uploadedResumeUrl)) return
      const { data: persistedProfile, error: persistedProfileError } = await (supabase.from('profiles') as any)
        .select('photo_url, resume_url')
        .eq('id', user.id)
        .maybeSingle()
      if (persistedProfileError) {
        console.warn('No se limpiaron archivos nuevos porque no se pudo confirmar su referencia:', persistedProfileError)
        return
      }

      if (uploadedPhotoUrl && persistedProfile?.photo_url !== uploadedPhotoUrl) {
        await removeOwnedProfileAsset({ storage: supabase.storage, kind: 'photo', userId: user.id, storedUrl: uploadedPhotoUrl }).catch((cleanupError) => {
          console.warn('No se pudo limpiar la foto nueva sin referencia:', cleanupError)
        })
      }
      if (uploadedResumeUrl && persistedProfile?.resume_url !== uploadedResumeUrl) {
        await removeOwnedProfileAsset({ storage: supabase.storage, kind: 'resume', userId: user.id, storedUrl: uploadedResumeUrl }).catch((cleanupError) => {
          console.warn('No se pudo limpiar el CV nuevo sin referencia:', cleanupError)
        })
      }
    }

    try {
      const photoUrl = await uploadProfileAsset({
        file: photoFile,
        kind: 'photo',
        userId: user?.id,
        existingUrl: existingPhotoUrl,
        storage: supabase.storage,
      })
      if (photoFile && photoUrl && photoUrl !== existingPhotoUrl) uploadedPhotoUrl = photoUrl
      const resumeUrl = await uploadProfileAsset({
        file: resumeFile,
        kind: 'resume',
        userId: user?.id,
        existingUrl: existingResumeUrl,
        storage: supabase.storage,
      })
      if (resumeFile && resumeUrl && resumeUrl !== existingResumeUrl) uploadedResumeUrl = resumeUrl
      currentStage = 'profile_save'
      currentResource = 'profile'
      const shouldPersistHybridPercentages = modalidad === 'ambas' && (!isEditing || hybridPercentagesEdited || initialModalidad !== 'ambas')

      const sanitizedSkills = (skills || [])
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter(Boolean)

      const sanitizedServices = (services || [])
        .map((s) => ({
          title: (s?.title || '').trim(),
          description: (s?.description || '').trim(),
          precio_orientativo: (s?.precio_orientativo || '').trim(),
        }))
        .filter((s) => s.title.length > 0)

      const sanitizedContactMethods = (contactMethods || [])
        .map((c) => ({
          ...c,
          type: c?.type || 'whatsapp',
          value: (c?.value || '').trim(),
        }))
        .filter((c) => c.value.length > 0)

      const sanitizedLanguages = (languages || [])
        .map((entry) => ({
          ...entry,
          language: (entry?.language || '').trim(),
          level: entry?.level || 'intermedio',
          is_public: entry?.is_public !== false,
        }))
        .filter((entry) => entry.language.length > 0)

      const payload = {
        name: (name || '').trim(),
        bio: (bio || '').trim(),
        provincia: provincia.trim(),
        localidad: (localidad || '').trim(),
        zona_trabajo: (zonaTrabajo || '').trim(),
        modalidad,
        hybrid_presencial_pct: shouldPersistHybridPercentages ? hybridPresencialPct : null,
        hybrid_remoto_pct: shouldPersistHybridPercentages ? hybridRemotoPct : null,
        disponibilidad,
        status: isSeekerOnly ? 'oculto' : status,
        intent: effectiveIntent,
        skills: sanitizedSkills,
        services: sanitizedServices,
        contact_methods: sanitizedContactMethods,
        languages: sanitizedLanguages,
        photo_url: photoUrl || null,
        resume_url: resumeUrl || null,
        resume_name: resumeFile?.name || existingResumeName || null,
      }

      const res = await createProfile(payload)
      setSubmitting(false)

      if (res.error) {
        await cleanupUnreferencedUploads()
        captureAppError(new Error(res.error), 'profile_asset_upload_or_save', {
          stage: 'profile_save',
          resource: 'profile',
          errorCode: 'profile_creation_failed',
          route: '/crear-perfil',
        })
        setError(res.error)
      } else if (res.slug) {
        currentStage = 'post_save'
        // Registrar habilidades personalizadas en proposed_skills para revisión de admin
        const customSkills = sanitizedSkills.filter((s) => !isKnownWorkOption(s))
        if (customSkills.length > 0 && user?.id) {
          await registerCustomProposedSkills(
            supabase as unknown as ProposedSkillsClient,
            customSkills,
            user.id,
            {
              onQueryError: (queryError) => {
                console.warn('No se pudo registrar una habilidad personalizada para revisión:', {
                  code: queryError.code || 'proposed_skill_insert_error',
                })
              },
              onException: (exception) => {
                captureAppError(exception, 'proposed_skill_insert', {
                  stage: 'post_save',
                  resource: 'proposed_skill',
                  route: '/crear-perfil',
                })
              },
            },
          )
        }

        if (user?.id) {
          const preferenceResult = await saveEmailNotificationsEnabled(user.id, emailNotificationsEnabled)
          if (preferenceResult.error) {
            setError(`El perfil se guardó, pero no pudimos guardar la preferencia de emails: ${preferenceResult.error}`)
            return
          }

          // Si el usuario eligió activar su Tarjeta Digital en el onboarding, la guardamos con su configuración inicial (solo cuentas proveedoras)
          if (!isEditing && activateDigitalCard && !isSeekerOnly) {
            try {
              const createdProfile = await fetchMyProfile()
              if (createdProfile) {
                const defaultCardCfg = getDefaultDigitalCardConfig(createdProfile)
                await saveDigitalCardConfig(createdProfile.id, defaultCardCfg)
              }
            } catch (cardErr) {
              console.warn('No se pudo activar la tarjeta digital en el onboarding:', cardErr)
            }
          }

          // Sólo se elimina la foto anterior después de confirmar que el perfil ya referencia la nueva.
          if (photoFile && existingPhotoUrl && existingPhotoUrl !== photoUrl) {
            try {
              const { data: persistedProfile, error: persistedProfileError } = await (supabase.from('profiles') as any)
                .select('photo_url')
                .eq('id', user.id)
                .maybeSingle()
              if (!persistedProfileError && persistedProfile?.photo_url !== existingPhotoUrl) {
                await removeOwnedProfileAsset({ storage: supabase.storage, kind: 'photo', userId: user.id, storedUrl: existingPhotoUrl })
              }
            } catch (cleanupErr) {
              console.warn('Advertencia no crítica al limpiar foto anterior en Storage:', cleanupErr)
            }
          }
        }
        navigate(`/p/${res.slug}`, {
          state: { justCreated: !isEditing },
        })
      }
    } catch (uploadError: any) {
      await cleanupUnreferencedUploads()
      captureAppError(uploadError, 'profile_asset_upload_or_save', {
        stage: uploadError._stage || currentStage,
        resource: uploadError._resource || currentResource,
        bucket: uploadError._bucket,
        errorType: uploadError.name || 'StorageError',
        errorCode: uploadError.code || uploadError._code,
        statusCode: uploadError.status || uploadError.statusCode,
        route: '/crear-perfil',
      })
      setSubmitting(false)
      setError(uploadError.message || 'No se pudo procesar el archivo.')
    }
  }

  return (
    <div className="container py-8 md:py-12 max-w-2xl mx-auto space-y-8">
      <div>
        <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-[var(--color-laburante-text)] tracking-tight">
          {isEditing ? 'Editar mi perfil profesional' : 'Ofrecé tu trabajo en LABURANTE'}
        </h1>
        <p className="text-xs sm:text-sm text-[var(--color-laburante-text-secondary)] mt-1">
          {isCompletingProviderProfile
            ? 'Podés aparecer aunque el perfil esté incompleto. Completalo lo más posible para mejorar tus chances de que te elijan.'
            : isEditing
            ? 'Actualizá tus especialidades, servicios, zona de cobertura o datos de contacto.'
            : 'Completá lo que sabés hacer para mejorar tus chances de que personas de tu zona te encuentren y contacten. 100% gratuito.'}
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Banner: Editing existing published profile */}
      {isEditing && myProfile && isPublishedProvider && (
        <div className="p-4 sm:p-5 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="text-xs sm:text-sm space-y-0.5">
            <p className="font-bold text-indigo-900 flex items-center gap-1.5">
              <CheckCircle2 size={16} className="text-indigo-600 shrink-0" />
              Tu perfil está activo y publicado
            </p>
            <p className="text-indigo-700 text-xs">
              Los cambios que guardes se reflejarán inmediatamente en las búsquedas públicas.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              to={`/p/${myProfile.slug}`}
              className="px-4 py-2 rounded-xl bg-white border border-indigo-200 font-heading font-bold text-xs text-indigo-700 hover:bg-indigo-100/50 shrink-0 transition-colors shadow-2xs"
            >
              Ver mi perfil público →
            </Link>
            <Link
              to="/mi-tarjeta"
              className="px-4 py-2 rounded-xl bg-white border border-indigo-200 font-heading font-bold text-xs text-indigo-700 hover:bg-indigo-100/50 shrink-0 transition-colors shadow-2xs inline-flex items-center gap-1.5"
            >
              <QrCode size={14} /> Mi tarjeta QR
            </Link>
          </div>
        </div>
      )}

      {isEditing && myProfile && !isPublishedProvider && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 flex items-start gap-3">
          <ArrowRight size={20} className="text-amber-700 shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-1">
            <p className="font-bold text-amber-900">
              {hasProviderIntent ? 'Tu perfil profesional todavía no está publicado' : 'También quiero ofrecer mis servicios'}
            </p>
            <p className="text-amber-800 leading-relaxed text-xs">
              {hasProviderIntent
                ? 'La intención de ofrecer ya está configurada. Guardá el perfil como público para aparecer; completalo lo más posible para mejorar tus chances.'
                : 'Tu cuenta existe para buscar o administrar actividad. Completá tus oficios o servicios y guardá el perfil como público para aparecer en el buscador de proveedores.'}
            </p>
          </div>
        </div>
      )}

      {/* Banner: Arrived from registration */}
      {typeof window !== 'undefined' && window.location.search.includes('from=registro') && !isEditing && (
        <div className="p-4 sm:p-5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-950 flex items-start gap-3">
          <CheckCircle2 size={22} className="text-amber-600 flex-shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-1">
            <p className="font-bold text-amber-900">
              ¡Cuenta creada! Paso 2 de 2: Completá tu perfil profesional
            </p>
            <p className="text-amber-800 leading-relaxed text-xs">
              Ya precargamos tus datos de contacto iniciales. Podés confirmar la publicación aunque el perfil esté incompleto; agregá qué tareas realizás, tu zona habitual y tus datos para mejorar tus chances.
            </p>
          </div>
        </div>
      )}

      {typeof window !== 'undefined' && (window.location.search.includes('confirmed=true') || window.location.hash.includes('access_token')) && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-950 flex items-start gap-3">
          <CheckCircle2 size={22} className="text-emerald-600 flex-shrink-0 mt-0.5" />
          <div className="text-xs sm:text-sm space-y-1">
            <p className="font-bold">
              ¡Tu cuenta está activa!
            </p>
            <p className="text-emerald-800 leading-relaxed">
              Ya precargamos los datos iniciales de tu cuenta. Completá tu presentación, habilidades y confirmá el consentimiento de contacto para que tu perfil quede publicado en LABURANTE.
            </p>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Section 1: Basic Info */}
        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <h2 className="font-heading text-base font-bold text-[var(--color-laburante-text)] pb-2 border-b border-[var(--color-laburante-border)]">
            1. Datos de tu perfil
          </h2>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
              Nombre o nombre profesional <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ej: Juan Pérez o Taller San Martín"
              required
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent focus:ring-2 focus:ring-[var(--color-laburante-indigo)]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
              Presentación breve / ¿Qué sabés hacer?
            </label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Contá brevemente tu experiencia, especialidad o forma de trabajar..."
              rows={3}
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent focus:ring-2 focus:ring-[var(--color-laburante-indigo)] resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                Provincia <span className="text-rose-500">*</span>
              </label>
              <select
                value={provincia}
                required
                onChange={(e) => setProvincia(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent focus:ring-2 focus:ring-[var(--color-laburante-indigo)]"
              >
                <option value="">Elegí tu provincia</option>
                {PROVINCES.map((p) => (
                  <option key={p.slug} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                Localidad o barrio <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={localidad}
                onChange={(e) => setLocalidad(e.target.value)}
                placeholder="ej: Palermo, Rosario, Godoy Cruz..."
                required
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent focus:ring-2 focus:ring-[var(--color-laburante-indigo)]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
              Zona de alcance habitual (opcional)
            </label>
            <input
              type="text"
              value={zonaTrabajo}
              onChange={(e) => setZonaTrabajo(e.target.value)}
              placeholder="ej: Zona Norte y CABA, o hasta 20km a la redonda..."
              className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent focus:ring-2 focus:ring-[var(--color-laburante-indigo)]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                Modalidad de trabajo
              </label>
              <select
                value={modalidad}
                onChange={(e) => handleModalidadChange(e.target.value as WorkModality)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent"
              >
                <option value="presencial">Presencial en zona</option>
                <option value="remoto">100% Remoto</option>
                <option value="ambas">Híbrido</option>
              </select>
              {modalidad === 'ambas' && (
                <div className="mt-3 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/50 p-3">
                  <div className="flex items-center justify-between gap-3 text-[11px] font-semibold text-[var(--color-laburante-text-secondary)]">
                    <span>Presencial {hybridPresencialPct}%</span>
                    <span>Remoto {hybridRemotoPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={10}
                    value={hybridPresencialPct}
                    onChange={(e) => handleHybridPctChange(Number(e.target.value))}
                    className="mt-2 w-full accent-[var(--color-laburante-indigo)]"
                    aria-label="Porcentaje presencial en modalidad híbrida"
                  />
                  <p className="mt-1 text-[10px] leading-relaxed text-[var(--color-laburante-text-muted)]">
                    {formatModality('ambas', hybridPresencialPct, hybridRemotoPct)}. La suma siempre es 100%.
                  </p>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-1">
                Disponibilidad actual
              </label>
              <select
                value={disponibilidad}
                onChange={(e) => setDisponibilidad(e.target.value as any)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent"
              >
                <option value="disponible">Disponible de inmediato</option>
                <option value="ocupado">Con demora / agenda ocupada</option>
                <option value="no_disponible">Pausado temporalmente</option>
              </select>
            </div>
          </div>

          {!((myProfile?.account_type || user?.user_metadata?.account_type) === 'empresa') && (
            <div className="pt-3 mt-2 border-t border-[var(--color-laburante-border)]">
              <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-2">
                Intención de este perfil
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {([
                  ['buscar', 'Buscar a alguien', 'Usar la cuenta para encontrar profesionales.'],
                  ['ofrecer', 'Ofrecer mi trabajo', 'Podés aparecer aunque el perfil esté incompleto.'],
                  ['ambas', 'Ambas cosas', 'Buscar y ofrecer servicios aunque el perfil esté incompleto.'],
                ] as const).map(([value, title, description]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setIntent(value)
                      if (value === 'buscar') {
                        setActivateDigitalCard(false)
                      }
                    }}
                    className={`p-3 rounded-2xl border text-left transition-colors ${
                      effectiveIntent === value
                        ? 'border-[var(--color-laburante-indigo)] bg-indigo-50/70 ring-2 ring-indigo-500/20'
                        : 'border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)]'
                    }`}
                  >
                    <p className="font-heading font-bold text-xs">{title}</p>
                    <p className="text-[11px] leading-relaxed mt-0.5 opacity-80">{description}</p>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-[var(--color-laburante-text-muted)]">
                La intención define si tu perfil aparece en búsquedas públicas: <strong>Buscar a alguien</strong> no tiene visibilidad pública ni tarjeta QR; <strong>Ofrecer mi trabajo</strong> y <strong>Ambas cosas</strong> sí te hacen visible en el buscador.
              </p>
            </div>
          )}

          {/* Visibility: Public vs Private (desactivado para cuentas de solo búsqueda) */}
          <div className="pt-3 mt-2 border-t border-[var(--color-laburante-border)]">
            <label className="block text-xs font-semibold text-[var(--color-laburante-text)] mb-2">
              Visibilidad de tu perfil en LABURANTE
            </label>
            {isSeekerOnly ? (
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 text-slate-800 space-y-1.5">
                <div className="flex items-center gap-2">
                  <EyeOff size={16} className="text-slate-600 shrink-0" />
                  <p className="font-heading font-bold text-xs text-slate-900">
                    Cuenta en modo Búsqueda (no aparece en búsquedas públicas)
                  </p>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-700">
                  La opción <strong>Público / Privado</strong> está desactivada porque elegiste <strong>Buscar a alguien</strong>. Esa elección de intención es la que define tu visibilidad: las cuentas de búsqueda no se muestran en el directorio ni tienen tarjeta QR pública. Si en algún momento querés ofrecer tu trabajo, cambiá la intención de arriba a <strong>Ofrecer mi trabajo</strong> o <strong>Ambas cosas</strong>.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setStatus('activo')}
                  className={`p-3.5 rounded-2xl border text-left transition-colors flex items-start gap-3 cursor-pointer ${
                    status === 'activo'
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950 ring-2 ring-emerald-500/20 shadow-2xs'
                      : 'border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)]'
                  }`}
                >
                  <Eye size={18} className={status === 'activo' ? 'text-emerald-600 mt-0.5 shrink-0' : 'text-gray-400 mt-0.5 shrink-0'} />
                  <div>
                    <p className="font-heading font-bold text-xs">🟢 Público (Activo)</p>
                    <p className="text-[11px] leading-relaxed mt-0.5 opacity-80">
                      Aparece en búsquedas y categorías. Nuevos clientes pueden encontrarte y pedirte presupuestos.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setStatus('oculto')}
                  className={`p-3.5 rounded-2xl border text-left transition-colors flex items-start gap-3 cursor-pointer ${
                    status === 'oculto'
                      ? 'border-amber-300 bg-amber-50/70 text-amber-950 ring-2 ring-amber-500/20 shadow-2xs'
                      : 'border-[var(--color-laburante-border)] hover:bg-[var(--color-laburante-surface-alt)] text-[var(--color-laburante-text-secondary)]'
                  }`}
                >
                  <EyeOff size={18} className={status === 'oculto' ? 'text-amber-600 mt-0.5 shrink-0' : 'text-gray-400 mt-0.5 shrink-0'} />
                  <div>
                    <p className="font-heading font-bold text-xs">🔒 Privado / Pausado</p>
                    <p className="text-[11px] leading-relaxed mt-0.5 opacity-80">
                      Dejás de aparecer en el buscador. Ideal si tenés la agenda llena o estás de vacaciones sin borrar tu cuenta.
                    </p>
                  </div>
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2 border-b border-[var(--color-laburante-border)] pb-2"><Upload size={17} className="text-[var(--color-laburante-indigo)]" /><h2 className="font-heading text-base font-bold">Foto y CV</h2></div>
          <p className="text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]">Mejorá tu presentación con una foto y un CV opcional. Podés recortar y centrar tu foto para que se vea perfecta en tu perfil.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-4 text-xs hover:bg-[var(--color-laburante-surface-alt)]">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Foto de perfil</span>
                {photoFile && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhotoFile(null)
                      setPhotoPreviewUrl('')
                    }}
                    className="text-[10px] text-rose-600 hover:underline"
                  >
                    Quitar
                  </button>
                )}
              </div>

              <div className="mt-3 flex items-center gap-3">
                {(photoPreviewUrl || existingPhotoUrl) ? (
                  <img
                    src={photoPreviewUrl || existingPhotoUrl}
                    alt="Vista previa"
                    className="h-14 w-14 rounded-full object-cover border-2 border-indigo-600 shrink-0"
                  />
                ) : (
                  <div className="h-14 w-14 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                    <User size={20} />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <label className="btn-dark cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold">
                    <span>{photoFile || existingPhotoUrl ? 'Cambiar foto' : 'Elegir foto'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) {
                          setCropModalFile(file)
                          setCropModalOpen(true)
                        }
                        e.target.value = ''
                      }}
                      className="hidden"
                    />
                  </label>
                  {photoFile && <span className="block mt-1 text-[10px] text-emerald-700 font-medium">Foto lista para guardar</span>}
                </div>
              </div>
            </div>

            <label className="cursor-pointer rounded-2xl border border-dashed border-[var(--color-laburante-border)] p-4 text-xs hover:bg-[var(--color-laburante-surface-alt)]"><span className="font-semibold">CV o presentación</span><input type="file" accept=".pdf,.doc,.docx,.csv,.txt,application/pdf,text/plain,text/csv" onChange={(e) => setResumeFile(e.target.files?.[0] || null)} className="mt-2 block w-full text-[11px]" />{resumeFile?.name || existingResumeUrl ? <span className="mt-2 flex items-center gap-1 text-emerald-700"><FileText size={13} />{resumeFile?.name || existingResumeName || 'CV cargado'}</span> : null}</label>
          </div>

          <AvatarCropModal
            file={cropModalFile}
            isOpen={cropModalOpen}
            onClose={() => setCropModalOpen(false)}
            onSave={(croppedFile, previewUrl) => {
              setPhotoFile(croppedFile)
              setPhotoPreviewUrl(previewUrl)
            }}
          />
        </section>

        {/* Section 2: Skills */}
        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-[var(--color-laburante-border)]">
            <h2 className="font-heading text-base font-bold text-[var(--color-laburante-text)]">
              2. Habilidades y oficios
            </h2>
            <span className="text-xs text-[var(--color-laburante-text-muted)]">
              {skills.filter((s) => s.trim()).length} seleccionada{skills.filter((s) => s.trim()).length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="space-y-3">
            {/* Buscador directo de habilidades */}
            <div className="relative">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={16} className="absolute left-3.5 top-3 text-[var(--color-laburante-text-muted)]" />
                  <input
                    type="text"
                    value={skillQuery}
                    onChange={(e) => setSkillQuery(e.target.value)}
                    placeholder="Buscá tu oficio o habilidad (ej. Acompañante terapéutico, Electricista...)"
                    className="w-full pl-10 pr-3.5 py-2.5 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] focus:border-amber-400 focus:outline-none"
                  />
                </div>
                {skillQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => handleSelectSkillItem(skillQuery)}
                    className="px-4 py-2.5 text-xs font-bold rounded-xl bg-amber-600 text-white hover:bg-amber-700 transition-colors shrink-0 cursor-pointer shadow-xs"
                  >
                    Agregar
                  </button>
                )}
              </div>

              {/* Sugerencias de autocompletado */}
              {filteredSkillSuggestions.length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 bg-[var(--color-laburante-surface)] border border-[var(--color-laburante-border)] rounded-2xl shadow-xl z-20 overflow-hidden divide-y divide-[var(--color-laburante-border)]/40 max-h-60 overflow-y-auto">
                  {filteredSkillSuggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => handleSelectSkillItem(suggestion)}
                      className="w-full text-left px-4 py-2.5 text-xs text-[var(--color-laburante-text)] hover:bg-amber-50 hover:text-amber-950 font-medium flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <span>{suggestion}</span>
                      <span className="text-[10px] text-emerald-800 font-bold bg-emerald-100 px-2 py-0.5 rounded-full">+ Seleccionar</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Sugerencia de habilidad personalizada si no existe en catálogo */}
            {skillQuery.trim() && !isKnownWorkOption(skillQuery) && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-amber-900 font-medium">
                  ¿No encontrás "{skillQuery.trim()}"? Podés sumarla como propuesta a tu perfil:
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectSkillItem(skillQuery)}
                  className="px-3 py-1.5 bg-amber-600 text-white text-xs font-bold rounded-lg hover:bg-amber-700 shrink-0 cursor-pointer"
                >
                  + Agregar al perfil
                </button>
              </div>
            )}

            {/* Listado de habilidades agregadas en chips */}
            <div className="flex flex-wrap gap-2 pt-1">
              {skills.filter((s) => s.trim()).map((skill) => (
                <span
                  key={skill}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 border border-amber-200 text-amber-950 shadow-2xs"
                >
                  <span>{skill}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveSkillItem(skill)}
                    className="text-amber-700 hover:text-rose-600 p-0.5 rounded-md cursor-pointer transition-colors"
                    title="Eliminar habilidad"
                  >
                    <X size={13} />
                  </button>
                </span>
              ))}
              {skills.filter((s) => s.trim()).length === 0 && (
                <p className="text-xs text-[var(--color-laburante-text-muted)] italic py-1">
                  Aún no agregaste habilidades. Escribí una arriba para empezar.
                </p>
              )}
            </div>

            {/* Explorador opcional de categorías */}
            <div className="pt-2 border-t border-[var(--color-laburante-border)]/50">
              <button
                type="button"
                onClick={() => setShowCategoryBrowser(!showCategoryBrowser)}
                className="text-xs text-[var(--color-laburante-indigo)] font-semibold hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>{showCategoryBrowser ? 'Ocultar catálogo por categorías' : 'O explorar categorías predefinidas'}</span>
              </button>
              {showCategoryBrowser && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-64 overflow-y-auto p-3 border border-[var(--color-laburante-border)] rounded-2xl bg-[var(--color-laburante-surface-alt)]/30">
                  {CATEGORIES.filter((c) => c.subcategories?.length && !c.hidden).map((cat) => (
                    <div key={cat.id} className="p-2 space-y-1">
                      <p className="text-[11px] font-bold text-[var(--color-laburante-text)]">{cat.icon} {cat.name}</p>
                      <div className="flex flex-wrap gap-1">
                        {cat.subcategories?.slice(0, 8).map((sub) => (
                          <button
                            key={sub}
                            type="button"
                            onClick={() => handleSelectSkillItem(sub)}
                            className={`text-[10px] px-2 py-0.5 rounded-lg border transition-colors cursor-pointer ${
                              skills.includes(sub)
                                ? 'bg-emerald-100 border-emerald-300 text-emerald-900 font-bold'
                                : 'bg-white border-[var(--color-laburante-border)] hover:bg-amber-50 text-[var(--color-laburante-text-secondary)]'
                            }`}
                          >
                            {skills.includes(sub) ? `✓ ${sub}` : `+ ${sub}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--color-laburante-text-muted)]">
            Podés buscar y agregar tantas habilidades como ofrezcas. Si tu oficio no figura, podés proponerlo directamente y quedará asociado a tu perfil.
          </p>
        </section>

        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center justify-between border-b border-[var(--color-laburante-border)] pb-2">
            <div className="flex items-center gap-2"><Languages size={17} className="text-[var(--color-laburante-indigo)]" /><h2 className="font-heading text-base font-bold">Idiomas</h2></div>
            <button type="button" onClick={handleAddLanguage} className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-laburante-indigo)] hover:underline"><Plus size={14} /> Agregar idioma</button>
          </div>
          <p className="text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]">Mostrá los idiomas que podés usar en trabajos y elegí el nivel real de dominio.</p>
          {languages.length === 0 ? <p className="rounded-xl border border-dashed border-[var(--color-laburante-border)] p-4 text-xs text-[var(--color-laburante-text-muted)]">Todavía no agregaste idiomas.</p> : <div className="space-y-2">
            {languages.map((entry, idx) => <div key={idx} className="grid grid-cols-[1fr_auto_auto] items-center gap-2">
              <input value={entry.language} onChange={(e) => handleLanguageChange(idx, 'language', e.target.value)} placeholder="Ej: Inglés" className="min-w-0 rounded-xl border border-[var(--color-laburante-border)] px-3.5 py-2 text-sm" />
              <select value={entry.level} onChange={(e) => handleLanguageChange(idx, 'level', e.target.value)} className="rounded-xl border border-[var(--color-laburante-border)] px-2.5 py-2 text-xs"><option value="basico">Básico</option><option value="intermedio">Intermedio</option><option value="avanzado">Avanzado</option><option value="bilingue">Bilingüe</option><option value="nativo">Nativo</option></select>
              <button type="button" onClick={() => handleRemoveLanguage(idx)} className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600" aria-label="Quitar idioma"><Trash2 size={16} /></button>
            </div>)}
          </div>}
        </section>

        {/* Section 3: Services & Prices */}
        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-[var(--color-laburante-border)]">
            <h2 className="font-heading text-base font-bold text-[var(--color-laburante-text)]">
              3. Servicios que ofrecés
            </h2>
            <button
              type="button"
              onClick={handleAddService}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-laburante-indigo)] hover:underline"
            >
              <Plus size={14} /> Agregar servicio
            </button>
          </div>

          <div className="space-y-4">
            {services.map((srv, idx) => (
              <div key={idx} className="p-4 rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)]/30 space-y-3 relative">
                <div className="flex items-start justify-between gap-2">
                  <input
                    type="text"
                    value={srv.title}
                    onChange={(e) => handleServiceChange(idx, 'title', e.target.value)}
                    placeholder="Título del servicio (ej: Reparación de pérdidas o canillas)"
                    className="flex-1 px-3 py-2 text-sm font-semibold rounded-xl border border-[var(--color-laburante-border)] bg-white"
                  />
                  {services.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveService(idx)}
                      className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600"
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2">
                    <input
                      type="text"
                      value={srv.description}
                      onChange={(e) => handleServiceChange(idx, 'description', e.target.value)}
                      placeholder="Breve descripción de lo que incluye..."
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-[var(--color-laburante-border)] bg-white"
                    />
                  </div>
                  <div>
                    <input
                      type="text"
                      value={srv.precio_orientativo}
                      onChange={(e) => handleServiceChange(idx, 'precio_orientativo', e.target.value)}
                      placeholder="Precio orientativo (opcional)"
                      className="w-full px-3 py-1.5 text-xs rounded-xl border border-[var(--color-laburante-border)] bg-white"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Section 4: Voluntary Contact Methods & Consent */}
        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-[var(--color-laburante-border)]">
            <h2 className="font-heading text-base font-bold text-[var(--color-laburante-text)]">
              4. Medios de contacto voluntarios
            </h2>
            <button
              type="button"
              onClick={handleAddContact}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--color-laburante-indigo)] hover:underline"
            >
              <Plus size={14} /> Agregar otro medio
            </button>
          </div>

          <p className="text-xs text-[var(--color-laburante-text-secondary)]">
            Solo cargá aquellos canales a través de los cuales deseás que la gente te escriba o llame.
          </p>

          <div className="space-y-3">
            {contactMethods.map((c, idx) => {
              const isVerifiedWA = Boolean(myProfile?.whatsapp_verified && c.type === 'whatsapp' && !allowChangeVerifiedWA)

              return (
                <div key={idx} className="space-y-1.5">
                  <div className="flex flex-col sm:flex-row items-center gap-2">
                    <select
                      value={c.type}
                      disabled={isVerifiedWA}
                      onChange={(e) => handleContactChange(idx, 'type', e.target.value)}
                      className={`w-full sm:w-40 px-3 py-2 text-xs rounded-xl border border-[var(--color-laburante-border)] bg-transparent capitalize ${isVerifiedWA ? 'bg-slate-50 opacity-80 cursor-not-allowed font-semibold' : ''}`}
                    >
                      <option value="whatsapp">WhatsApp</option>
                      <option value="telefono">Teléfono</option>
                      <option value="email">Email</option>
                      <option value="instagram">Instagram</option>
                      <option value="linkedin">LinkedIn</option>
                      <option value="portfolio">Portfolio</option>
                      <option value="web">Sitio Web</option>
                    </select>

                    <input
                      type="text"
                      value={c.value}
                      readOnly={isVerifiedWA}
                      disabled={isVerifiedWA}
                      onChange={(e) => handleContactChange(idx, 'value', e.target.value)}
                      placeholder="ej: 11 2345-6789 o @mi.perfil o miweb.com"
                      className={`flex-1 w-full px-3.5 py-2 text-sm rounded-xl border border-[var(--color-laburante-border)] bg-transparent ${isVerifiedWA ? 'bg-emerald-50/40 border-emerald-300 font-semibold text-emerald-950 cursor-not-allowed' : ''}`}
                    />

                    {/* WhatsApp Verification Status / Action */}
                    {c.type === 'whatsapp' && c.value.trim() && (
                      <div className="self-end sm:self-center shrink-0">
                        {myProfile?.whatsapp_verified ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <ShieldCheck size={14} className="text-emerald-600" />
                            <span>Verificado</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setWhatsappModalOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 transition-colors shadow-2xs cursor-pointer"
                            title="Certificar que este número te pertenece"
                          >
                            <ShieldAlert size={14} className="text-amber-600" />
                            <span>Verificar WhatsApp</span>
                          </button>
                        )}
                      </div>
                    )}

                    {!isVerifiedWA && contactMethods.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveContact(idx)}
                        className="p-2 text-[var(--color-laburante-text-muted)] hover:text-rose-600 self-end sm:self-center cursor-pointer"
                        title="Eliminar este medio de contacto"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>

                  {Boolean(myProfile?.whatsapp_verified && c.type === 'whatsapp') && !allowChangeVerifiedWA && (
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 px-3 py-2 text-xs text-emerald-900 space-y-1.5">
                      <div className="flex items-start gap-2">
                        <ShieldCheck size={15} className="text-emerald-600 shrink-0 mt-0.5" />
                        <span className="text-[11px] leading-relaxed">
                          <strong>WhatsApp verificado oficialmente.</strong> Este número tiene el sello de confianza activo.
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAllowChangeVerifiedWA(true)}
                        className="text-[11px] text-amber-700 hover:text-amber-900 underline underline-offset-2 cursor-pointer ml-[23px]"
                      >
                        Quiero cambiar mi número de WhatsApp
                      </button>
                    </div>
                  )}
                  {Boolean(myProfile?.whatsapp_verified && c.type === 'whatsapp') && allowChangeVerifiedWA && (
                    <div className="rounded-xl bg-amber-50/70 border border-amber-300 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
                      <ShieldAlert size={15} className="text-amber-600 shrink-0 mt-0.5" />
                      <span className="text-[11px] leading-relaxed">
                        <strong>Atención:</strong> si cambiás tu número de WhatsApp, la verificación anterior se invalidará y necesitarás verificar el nuevo número para recuperar el sello de confianza.
                      </span>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* CRITICAL CONSENT CHECKBOX */}
          <div className="pt-4 mt-4 border-t border-[var(--color-laburante-border)]">
            <label className="flex items-start gap-3 cursor-pointer p-4 rounded-2xl bg-amber-50/80 border border-amber-200">
              <input
                type="checkbox"
                checked={consentGranted}
                onChange={(e) => setConsentGranted(e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-amber-300 text-[var(--color-laburante-accent)] focus:ring-0 cursor-pointer"
                required
              />
              <span className="text-xs text-amber-950 leading-relaxed font-medium">
                <strong>Consentimiento expreso de publicación:</strong> Entiendo y autorizo a que los datos de contacto y servicios que he ingresado voluntariamente sean visibles en mi perfil público de LABURANTE para que potenciales clientes o colaboradores puedan comunicarse conmigo.
              </span>
            </label>
          </div>
        </section>

        <section className="rounded-3xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface)] p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-2 border-b border-[var(--color-laburante-border)] pb-2">
            <Mail size={17} className="text-[var(--color-laburante-indigo)]" />
            <h2 className="font-heading text-base font-bold text-[var(--color-laburante-text)]">Notificaciones por email</h2>
          </div>
          <label className="flex items-start gap-3 cursor-pointer rounded-2xl border border-[var(--color-laburante-border)] bg-[var(--color-laburante-surface-alt)] p-4">
            <input
              type="checkbox"
              checked={emailNotificationsEnabled}
              onChange={(event) => setEmailNotificationsEnabled(event.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[var(--color-laburante-border)] text-[var(--color-laburante-indigo)] focus:ring-0 cursor-pointer"
            />
            <span className="text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]">
              Recibir también por email las novedades importantes de tu cuenta. La campanita de LABURANTE sigue funcionando aunque desactives esta opción.
            </span>
          </label>
        </section>

        {/* Opt-in Tarjeta Digital en onboarding (solo nuevos perfiles que ofrecen servicios) */}
        {!isEditing && !isSeekerOnly && (
          <section className="p-5 sm:p-6 rounded-3xl border border-indigo-200 bg-indigo-50/40 space-y-3">
            <div className="flex items-start gap-2.5">
              <QrCode size={18} className="text-[var(--color-laburante-indigo)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="font-heading font-bold text-sm text-[var(--color-laburante-text)]">
                  Tarjeta Digital con código QR (opcional)
                </h2>
                <p className="text-xs leading-relaxed text-[var(--color-laburante-text-secondary)]">
                  Podés tener tu tarjeta digital personal (con enlace propio y PDF descargable) para compartir tu trabajo por WhatsApp o redes. Vos elegís si querés activarla ahora o configurarla más adelante desde tu perfil.
                </p>
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer rounded-2xl border border-indigo-200/80 bg-white px-4 py-3">
              <input
                type="checkbox"
                checked={activateDigitalCard}
                onChange={(event) => setActivateDigitalCard(event.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[var(--color-laburante-border)] text-[var(--color-laburante-indigo)] focus:ring-0 cursor-pointer"
              />
              <span className="text-xs font-semibold text-[var(--color-laburante-text)] leading-relaxed">
                Sí, activar mi Tarjeta Digital y código QR al publicar mi perfil
              </span>
            </label>
          </section>
        )}

        {/* Submit Button */}
        <div className="pt-2">
          <button
            type="submit"
            disabled={submitting}
            className="btn-dark w-full py-4 px-6 rounded-2xl font-heading font-bold text-base transition-all shadow-md disabled:opacity-50"
          >
            {submitting
              ? 'Guardando cambios...'
              : isEditing
              ? 'Guardar y actualizar mi perfil'
              : 'Publicar mi perfil en LABURANTE'}
          </button>
        </div>

        {/* Danger Zone: Delete Account / Profile */}
        {isEditing && (
          <div className="pt-6 border-t border-[var(--color-laburante-border)]">
            <div className="p-5 sm:p-6 rounded-3xl border border-rose-200 bg-rose-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="font-heading font-bold text-sm text-rose-950 flex items-center gap-1.5">
                  <AlertTriangle size={15} className="text-rose-600" />
                  Dar de baja mi perfil y cuenta
                </h3>
                <p className="text-xs text-rose-800 leading-relaxed">
                  Si no vas a ofrecer más servicios en LABURANTE, podés eliminar tu perfil indicando el motivo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteModalOpen(true)}
                className="py-2.5 px-4 rounded-xl border border-rose-300 bg-white hover:bg-rose-100 text-rose-700 text-xs font-bold transition-colors shrink-0 shadow-2xs cursor-pointer"
              >
                Dar de baja mi perfil
              </button>
            </div>
          </div>
        )}
      </form>

      {/* WhatsApp Verification Modal */}
      <WhatsAppVerificationModal
        isOpen={whatsappModalOpen}
        onClose={() => {
          setWhatsappModalOpen(false)
          void fetchMyProfile()
        }}
        profileId={myProfile?.id || user?.id || ''}
        phone={contactMethods.find((c) => c.type === 'whatsapp')?.value || contactMethods.find((c) => c.type === 'telefono')?.value || ''}
        profileName={name || myProfile?.name || 'Mi Perfil'}
        profileSlug={myProfile?.slug || (name ? name.toLowerCase().replace(/[^a-z0-9]+/g, '-') : '')}
      />

      {/* Delete Account Modal */}
      {myProfile && (
        <DeleteAccountModal
          isOpen={deleteModalOpen}
          onClose={() => setDeleteModalOpen(false)}
          profileId={myProfile.id}
          profileName={myProfile.name}
        />
      )}
    </div>
  )
}

