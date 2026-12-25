import { createFileRoute } from '@tanstack/react-router'
import { handlePublicApplyJob } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/public/jobs/$slug/apply')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { slug: string }
      }) => handlePublicApplyJob(request, params.slug),
    },
  },
})
