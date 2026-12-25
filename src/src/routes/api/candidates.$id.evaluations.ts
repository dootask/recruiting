import { createFileRoute } from '@tanstack/react-router'
import { handleSubmitEvaluation } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/candidates/$id/evaluations')({
  server: {
    handlers: {
      POST: ({
        request,
        params,
      }: {
        request: Request
        params: { id: string }
      }) => handleSubmitEvaluation(request, params.id),
    },
  },
})
