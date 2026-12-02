import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { buildSync } from 'esbuild'

const require = createRequire(import.meta.url)

export function load(file, globals = {}, define = {}) {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
    bundle: true, write: false, platform: 'browser', format: 'cjs',
    external: ['vue'], define,
  })
  const module = { exports: {} }
  runInNewContext(outputFiles[0].text, {
    module, exports: module.exports, require, URL, URLSearchParams, Request, Headers, Response,
    TextEncoder, TextDecoder, AbortSignal, crypto, btoa, atob, setTimeout, clearTimeout,
    console: { error() {} }, ...globals,
  })
  return module.exports
}

export function createDatabase(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('../d1/schema.sql', import.meta.url), 'utf8'))
  t.after(() => sqlite.close())
  function prepare(sql, values = []) {
    return {
      bind: (...args) => prepare(sql, args),
      first: async () => sqlite.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
      run: async () => sqlite.prepare(sql).run(...values),
    }
  }
  const DB = {
    prepare,
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const result = []
        for (const statement of statements) result.push(await statement.run())
        sqlite.exec('COMMIT')
        return result
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  return { DB, sqlite }
}

export function environment(DB) {
  return {
    DB, SITE_URL: 'https://blog.example', VITE_MOMENTS_ENABLED: 'true', VITE_ANALYTICS_ENABLED: 'true',
    GITHUB_CLIENT_ID: 'test-client', GITHUB_CLIENT_SECRET: 'test-secret', GITHUB_OWNER_ID: '123',
  }
}
