// tests/readme-gen.test.mjs —— README 默认值表生成器
//
// 覆盖：
//   · 从源码抽出的数字与 README 里生成块一致（当前仓库状态必须自洽）
//   · 三张表都含关键变量（含 0.9.1 新增的 MARVIS_PACING_IDLE_MS —— 它正是漏过一次的那个）
//   · 标记块缺失时 replaceBlock 抛错（不能静默不生效）
//   · 源码被改动后 checkReadme 能报出差异（漂移必须抓得住）
//
// 全部离线，只读仓库自身文件，不碰宿主机配置。

import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const gen = await import(pathToFileURL(join(ROOT, "scripts", "readme-gen.mjs")).href)

const README = readFileSync(join(ROOT, "README.md"), "utf8")
const block = (id) => {
  const b = README.indexOf(`<!-- BEGIN GENERATED:${id}`)
  const e = README.indexOf(`<!-- END GENERATED:${id} -->`)
  assert.ok(b >= 0 && e > b, `README 必须有 ${id} 标记块`)
  return README.slice(b, e)
}

test("当前 README 与源码一致（不漂移）", () => {
  assert.equal(gen.checkReadme(), null, "README 默认值表已过期：node scripts/readme-gen.mjs --write")
})

test("节奏闸表包含三个旋钮 + 0.9.1 新增的 idle 免抖动", () => {
  const t = block("pacing-table")
  for (const k of ["MARVIS_MIN_REQUEST_INTERVAL_MS", "MARVIS_REQUEST_JITTER_MS", "MARVIS_PACING_IDLE_MS", "MARVIS_PACING_SCOPE"]) {
    assert.ok(t.includes(k), `节奏闸表缺 ${k}`)
  }
})

test("熔断器表包含硬拉黑阈值（判据文案与参数表必须在同一页）", () => {
  const t = block("breaker-table")
  for (const k of ["MARVIS_RISK_THRESHOLD", "MARVIS_RISK_COOLDOWN_MS", "MARVIS_HARD_BLOCK_MS", "MARVIS_RISK_CONSENSUS"]) {
    assert.ok(t.includes(k), `熔断器表缺 ${k}`)
  }
})

test("环境变量表包含 0.9.2 新增的 MARVIS_TIMING_LOG", () => {
  const t = block("env-table")
  assert.ok(t.includes("MARVIS_TIMING_LOG"), "环境变量表缺 MARVIS_TIMING_LOG")
  assert.ok(t.includes("MARVIS_WS_CONFIG"), "环境变量表缺 MARVIS_WS_CONFIG（openclaw.mjs 真正读的那个）")
})

test("标记块缺失时 replaceBlock 抛错（不静默失效）", () => {
  assert.throws(() => gen.replaceBlock("没有标记的文本", "env-table", "x"), /缺少标记块/)
})

test("标记块顺序颠倒时也抛错", () => {
  const bad = "<!-- END GENERATED:env-table -->\n<!-- BEGIN GENERATED:env-table 由 scripts/readme-gen.mjs 生成，勿手改 -->"
  assert.throws(() => gen.replaceBlock(bad, "env-table", "x"), /END 在 BEGIN 之前/)
})

test("源码默认值被改动 → checkReadme 报差异（漂移抓得住）", (t) => {
  // 复制一份最小插件树到临时目录，改 pacing 默认值后校验
  const dir = mkdtempSync(join(tmpdir(), "readme-gen-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const p of ["src", "scripts"]) cpSync(join(ROOT, p), join(dir, p), { recursive: true })
  cpSync(join(ROOT, "README.md"), join(dir, "README.md"))
  cpSync(join(ROOT, "package.json"), join(dir, "package.json"))

  const pm = join(dir, "src", "pacing.mjs")
  const src = readFileSync(pm, "utf8").replace('MARVIS_REQUEST_JITTER_MS", 400', 'MARVIS_REQUEST_JITTER_MS", 12345')
  assert.notEqual(src, readFileSync(pm, "utf8"), "前提：源码里确实有那个字面量")
  writeFileSync(pm, src)

  const probe = `
    const { checkReadme } = await import(${JSON.stringify(pathToFileURL(join(dir, "scripts", "readme-gen.mjs")).href)})
    console.log(JSON.stringify({ diff: checkReadme() }))
  `
  // 用子进程跑：同一进程里模块已被缓存，改文件不会让 derive() 重新读源码
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" })
  const { diff } = JSON.parse(raw.trim().split("\n").pop())
  assert.ok(diff && diff.includes("不一致"), `应报差异，实际：${diff}`)
})
