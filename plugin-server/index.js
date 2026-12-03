#!/usr/bin/env node

import { createServer } from 'node:http'
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const pluginsDir = join(rootDir, 'plugins')
const port = Number.parseInt(process.env.PORT || '3456', 10)

await mkdir(pluginsDir, { recursive: true })

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

function json(response, data, status = 200) {
  response.writeHead(status, { ...corsHeaders, 'Content-Type': 'application/json' })
  response.end(JSON.stringify(data))
}

function fail(response, message, status = 400) {
  json(response, { error: message }, status)
}

function objectBody(source, start) {
  let depth = 0
  let quote = ''
  let escaped = false
  for (let index = start; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char
      continue
    }
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start + 1, index)
    }
  }
  return null
}

function extractPluginName(source) {
  const pickName = (body) => body?.match(/\bname\s*:\s*['"]([^'"]+)['"]/)?.[1] ?? null
  const inlineStart = source.search(/export\s+default\s*\{/)
  if (inlineStart >= 0) {
    const brace = source.indexOf('{', inlineStart)
    const name = pickName(objectBody(source, brace))
    if (name) return name
  }

  const defaultIdentifier = source.match(/export\s+default\s+([A-Za-z_$][\w$]*)/)?.[1]
  if (!defaultIdentifier) return null
  const declaration = new RegExp(`(?:const|let|var)\\s+${defaultIdentifier}\\s*=\\s*\\{`).exec(source)
  if (!declaration) return null
  const brace = source.indexOf('{', declaration.index)
  return pickName(objectBody(source, brace))
}

async function listPlugins() {
  const files = await readdir(pluginsDir)
  const plugins = []
  for (const filename of files) {
    if (!filename.endsWith('.js')) continue
    const filepath = join(pluginsDir, filename)
    try {
      const [source, metadata] = await Promise.all([readFile(filepath, 'utf8'), stat(filepath)])
      plugins.push({
        name: extractPluginName(source) || filename.replace(/\.js$/, ''),
        filename,
        size: metadata.size,
        uploadedAt: metadata.mtime.toISOString(),
      })
    } catch {
      // Ignore files removed between readdir and stat.
    }
  }
  return plugins.sort((a, b) => a.name.localeCompare(b.name))
}

function parseMultipart(buffer, boundary) {
  const parts = buffer.toString('binary').split(`--${boundary}`)
  for (const part of parts) {
    if (!part || part === '--\r\n' || part === '--') continue
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd < 0) continue
    const headers = part.slice(0, headerEnd)
    let body = part.slice(headerEnd + 4)
    if (body.endsWith('\r\n')) body = body.slice(0, -2)
    const filename = headers.match(/filename="([^"]+)"/)?.[1]
    if (filename) return { filename, content: Buffer.from(body, 'binary') }
  }
  return null
}

function collectBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}

const server = createServer(async (request, response) => {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, corsHeaders)
    response.end()
    return
  }

  const url = new URL(request.url || '/', `http://localhost:${port}`)
  const path = url.pathname

  try {
    if (request.method === 'GET' && path === '/api/plugins') {
      json(response, { plugins: await listPlugins() })
      return
    }

    if (request.method === 'POST' && path === '/api/plugins') {
      const contentType = request.headers['content-type'] || ''
      const boundary = contentType.match(/boundary=(.+)/)?.[1]
      if (!boundary) {
        fail(response, 'Missing multipart boundary')
        return
      }
      const parsed = parseMultipart(await collectBody(request), boundary)
      if (!parsed) {
        fail(response, 'No file found in upload')
        return
      }
      if (extname(parsed.filename) !== '.js') {
        fail(response, 'Only .js files allowed')
        return
      }
      const source = parsed.content.toString('utf8')
      const name = extractPluginName(source) || basename(parsed.filename, '.js')
      const filename = `${name.replace(/[^a-zA-Z0-9_-]/g, '_')}.js`
      await writeFile(join(pluginsDir, filename), parsed.content)
      const plugins = await listPlugins()
      json(response, { ok: true, plugin: plugins.find((plugin) => plugin.name === name) }, 201)
      return
    }

    if (request.method === 'GET' && path.startsWith('/api/plugins/')) {
      const name = decodeURIComponent(path.slice('/api/plugins/'.length))
      if (!name || name.includes('/') || name.includes('..')) {
        fail(response, 'Invalid plugin name')
        return
      }
      const entry = (await listPlugins()).find((plugin) => plugin.name === name)
      if (!entry) {
        fail(response, `Plugin not found: ${name}`, 404)
        return
      }
      const source = await readFile(join(pluginsDir, entry.filename), 'utf8')
      response.writeHead(200, {
        ...corsHeaders,
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      })
      response.end(source)
      return
    }

    if (request.method === 'DELETE' && path.startsWith('/api/plugins/')) {
      const name = decodeURIComponent(path.slice('/api/plugins/'.length))
      if (!name || name.includes('/') || name.includes('..')) {
        fail(response, 'Invalid plugin name')
        return
      }
      const entry = (await listPlugins()).find((plugin) => plugin.name === name)
      if (!entry) {
        fail(response, `Plugin not found: ${name}`, 404)
        return
      }
      await unlink(join(pluginsDir, entry.filename))
      json(response, { ok: true })
      return
    }

    fail(response, 'Not found', 404)
  } catch (error) {
    console.error('[plugin-server]', error)
    fail(response, error instanceof Error ? error.message : String(error), 500)
  }
})

server.listen(port, () => {
  console.log(`KubeCube Plugin Center running on http://localhost:${port}`)
  console.log(`Plugins dir: ${pluginsDir}`)
})
