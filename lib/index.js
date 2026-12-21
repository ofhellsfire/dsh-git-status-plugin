/**
 * dsh-git-status-plugin, host half.
 *
 * Registers one authenticated web route,
 *   GET /api/dsh-git-status/status?path=<absolute directory>
 * which answers the git branch of that directory and whether its working tree
 * has uncommitted changes (staged, unstaged or untracked; ignored files never
 * count). The browser half (lib/client.js) polls it for the Session's working
 * directory.
 */
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export const name = 'dsh-git-status'
export const inject = ['webServer']

export const STATUS_ROUTE = '/api/dsh-git-status/status'

const GIT_TIMEOUT_MS = 3000
const GIT_MAX_BUFFER = 4 * 1024 * 1024
/** Answers younger than this are reused, so several open tabs share one git run. */
const CACHE_TTL_MS = 1000

/**
 * Parse `git status --porcelain=v2 --branch -z` output.
 * @param {string} stdout
 * @returns {{ branch: string, detached: boolean, dirty: boolean }}
 */
export function parseStatus(stdout) {
  let head
  let oid
  let dirty = false
  for (const record of stdout.split('\0')) {
    if (record === '') continue
    if (record.startsWith('# branch.head ')) head = record.slice('# branch.head '.length)
    else if (record.startsWith('# branch.oid ')) oid = record.slice('# branch.oid '.length)
    else if (!record.startsWith('#')) dirty = true
  }
  const detached = head === undefined || head === '(detached)'
  let branch = head ?? ''
  if (detached) branch = oid && oid !== '(initial)' ? oid.slice(0, 7) : 'HEAD'
  return { branch, detached, dirty }
}

/**
 * Run git in `dir` and describe its branch and working-tree state.
 * @param {string} dir - absolute directory.
 * @returns {Promise<{ repo: false } | { repo: true, branch: string, detached: boolean, dirty: boolean }>}
 */
export function readGitStatus(dir) {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['--no-optional-locks', '-C', dir, 'status', '--porcelain=v2', '--branch', '--untracked-files=normal', '-z'],
      {
        timeout: GIT_TIMEOUT_MS,
        maxBuffer: GIT_MAX_BUFFER,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      },
      (error, stdout) => {
        if (error) {
          // Huge change lists overflow the buffer; the branch headers come
          // first, and an overflowing list is certainly not clean.
          if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && typeof stdout === 'string') {
            resolve({ repo: true, ...parseStatus(stdout), dirty: true })
            return
          }
          // Not a repository, git missing, timeout, unsafe directory...
          resolve({ repo: false })
          return
        }
        resolve({ repo: true, ...parseStatus(stdout) })
      },
    )
  })
}

/** @type {Map<string, { at: number, promise: Promise<any> }>} */
const cache = new Map()

function cachedStatus(dir) {
  const now = Date.now()
  const hit = cache.get(dir)
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.promise
  const promise = readGitStatus(dir)
  cache.set(dir, { at: now, promise })
  if (cache.size > 64) cache.delete(cache.keys().next().value)
  return promise
}

function writeJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
  })
  res.end(JSON.stringify(body))
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeJson(res, 405, { error: 'method not allowed' })
    return
  }
  const dir = new URL(req.url ?? '/', 'http://localhost').searchParams.get('path') ?? ''
  if (dir === '' || !isAbsolute(dir) || dir.includes('\0')) {
    writeJson(res, 400, { error: 'path must be an absolute directory' })
    return
  }
  try {
    if (!(await stat(dir)).isDirectory()) throw new Error('not a directory')
  } catch {
    writeJson(res, 200, { repo: false })
    return
  }
  writeJson(res, 200, await cachedStatus(dir))
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  // The route keeps the web server's default authentication: only a Peer the
  // DSH web UI already admitted can call it.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: STATUS_ROUTE,
    handler: (req, res) => handle(req, res).catch((error) => {
      if (!res.headersSent) writeJson(res, 500, { error: String(error?.message ?? error) })
    }),
  }), 'dsh-git-status: route')
  ctx.effect(() => () => cache.clear(), 'dsh-git-status: cache')
}
