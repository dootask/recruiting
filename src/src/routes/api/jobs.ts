import { createFileRoute } from '@tanstack/react-router'
import { handleCreateJob, handleListJobs } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/jobs')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListJobs(request),
      POST: ({ request }: { request: Request }) => handleCreateJob(request),
    },
  },
})
