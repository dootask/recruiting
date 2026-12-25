import { createFileRoute } from '@tanstack/react-router'
import {
  handleDeleteCandidate,
  handleGetCandidate,
  handleUpdateCandidate,
} from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/candidates/$id')({
  server: {
    handlers: {
      GET: ({ request, params }: { request: Request; params: { id: string } }) =>
        handleGetCandidate(request, params.id),
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleUpdateCandidate(request, params.id),
      DELETE: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleDeleteCandidate(request, params.id),
    },
  },
})
