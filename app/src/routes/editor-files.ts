import {createFileRoute} from '@tanstack/react-router'
import {canvasFiles} from '../server/canvas'

const headers = {'cache-control': 'no-cache'}

export const Route = createFileRoute('/editor-files')({
  server: {
    handlers: {
      GET: () =>
        canvasFiles().then(
          (files) => Response.json(files, {headers}),
          (e) => new Response(e instanceof Error ? e.message : String(e), {status: 502, headers}),
        ),
    },
  },
})
