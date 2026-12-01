import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError } from './api'
import type { Role, Session } from './types'
import { FullPageSpinner } from '../components/ui'

export function useSession() {
  return useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      try {
        return await api<Session>('/auth/me')
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
    staleTime: 60_000,
    retry: 1,
  })
}

export function useRole(): Role | null {
  return useSession().data?.role ?? null
}

export function canManage(role: Role | null) {
  return role === 'owner' || role === 'admin'
}

export function useSignOut() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: () => api<void>('/auth/logout', { method: 'POST' }),
    onSettled: () => {
      qc.clear()
      qc.setQueryData(['session'], null)
      navigate('/login', { replace: true })
    },
  })
}

export function RequireAuth({ children, needsOrg = true }: { children: ReactNode; needsOrg?: boolean }) {
  const { data, isPending, isError } = useSession()
  const location = useLocation()
  if (isPending) return <FullPageSpinner label="Loading your workspace" />
  if (isError || !data) return <Navigate to="/login" replace state={{ from: location.pathname }} />
  if (needsOrg && !data.organization) return <Navigate to="/onboarding" replace />
  if (!needsOrg && data.organization) return <Navigate to="/app" replace />
  return <>{children}</>
}
