import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuthStore } from '@/stores/auth-store'
import { useProfileStore, type ProfileWithDetails } from '@/stores/profile-store'
import { isCompanyAccount } from '@/lib/account'
import { normalizeProfileIntent } from '@/lib/profile-publication'
import { fetchDigitalCardConfigResult } from '@/lib/digital-card'
import { supabase } from '@/lib/supabase'
import {
  ACCOUNT_READINESS_EVENT,
  computeAccountReadiness,
  type AccountReadinessState,
  type ReadinessCardRecordInput,
  type ReadinessWhatsAppRequestInput,
} from '@/lib/account-readiness'

export interface UseAccountReadinessResult extends AccountReadinessState {
  applicable: boolean
  profile: ProfileWithDetails | null
  refresh: () => Promise<void>
}

export function useAccountReadiness(): UseAccountReadinessResult {
  const { user, loading: authLoading, isAdmin } = useAuthStore()
  const { myProfile, fetchMyProfile } = useProfileStore()

  const [state, setState] = useState<AccountReadinessState>(() =>
    computeAccountReadiness(null, null, null, { loading: true })
  )
  const [applicable, setApplicable] = useState(false)
  const [resolvedProfile, setResolvedProfile] = useState<ProfileWithDetails | null>(null)
  const requestSeqRef = useRef(0)

  const loadReadiness = useCallback(
    async (forceProfileRefresh = false) => {
      const seq = ++requestSeqRef.current

      if (authLoading) {
        setState(computeAccountReadiness(null, null, null, { loading: true }))
        return
      }

      if (!user || isAdmin) {
        setApplicable(false)
        setResolvedProfile(null)
        setState(computeAccountReadiness(null, null, null, { loading: false }))
        return
      }

      setState((prev) => ({ ...prev, loading: true, error: null }))

      let profile: ProfileWithDetails | null = forceProfileRefresh
        ? await fetchMyProfile()
        : myProfile || (await fetchMyProfile())

      if (seq !== requestSeqRef.current) return

      const resolvedIntent = normalizeProfileIntent(profile?.intent || user.user_metadata?.intent)
      if (isCompanyAccount(user, profile) || resolvedIntent === 'buscar') {
        setApplicable(false)
        setResolvedProfile(profile)
        setState(computeAccountReadiness(profile, null, null, { loading: false }))
        return
      }

      setApplicable(true)
      setResolvedProfile(profile)

      if (!profile?.id) {
        setState(computeAccountReadiness(null, null, null, { loading: false }))
        return
      }

      const cardPromise = fetchDigitalCardConfigResult(profile.id)

      const waPromise: Promise<ReadinessWhatsAppRequestInput | null> =
        profile.whatsapp_verified === true
          ? Promise.resolve(null)
          : (async () => {
              try {
                const { data, error } = await (supabase.from('whatsapp_verification_requests') as any)
                  .select('status, expires_at')
                  .eq('profile_id', profile.id)
                  .eq('status', 'pendiente')
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle()

                if (error) return null
                return data ? { status: data.status, expires_at: data.expires_at } : null
              } catch {
                return null
              }
            })()

      const [cardRes, pendingWaRequest] = await Promise.all([cardPromise, waPromise])
      if (seq !== requestSeqRef.current) return

      const cardRecord: ReadinessCardRecordInput | null = cardRes.data
        ? { card_key: cardRes.data.card_key, config: cardRes.data.config }
        : null

      setState(
        computeAccountReadiness(profile, cardRecord, pendingWaRequest, {
          loading: false,
          cardFetchError: cardRes.error,
        })
      )
    },
    [authLoading, user, isAdmin, myProfile, fetchMyProfile]
  )

  useEffect(() => {
    void loadReadiness(false)
  }, [loadReadiness])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const handleChanged = () => {
      void loadReadiness(false)
    }
    window.addEventListener(ACCOUNT_READINESS_EVENT, handleChanged)
    return () => {
      window.removeEventListener(ACCOUNT_READINESS_EVENT, handleChanged)
    }
  }, [loadReadiness])

  const refresh = useCallback(async () => {
    await loadReadiness(true)
  }, [loadReadiness])

  return {
    ...state,
    applicable,
    profile: resolvedProfile,
    refresh,
  }
}
