import { createFileRoute } from '@tanstack/react-router'
import { handleScheduleInterview } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/candidates/$id/interviews')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleScheduleInterview(request, params.id),
    },
  },
})
