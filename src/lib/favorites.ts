import { supabase } from '@/lib/supabase'

export async function fetchFavoriteProfileIds(profileIds?: string[]): Promise<{ ids: Set<string>; error: string | null }> {
  const ids = new Set<string>()

  try {
    const { data: authData } = await supabase.auth.getUser()
    if (!authData.user) return { ids, error: null }

    let query = (supabase.from('profile_favorites') as any)
      .select('profile_id')
      .eq('user_id', authData.user.id)

    const filteredIds = Array.from(new Set((profileIds || []).filter(Boolean)))
    if (filteredIds.length) query = query.in('profile_id', filteredIds)

    const { data, error } = await query
    if (error) return { ids, error: error.message || 'No se pudieron cargar tus favoritos.' }

    for (const row of data || []) {
      if (row?.profile_id) ids.add(String(row.profile_id))
    }
    return { ids, error: null }
  } catch (error: any) {
    return { ids, error: error?.message || 'No se pudieron cargar tus favoritos.' }
  }
}

export async function setProfileFavorite(profileId: string, favorite: boolean): Promise<{ error: string | null }> {
  try {
    const { data: authData } = await supabase.auth.getUser()
    if (!authData.user) return { error: 'Iniciá sesión para guardar favoritos.' }

    if (favorite) {
      const { error } = await (supabase.from('profile_favorites') as any)
        .upsert({ user_id: authData.user.id, profile_id: profileId }, { onConflict: 'user_id,profile_id', ignoreDuplicates: true })
      return { error: error?.message || null }
    }

    const { error } = await (supabase.from('profile_favorites') as any)
      .delete()
      .eq('user_id', authData.user.id)
      .eq('profile_id', profileId)
    return { error: error?.message || null }
  } catch (error: any) {
    return { error: error?.message || 'No se pudo actualizar el favorito.' }
  }
}
