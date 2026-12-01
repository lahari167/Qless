import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { AppShell } from './components/AppShell'
import './index.css'
import { ApiError } from './lib/api'
import { RequireAuth } from './lib/session'
import { FullPageSpinner } from './components/ui'
import { Login, Register } from './pages/Auth'
import Landing from './pages/Landing'
import NotFound from './pages/NotFound'

const Analytics = lazy(() => import('./pages/Analytics'))
const CounterDesk = lazy(() => import('./pages/CounterDesk'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const Onboarding = lazy(() => import('./pages/Onboarding'))
const PublicJoin = lazy(() => import('./pages/PublicJoin'))
const QueueControl = lazy(() => import('./pages/QueueControl'))
const Queues = lazy(() => import('./pages/Queues'))
const SettingsPage = lazy(() => import('./pages/Settings'))
const TokenTrack = lazy(() => import('./pages/TokenTrack'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: true,
      refetchIntervalInBackground: true,
      retry: (count, error) => {
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
        return count < 2
      },
    },
  },
})

const router = createBrowserRouter([
  { path: '/', element: <Landing /> },
  { path: '/login', element: <Login /> },
  { path: '/register', element: <Register /> },
  {
    path: '/onboarding',
    element: (
      <RequireAuth needsOrg={false}>
        <Onboarding />
      </RequireAuth>
    ),
  },
  {
    path: '/app',
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'queues', element: <Queues /> },
      { path: 'queues/:queueId', element: <QueueControl /> },
      { path: 'analytics', element: <Analytics /> },
      { path: 'settings', element: <SettingsPage /> },
    ],
  },
  {
    path: '/app/counters/:counterId',
    element: (
      <RequireAuth>
        <CounterDesk />
      </RequireAuth>
    ),
  },
  { path: '/q/:slug', element: <PublicJoin /> },
  { path: '/t/:tokenId', element: <TokenTrack /> },
  { path: '*', element: <NotFound /> },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <Suspense fallback={<FullPageSpinner label="Loading" />}>
        <RouterProvider router={router} />
      </Suspense>
    </QueryClientProvider>
  </StrictMode>,
)
