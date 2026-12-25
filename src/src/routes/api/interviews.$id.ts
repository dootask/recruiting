import { createFileRoute } from '@tanstack/react-router'
import { handleUpdateInterview } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/interviews/$id')({
  server: {
    handlers: {
      PATCH: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleUpdateInterview(request, params.id),
    },
  },
})
