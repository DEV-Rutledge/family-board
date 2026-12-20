// Labs guard tests. Ship with every Labs product (factory/labs-kit). Keep them.
// They fail if the repo would be skipped by the catalog or leak something on release.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs'
import { join, extname } from 'node:path'

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const read = (p) => readFileSync(join(root, p), 'utf8')
const m = JSON.parse(read('rutledge.json'))

test('rutledge.json passes the catalog rules (manifest v1)', () => {
  assert.ok(typeof m.name === 'string' && m.name.length >= 1 && m.name.length <= 60, 'name 1-60')
  assert.ok(['app', 'workflow', 'widget', 'template', 'plugin'].includes(m.type), 'type')
  assert.ok(typeof m.pitch === 'string' && m.pitch.length >= 1 && m.pitch.length <= 160, 'pitch 1-160')
  assert.ok(!/[<>]/.test(m.name + m.pitch), 'plain text only')
  assert.ok(m.download === null || /^[A-Za-z0-9._-]{1,100}$/.test(m.download), 'download name or null')
  assert.ok(Array.isArray(m.tags) && m.tags.length <= 5 && m.tags.every((t) => /^[a-z0-9-]{1,24}$/.test(t)), 'tags')
})

test('screenshot exists, is an image and is under 1 MB', () => {
  if (!m.screenshot) return
  assert.ok(['.png', '.jpg', '.jpeg', '.webp'].includes(extname(m.screenshot).toLowerCase()), 'png, jpg or webp')
  assert.ok(!m.screenshot.includes('..') && !/^[a-z]+:/i.test(m.screenshot), 'relative path inside the repo')
  const p = join(root, m.screenshot)
  assert.ok(existsSync(p), `missing ${m.screenshot}: add a real screenshot before release`)
  assert.ok(statSync(p).size < 1024 * 1024, 'under 1 MB')
})

test('release workflow ships the same file name as rutledge.json', () => {
  const wf = read('.github/workflows/release.yml')
  const asset = (wf.match(/ASSET:\s*'([^']*)'/) || [])[1]
  assert.equal(asset, m.download ?? 'none')
})

test('no unfilled template slots or private files', () => {
  const skip = new Set(['.git', 'node_modules', 'dist', '.next', 'out', 'coverage'])
  const bad = []
  const walk = (dir) => {
    for (const n of readdirSync(dir)) {
      const full = join(dir, n)
      if (statSync(full).isDirectory()) { if (!skip.has(n)) walk(full); continue }
      if (/^\.env(\.(?!example$).*)?$|\.pem$|\.key$/.test(n)) bad.push(`secret-looking file ${n}`)
      if (!/\.(md|json|ya?ml|txt|js|mjs|cjs|ts|tsx|html|css)$/.test(n) || n === 'labs.test.mjs') continue
      if (/\{\{[A-Z_]+\}\}|TODO\(labs\)/.test(readFileSync(full, 'utf8'))) bad.push(`unfilled slot in ${full.slice(root.length)}`)
    }
  }
  walk(root)
  assert.deepEqual(bad, [])
})

test('required public files are present', () => {
  for (const f of ['LICENSE', 'README.md', 'SECURITY.md', 'PRIVACY.md']) assert.ok(existsSync(join(root, f)), f)
  assert.match(read('LICENSE'), /MIT License/)
})
