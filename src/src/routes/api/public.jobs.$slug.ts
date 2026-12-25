import { createFileRoute } from '@tanstack/react-router'
import { handlePublicGetJob } from '#/lib/handlers/recruiting'

export const Route = createFileRoute('/api/public/jobs/$slug')({
  server: {
    handlers: {
      GET: ({ params }: { params: { slug: string } }) =>
        handlePublicGetJob(params.slug),
    },
  },
})
