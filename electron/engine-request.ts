// Requests to the engine over plain HTTP on 127.0.0.1. Node's fetch gives up on an answer that takes
// more than five minutes to begin, which an export of many stems on a slow computer can; this waits
// for as long as the engine is working. If the engine stops, the connection closes and it fails.

import http from 'node:http'
import { Readable } from 'node:stream'

export interface EngineRequest {
  method?: string
  headers?: Record<string, string>
  body?: Uint8Array
}

/** Hop-by-hop headers, which describe this connection rather than the answer. */
const DROP = new Set(['connection', 'keep-alive', 'transfer-encoding'])

/** Asks the engine on `port` for `path`; resolves once its answer begins, the body still arriving. */
export function engineRequest(port: number, path: string, { method = 'GET', headers = {}, body }: EngineRequest = {}): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      // A connection of its own: a kept one can be closed by the engine just as it's used again.
      { host: '127.0.0.1', port, path, method, agent: false, headers: { ...headers, ...(body ? { 'content-length': String(body.byteLength) } : {}) } },
      (res) => {
        const out = new Headers()
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          if (!DROP.has(res.rawHeaders[i].toLowerCase())) out.append(res.rawHeaders[i], res.rawHeaders[i + 1])
        }
        const status = res.statusCode ?? 502
        const empty = method === 'HEAD' || status === 204 || status === 304
        if (empty) res.resume()
        resolve(new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers: out }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}
