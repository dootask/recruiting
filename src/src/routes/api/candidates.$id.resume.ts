import { createFileRoute } from '@tanstack/react-router'
import { handleUploadCandidateResume } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/candidates/$id/resume')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleUploadCandidateResume(request, params.id),
    },
  },
})
