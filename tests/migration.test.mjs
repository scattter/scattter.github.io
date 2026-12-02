import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { convertMoments, migrate, normalizeTimestamp } from '../scripts/migrate-moments.mjs'
import { createDatabase } from './helpers.mjs'

const record = { id: '12345678-1234-4234-8234-123456789012', content: "中文😀\n' ; DROP TABLE moments; --", is_public: false, created_at: '2026-12-02T00:00:00.123456+08:00' }

test('导入保留正文、私密状态和微秒时间，SQL 字符正确转义且重跑不覆盖已有记录', (t) => {
  const { sqlite } = createDatabase(t)
  const input = { version: 1, moments: [record, { ...record, id: crypto.randomUUID(), is_public: true }] }
  const { sql, moments } = convertMoments(input)
  sqlite.exec(sql)
  assert.deepEqual({ ...sqlite.prepare('SELECT * FROM moments WHERE id = ?').get(record.id) }, {
    ...record, is_public: 0, created_at: '2026-12-01T16:00:00.123456Z',
  })
  assert.equal(moments.length, 2)
  sqlite.prepare('UPDATE moments SET is_public = 1 WHERE id = ?').run(record.id)
  sqlite.exec(sql)
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM moments').get().n, 2)
  assert.equal(sqlite.prepare('SELECT is_public FROM moments WHERE id = ?').get(record.id).is_public, 1)
})

test('迁移拒绝不完整备份、未知公开状态、重复 ID 和无效日期', () => {
  for (const input of [{ moments: [record] }, [{ ...record, is_public: undefined }], [record, record],
    [{ ...record, content: ' ' }], [{ ...record, created_at: '2026-02-31T00:00:00Z' }]]) {
    assert.throws(() => convertMoments(input))
  }
  assert.equal(normalizeTimestamp('2026-12-02 00:00:00+00:00'), '2026-12-02T00:00:00.000000Z')
})

test('迁移工具只生成本地 SQL，拒绝覆盖已有文件或写入发布目录', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'scatter-migration-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const input = join(dir, 'input.json')
  const output = join(dir, 'output.sql')
  await writeFile(input, JSON.stringify([record]))
  const result = await migrate(input, output)
  assert.equal(result.total, 1)
  assert.equal(result.privateCount, 1)
  assert.match(await readFile(output, 'utf8'), /^INSERT INTO moments/)
  await assert.rejects(() => migrate(input, output), /EEXIST/)
  await assert.rejects(() => migrate(input, 'docs/public/private.sql'), /不能输出到 docs/)
})
