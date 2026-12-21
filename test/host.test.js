import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseStatus, readGitStatus, apply, STATUS_ROUTE } from '../lib/index.js'

const git = (cwd, ...args) => execFileSync('git', args, {
  cwd,
  env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
}).toString()

test('parseStatus: clean branch', () => {
  assert.deepEqual(parseStatus('# branch.oid abcdef1234567\0# branch.head feature/foo\0'), { branch: 'feature/foo', detached: false, dirty: false })
})

test('parseStatus: dirty and detached', () => {
  const out = '# branch.oid abcdef1234567\0# branch.head (detached)\0? new.txt\0'
  assert.deepEqual(parseStatus(out), { branch: 'abcdef1', detached: true, dirty: true })
})

test('readGitStatus against a real repository', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-git-status-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  assert.deepEqual(await readGitStatus(dir), { repo: false })

  git(dir, 'init', '-q', '-b', 'feature/add-feature-foo')
  // No commits yet, nothing in the tree.
  assert.deepEqual(await readGitStatus(dir), { repo: true, branch: 'feature/add-feature-foo', detached: false, dirty: false })

  writeFileSync(join(dir, 'a.txt'), 'a\n')
  assert.equal((await readGitStatus(dir)).dirty, true, 'untracked file counts as dirty')

  git(dir, 'add', 'a.txt')
  assert.equal((await readGitStatus(dir)).dirty, true, 'staged file counts as dirty')

  git(dir, 'commit', '-q', '-m', 'init')
  assert.equal((await readGitStatus(dir)).dirty, false)

  writeFileSync(join(dir, '.gitignore'), 'ignored.log\n')
  git(dir, 'add', '.gitignore')
  git(dir, 'commit', '-q', '-m', 'ignore')
  writeFileSync(join(dir, 'ignored.log'), 'x')
  assert.equal((await readGitStatus(dir)).dirty, false, 'ignored files never count')

  writeFileSync(join(dir, 'a.txt'), 'changed\n')
  assert.equal((await readGitStatus(dir)).dirty, true, 'modified tracked file is dirty')

  git(dir, 'checkout', '-q', '--', 'a.txt')
  const sha = git(dir, 'rev-parse', 'HEAD').trim()
  git(dir, 'checkout', '-q', '--detach')
  assert.deepEqual(await readGitStatus(dir), { repo: true, branch: sha.slice(0, 7), detached: true, dirty: false })
})

test('route: registers, validates input and answers JSON', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-git-status-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-q', '-b', 'main')

  let route
  const disposers = []
  const ctx = {
    webServer: { register: (r) => { route = r; return () => { route = undefined } } },
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
  }
  apply(ctx)
  assert.equal(route.path, STATUS_ROUTE)
  assert.equal(route.kind, 'exact')
  assert.equal(route.auth, undefined, 'keeps default (required) authentication')

  const call = (url) => new Promise((resolve) => {
    const res = {
      headersSent: false,
      writeHead(status, headers) { this.status = status; this.headers = headers; this.headersSent = true },
      end(body) { resolve({ status: this.status, body: JSON.parse(body) }) },
    }
    route.handler({ method: 'GET', url }, res)
  })

  assert.equal((await call(STATUS_ROUTE)).status, 400)
  assert.equal((await call(STATUS_ROUTE + '?path=relative/dir')).status, 400)
  assert.deepEqual((await call(STATUS_ROUTE + '?path=' + encodeURIComponent(join(dir, 'missing')))).body, { repo: false })
  const ok = await call(STATUS_ROUTE + '?path=' + encodeURIComponent(dir))
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.body, { repo: true, branch: 'main', detached: false, dirty: false })

  for (const d of disposers) d()
  assert.equal(route, undefined, 'route removed on unload')
})
