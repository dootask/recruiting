import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteJob,
  handleGetJob,
  handleUpdateJob,
} from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/jobs/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetJob(request, params.id),
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleUpdateJob(request, params.id),
      DELETE: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleDeleteJob(request, params.id),
    },
  },
})
