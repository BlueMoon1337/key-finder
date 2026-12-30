import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { engineRequest } from './engine-request'

let server: http.Server | null = null
afterEach(() => {
  server?.closeAllConnections()
  server?.close()
})
const serve = (fn: http.RequestListener) =>
  new Promise<number>((resolve) => {
    server = http.createServer(fn).listen(0, '127.0.0.1', () => resolve((server!.address() as AddressInfo).port))
  })

describe('engineRequest', () => {
  it('passes the request on and the answer back', async () => {
    const port = await serve((req, res) => {
      const parts: Buffer[] = []
      req.on('data', (d) => parts.push(d)).on('end', () => {
        res.writeHead(206, { 'Content-Type': 'text/plain', 'Content-Range': 'bytes 0-3/9' })
        res.end(`${req.method} ${req.url} ${req.headers['x-test']} ${Buffer.concat(parts)}`)
      })
    })
    const res = await engineRequest(port, '/api/x?y=1', { method: 'POST', headers: { 'X-Test': 'yes' }, body: new TextEncoder().encode('héllo') })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe('bytes 0-3/9')
    expect(res.headers.get('transfer-encoding')).toBeNull()
    expect(await res.text()).toBe('POST /api/x?y=1 yes héllo')
  })

  it('takes an answer with no body', async () => {
    const port = await serve((_req, res) => res.writeHead(204).end())
    const res = await engineRequest(port, '/', { method: 'DELETE' })
    expect(res.status).toBe(204)
    expect(res.body).toBeNull()
  })

  it('lets go of the engine when the reader stops', async () => {
    let closed: () => void
    const gone = new Promise<void>((resolve) => (closed = resolve))
    const port = await serve((_req, res) => {
      res.on('close', () => closed())
      res.write('x'.repeat(100))
    })
    const res = await engineRequest(port, '/')
    await res.body!.cancel()
    await gone
  })

  it('fails when the engine goes away before answering', async () => {
    const port = await serve((req) => req.socket.destroy())
    await expect(engineRequest(port, '/')).rejects.toThrow()
  })
})
