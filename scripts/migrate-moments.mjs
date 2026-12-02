import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function normalizeTimestamp(value) {
  const parts = typeof value === 'string'
    && value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:?\d{2})$/)
  if (!parts) throw new Error('发布时间格式无效')
  const datePart = `${parts[1]}T${parts[2]}`
  const localDate = new Date(`${datePart}Z`)
  const date = new Date(`${datePart}${parts[4]}`)
  if (!Number.isFinite(date.getTime()) || !Number.isFinite(localDate.getTime())
    || localDate.toISOString().slice(0, 19) !== datePart) throw new Error('发布时间无效')
  // 保留 PostgreSQL 的微秒，避免迁移后同一毫秒内的记录改变排序。
  return `${date.toISOString().slice(0, 19)}.${(parts[3] || '').padEnd(6, '0')}Z`
}

export function convertMoments(input) {
  const items = Array.isArray(input) ? input : input?.version === 1 ? input.moments : undefined
  if (!Array.isArray(items)) throw new Error('请提供碎碎念 JSON 备份或完整记录数组')
  const ids = new Set()
  const moments = items.map((item, index) => {
    const fail = () => { throw new Error(`第 ${index + 1} 条记录无效，请核对 ID、正文、时间和公开状态`) }
    if (!item || typeof item.id !== 'string' || !uuidPattern.test(item.id)
      || typeof item.content !== 'string' || !item.content.trim() || item.content.includes('\0')
      || Array.from(item.content).length > 2000 || typeof item.is_public !== 'boolean') fail()
    const id = item.id.toLowerCase()
    if (ids.has(id)) throw new Error(`第 ${index + 1} 条记录的 ID 重复`)
    ids.add(id)
    return { id, content: item.content, is_public: item.is_public, created_at: normalizeTimestamp(item.created_at) }
  })
  const quote = value => `'${value.replace(/'/g, "''")}'`
  const sql = moments.map(item =>
    `INSERT INTO moments (id, content, is_public, created_at) VALUES (${quote(item.id)}, ${quote(item.content)}, ${item.is_public ? 1 : 0}, ${quote(item.created_at)}) ON CONFLICT(id) DO NOTHING;`,
  ).join('\n')
  return { moments, sql: `${sql}\n` }
}

export async function migrate(inputPath, outputPath = resolve(root, '.data/moments.sql')) {
  if (!inputPath) throw new Error('用法：node scripts/migrate-moments.mjs <备份.json> [输出.sql]')
  const output = resolve(outputPath)
  const docsPath = relative(resolve(root, 'docs'), output)
  if (!docsPath.startsWith(`..${sep}`) && docsPath !== '..') throw new Error('迁移文件含私密内容，不能输出到 docs 发布目录')
  const { moments, sql } = convertMoments(JSON.parse(await readFile(resolve(inputPath), 'utf8')))
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, sql, { flag: 'wx', mode: 0o600 })
  return { output, total: moments.length, privateCount: moments.filter(item => !item.is_public).length }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const result = await migrate(process.argv[2], process.argv[3])
    console.log(`已生成 ${result.output}，共 ${result.total} 条，其中私密 ${result.privateCount} 条。尚未写入远程数据库。`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : '迁移文件生成失败')
    process.exitCode = 1
  }
}
