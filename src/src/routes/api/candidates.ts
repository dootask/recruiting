import { createFileRoute } from '@tanstack/react-router'
import {
  handleCreateCandidate,
  handleListCandidates,
} from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/candidates')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) => handleListCandidates(request),
      POST: ({ request }: { request: Request }) =>
        handleCreateCandidate(request),
    },
  },
})
