// Loads lib/client.js the way DSH's module loader does (window.__ModuleLoader__
// with a `require` for externals), registers it against a fake slot service,
// then renders the registered components with real React in jsdom.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>')
globalThis.window = dom.window
globalThis.document = dom.window.document
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const require = createRequire(import.meta.url)
const React = require('react')
const { createRoot } = require('react-dom/client')
const { act } = React

const source = readFileSync(fileURLToPath(new URL('../lib/client.js', import.meta.url)), 'utf8')

/** Evaluate the bundle and return its module exports. */
function loadClient(fetchImpl) {
  let loaded
  window.__ModuleLoader__ = { load: (m) => { loaded = m } }
  globalThis.fetch = fetchImpl
  new Function(source)()
  assert.equal(loaded.id, 'dsh-git-status-plugin')
  return loaded.factory((id) => {
    assert.equal(id, 'react', 'only react is required from the host page')
    return React
  })
}

function applyWithFakeSlots(mod) {
  const registered = {}
  const disposers = []
  const ctx = {
    effect: (fn) => { const d = fn(); if (typeof d === 'function') disposers.push(d) },
    slots: {
      inject: (key, cb) => cb(),
      register: (opts, Component) => { registered[opts.name] = { opts, Component }; return () => {} },
    },
  }
  mod.apply(ctx)
  return { registered, dispose: () => disposers.forEach((d) => d()) }
}

const props = {
  sessionId: 's1',
  useProjection: (key) => (key === 'workingDirectory' ? '/home/me/repo' : undefined),
  useSessions: (sel) => sel({ byId: { s1: { cwd: '/elsewhere' } } }),
  useWorkspaces: (sel) => sel({ items: [] }),
  useSession: (sel) => sel({ running: false }),
}

async function render(Component, p = props) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => { root.render(React.createElement(Component, p)) })
  // Let the fetch promise chain settle and re-render.
  await act(async () => { await new Promise((r) => setTimeout(r, 10)) })
  return { container, unmount: () => act(() => root.unmount()) }
}

const okFetch = (status, urls = []) => (url) => {
  urls.push(url)
  return Promise.resolve({ ok: true, json: async () => status })
}

test('registers into the composer dock and the hero options row', () => {
  const mod = loadClient(okFetch({ repo: false }))
  assert.deepEqual([...mod.inject], ['slots'])
  const { registered, dispose } = applyWithFakeSlots(mod)
  assert.deepEqual(Object.keys(registered).sort(), ['conversation.composer.dock', 'conversation.hero.options'])
  for (const { opts } of Object.values(registered)) assert.equal(opts.id, 'git-status')
  dispose()
})

test('dirty repo: yellow dot + branch name, placed last in the dock row', async () => {
  const urls = []
  const mod = loadClient(okFetch({ repo: true, branch: 'feature/add-feature-foo', detached: false, dirty: true }, urls))
  const { registered, dispose } = applyWithFakeSlots(mod)
  const { container, unmount } = await render(registered['conversation.composer.dock'].Component)

  assert.deepEqual(urls, ['api/dsh-git-status/status?path=%2Fhome%2Fme%2Frepo'], 'working-directory projection wins over created-in cwd')
  const badge = container.querySelector('[data-git-status]')
  assert.equal(badge.dataset.gitStatus, 'dirty')
  assert.equal(badge.textContent, 'feature/add-feature-foo')
  assert.equal(badge.style.order, '999')
  assert.equal(badge.firstChild.style.background, 'rgb(234, 179, 8)')
  await unmount()
  dispose()
})

test('clean repo on the New Session row: green dot', async () => {
  const mod = loadClient(okFetch({ repo: true, branch: 'main', detached: false, dirty: false }))
  const { registered, dispose } = applyWithFakeSlots(mod)
  const { container, unmount } = await render(registered['conversation.hero.options'].Component)
  const badge = container.querySelector('[data-git-status]')
  assert.equal(badge.dataset.gitStatus, 'clean')
  assert.equal(badge.textContent, 'main')
  assert.equal(badge.firstChild.style.background, 'rgb(34, 197, 94)')
  await unmount()
  dispose()
})

test('falls back to the session cwd, and renders nothing outside a repo', async () => {
  const urls = []
  const mod = loadClient(okFetch({ repo: false }, urls))
  const { registered, dispose } = applyWithFakeSlots(mod)
  const { container, unmount } = await render(registered['conversation.hero.options'].Component, {
    ...props,
    useProjection: () => undefined,
  })
  assert.deepEqual(urls, ['api/dsh-git-status/status?path=%2Felsewhere'])
  assert.equal(container.innerHTML, '')
  await unmount()
  dispose()
})

test('no known directory: no request, nothing rendered', async () => {
  const urls = []
  const mod = loadClient(okFetch({ repo: true, branch: 'x', dirty: false }, urls))
  const { registered, dispose } = applyWithFakeSlots(mod)
  const { container, unmount } = await render(registered['conversation.composer.dock'].Component, {
    sessionId: 's1',
    useProjection: () => undefined,
    useSessions: (sel) => sel({ byId: {} }),
    useWorkspaces: (sel) => sel({ items: [] }),
  })
  assert.deepEqual(urls, [])
  assert.equal(container.innerHTML, '')
  await unmount()
  dispose()
})
