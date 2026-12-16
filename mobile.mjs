// Optional, user-started LAN preview. Only the built app is served.
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
const html = await readFile(new URL('./dist/index.html', import.meta.url))
const port = Number(process.env.PORT || 4173)
const server = createServer((request, response) => {
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }
  if (!['/', '/index.html'].includes(request.url.split('?')[0])) {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': html.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  })
  response.end(request.method === 'HEAD' ? undefined : html)
})
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? '端口正在使用，请关闭先前启动的预览或设置 PORT。' : err.message)
  process.exitCode = 1
})
server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log('光印 LightMark 已启动。仅在可信网络中使用，按 Ctrl+C 关闭。')
  for (const adapter of Object.values(networkInterfaces()).flat()) {
    if (adapter && !adapter.internal && adapter.family === 'IPv4')
      console.log('http://' + adapter.address + ':' + port + '/')
  }
})
