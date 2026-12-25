import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Toaster } from 'sonner'
import { DooTaskProvider, useDooTask } from '@/lib/dootask'
import { LocaleProvider } from '@/lib/i18n'
import { PublicCareersPage } from '@/pages/PublicCareersPage'
import { PublicJobApplyPage } from '@/pages/PublicJobApplyPage'
import { RecruitingWorkbench } from '@/pages/RecruitingWorkbench'
import '@/styles.css'

type ResolvedRoute =
  | { kind: 'workbench' }
  | { kind: 'public-careers' }
  | { kind: 'public-job'; slug: string }

function resolveRoute(pathname: string): ResolvedRoute {
  const jobMatch = pathname.match(/(?:^|\/apps\/recruiting)\/j\/([^/?#]+)/)
  if (jobMatch?.[1]) {
    return {
      kind: 'public-job',
      slug: decodeURIComponent(jobMatch[1]),
    }
  }
  if (/(?:^|\/apps\/recruiting)\/careers\/?$/.test(pathname)) {
    return { kind: 'public-careers' }
  }
  return { kind: 'workbench' }
}

function AppToaster() {
  const { theme } = useDooTask()
  return (
    <Toaster
      position="bottom-center"
      theme={theme}
      richColors
      toastOptions={{
        style: {
          marginBottom: 'var(--safe-bottom)',
        },
      }}
    />
  )
}

function RootApp() {
  const route = resolveRoute(window.location.pathname)
  const isPublicPage = route.kind !== 'workbench'

  return (
    <LocaleProvider>
      <DooTaskProvider skipHost={isPublicPage}>
        {route.kind === 'public-careers' ? (
          <PublicCareersPage />
        ) : route.kind === 'public-job' ? (
          <PublicJobApplyPage slug={route.slug} />
        ) : (
          <RecruitingWorkbench />
        )}
        <AppToaster />
      </DooTaskProvider>
    </LocaleProvider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootApp />
  </StrictMode>,
)
