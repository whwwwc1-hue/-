import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/**
 * 前后端接口契约回归测试。
 *
 * 仓颉后端用字符串拼 JSON，前端靠字段名手工对齐，两边一旦改名就容易出现
 * 「页面读的字段后端从来不返回」这种静默失效。这里直接读后端控制器源码里
 * 拼出的 JSON key，和前端页面里实际读取的字段做双向比对，改坏一个就红灯。
 */
const frontendDir = process.cwd() // 运行 pnpm test 时位于 frontend-web
const repoRoot = resolve(frontendDir, '..')
const backendSrcDir = join(repoRoot, 'backend-cangjie', 'src')
const viewsDir = join(frontendDir, 'src', 'views')
const apiFile = join(frontendDir, 'src', 'api', 'hrms.ts')

function walk(dir: string, ext: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, ext, acc)
    else if (full.endsWith(ext)) acc.push(full)
  }
  return acc
}

// 后端写成 "\"field\":${...}"，源码里是 \"field\":
const backendText = walk(backendSrcDir, '.cj')
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n')
const emittedFields = new Set(
  Array.from(backendText.matchAll(/\\"([A-Za-z][A-Za-z0-9]*)\\"/g), (m) => m[1])
)

// 页面里的 prop="x" 与 row.x
const IGNORED_FIELDS = new Set(['password'])
const usedFields = new Map<string, Set<string>>()
for (const file of walk(viewsDir, '.vue')) {
  const text = readFileSync(file, 'utf8')
  const fields = new Set<string>()
  for (const m of text.matchAll(/prop="([A-Za-z][A-Za-z0-9]*)"/g)) fields.add(m[1])
  for (const m of text.matchAll(/\brow\.([A-Za-z][A-Za-z0-9]*)/g)) fields.add(m[1])
  for (const field of fields) {
    if (IGNORED_FIELDS.has(field)) continue
    if (!usedFields.has(field)) usedFields.set(field, new Set())
    usedFields.get(field)?.add(relative(repoRoot, file))
  }
}

describe('前后端接口契约', () => {
  it('页面里读取的字段，后端一定有返回', () => {
    const missing: string[] = []
    for (const [field, files] of usedFields) {
      if (!emittedFields.has(field)) missing.push(`${field} -> ${[...files].join(', ')}`)
    }
    expect(missing, `以下字段在页面中被使用，但后端从未返回：\n${missing.join('\n')}`).toEqual([])
  })

  it('UserProfile 的字段与 /auth/me 实际返回一致', () => {
    const apiText = readFileSync(apiFile, 'utf8')
    const block = apiText.match(/export interface UserProfile \{([\s\S]*?)\n\}/)?.[1] ?? ''
    const fields = Array.from(block.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*)\??:/gm), (m) => m[1])
    expect(fields.length).toBeGreaterThan(10)
    expect(fields.filter((field) => !emittedFields.has(field))).toEqual([])
  })

  it('后端返回布尔值的字段，前端类型声明也必须是 boolean', () => {
    const apiText = readFileSync(apiFile, 'utf8')
    const boolFields = Array.from(
      backendText.matchAll(/\\"([A-Za-z][A-Za-z0-9]*)\\":\$\{[^}]*==\s*"1"/g),
      (m) => m[1]
    )
    // 目前至少 isActive 是这种写法，数量断言防止正则失效后测试变成空转
    expect(boolFields.length).toBeGreaterThan(0)
    const wrong = boolFields.filter((field) => !new RegExp(`${field}\\??:\\s*boolean`).test(apiText))
    expect(wrong).toEqual([])
  })
})
