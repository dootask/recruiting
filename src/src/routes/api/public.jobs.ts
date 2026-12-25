import { createFileRoute } from '@tanstack/react-router'
import { handlePublicListJobs } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/public/jobs')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handlePublicListJobs(request),
    },
  },
})
