// readme-gen.mjs —— README 里的「默认值表」从源码生成，杜绝手工漂移
//
// 为什么要有它：
//   README 有三张默认值表（节奏闸 / 熔断器 / 环境变量速查）。这些数字写死在源码里，
//   改代码时极易漏改文档 —— 本插件 0.9.0 → 0.9.3 期间就漏过 `MARVIS_PACING_IDLE_MS`
//   （0.9.1 新增的变量，README 里压根没有）。
//   现在：数字由本脚本从 `src/` 正则抽取，README 只保留一段标记块；
//   `node scripts/readme-gen.mjs --check` 会比对，不一致即 fail（CI 里跑）。
//
// 用法：
//   node scripts/readme-gen.mjs --write   # 重写 README 里的生成块
//   node scripts/readme-gen.mjs --check   # 只校验（CI / check.mjs 用），过期退出码 1
//
// 约定：源码里正则没命中就**直接抛错**，不做静默兜底 ——
//   兜底会让「代码改了、文档没跟上」变成「文档安安静静停在旧值」，那正是本脚本要消灭的情况。

import { readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, "..")
const README = join(ROOT, "README.md")

const MARK = (id) =>
  ({ begin: `<!-- BEGIN GENERATED:${id} 由 scripts/readme-gen.mjs 生成，勿手改 -->`, end: `<!-- END GENERATED:${id} -->` })

// ── 从源码抽值 ───────────────────────────────────────────────────────

const src = (p) => readFileSync(join(ROOT, p), "utf8")

function grab(file, rx, label) {
  const m = src(file).match(rx)
  if (!m) throw new Error(`readme-gen: 在 ${file} 里找不到 ${label}（源码改写法了？正则要跟着改）`)
  return m[1] ?? m[0]
}

const toNum = (s) => Number(String(s).replace(/_/g, "").trim())
/** "10 * 60 * 1_000" → 600000 */
const evalProduct = (s) => String(s).split("*").map(toNum).reduce((a, b) => a * b, 1)
const fmt = (n) => Number(n).toLocaleString("en-US").replace(/,/g, "")

function derive() {
  const pacingMin = toNum(grab("src/pacing.mjs", /MARVIS_MIN_REQUEST_INTERVAL_MS"\s*,\s*(\d+)/, "节奏闸默认间隔"))
  const pacingJitter = toNum(grab("src/pacing.mjs", /MARVIS_REQUEST_JITTER_MS"\s*,\s*(\d+)/, "节奏闸默认抖动"))
  return {
    pacingMin,
    pacingJitter,
    // idleMs 的默认值是 minMs*2（pacing.mjs 里是表达式，不是字面量，所以在这里算）
    pacingIdle: pacingMin * 2,
    riskThreshold: toNum(grab("src/breaker.mjs", /DEFAULT_THRESHOLD\s*=\s*(\d+)/, "熔断阈值")),
    riskCooldown: toNum(grab("src/breaker.mjs", /DEFAULT_COOLDOWN_MS\s*=\s*([\d_]+)/, "冷却基数")),
    riskWindow: evalProduct(grab("src/breaker.mjs", /DEFAULT_CONSENSUS_WINDOW_MS\s*=\s*([\d_ *]+)/, "共因窗口")),
    riskConsensus: toNum(grab("src/breaker.mjs", /DEFAULT_CONSENSUS\s*=\s*(\d+)/, "共因账号数")),
    hardBlock: toNum(grab("src/hooks/loader.mjs", /Number\.isFinite\(n\) && n > 0 \? n : (\d+)/, "硬拉黑阈值")),
    maxFloor: toNum(grab("src/hooks/loader.mjs", /json\.max_tokens = ([\d_]+)/, "预算下限")),
    gwUrl: grab("src/marvis/localgateway.mjs", /DEFAULT_GATEWAY_URL\s*=\s*"([^"]+)"/, "默认网关地址"),
    gwTimeout: toNum(grab("src/marvis/localgateway.mjs", /timeoutMs\s*\?\?\s*"(\d+)"/, "网关超时")),
    wsUrl: grab("src/marvis/openclaw.mjs", /(ws:\/\/127\.0\.0\.1:\d+\/)/, "WS relay 地址"),
    refreshLeadMin: evalProduct(grab("src/context.mjs", /REFRESH_LEAD_MS\s*=\s*([\d_ *]+)/, "续期提前量")) / 60_000,
  }
}

// ── 三个生成块 ───────────────────────────────────────────────────────
//
// 「说明」列是文档语言（手写在这里）；「默认」列一律来自 derive()。

const table = (rows) =>
  ["| 变量 | 默认 | 作用 |", "|---|---|---|", ...rows.map(([k, v, note]) => `| \`${k}\` | ${v} | ${note} |`)].join("\n")

function renderPacing(d) {
  return table([
    ["MARVIS_MIN_REQUEST_INTERVAL_MS", `\`${d.pacingMin}\``, "同账号相邻两次出网的最小间隔；`0` = 关闭间隔闸"],
    ["MARVIS_REQUEST_JITTER_MS", `\`${d.pacingJitter}\``, "**突发时段**每次放行叠加的随机抖动上限"],
    ["MARVIS_PACING_IDLE_MS", `\`${d.pacingIdle}\``, `默认 \`2×minMs\`；账号空闲超过它 → 抖动记 0（孤立请求不白付延迟）`],
    ["MARVIS_PACING_SCOPE", "`account`", "`global` = 所有账号共用一条时间轴"],
  ])
}

function renderBreaker(d) {
  return table([
    ["MARVIS_RISK_THRESHOLD", `\`${d.riskThreshold}\``, "连续多少次风控后本地拒绝出网"],
    ["MARVIS_RISK_COOLDOWN_MS", `\`${d.riskCooldown}\``, "**指数退避的基数**（`base×2^n`，上限 8h，±10% jitter）"],
    ["MARVIS_HARD_BLOCK_MS", `\`${d.hardBlock}\``, "`403+4100404` 且耗时低于它 ⇒ 判「设备硬拉黑」（换号无用）"],
    ["MARVIS_RISK_SCOPE", "`account`", "`global` = 一个号被拦全体停"],
    ["MARVIS_RISK_WINDOW_MS", `\`${d.riskWindow}\``, "共因闸观察窗口"],
    ["MARVIS_RISK_CONSENSUS", `\`${d.riskConsensus}\``, "窗口内几个不同账号各自开闸即判「通道级」；`0` = 纯隔离"],
    ["MARVIS_RISK_GATE_WS", "开", "`0` = WS 通道跳过熔断闸（不推荐）"],
  ])
}

function renderEnv(d) {
  return [
    "| 变量 | 默认 | 说明 |",
    "|---|---|---|",
    "| `MARVIS_TRANSPORT` | 未设（auto 探测 8088） | 传输通道，取值与别名见第 3 节 |",
    `| \`MARVIS_GATEWAY_URL\` | \`${d.gwUrl}\` | 本地 HTTP 网关地址 |`,
    "| `MARVIS_GATEWAY_KEY` | 空 | 网关鉴权 key（可选） |",
    `| \`MARVIS_GATEWAY_TIMEOUT_MS\` | \`${d.gwTimeout}\` | 网关请求超时 |`,
    "| `MARVIS_GATEWAY_CONFIG` | 空 | 显式指定 `gateway.json` 路径 |",
    `| \`MARVIS_GW_URL\` | \`${d.wsUrl}\` | **PC AG-UI WS relay** 地址，与 8088 无关 |`,
    "| `MARVIS_WS_MODE` | 兼容保留 | 旧变量：`off` = HTTP 直连；否则 relay |",
    `| \`MARVIS_WS_CONFIG\` | 空 | 显式指定 \`openclaw.json\` 路径 |`,
    "| `MARVIS_NATIVE_DIR` | `~/.magpie-marvis-native` | 稳定资产目录 |",
    "| `MARVIS_DIRECT_FETCH` | 开 | `0` = 关闭直连代理剥离 |",
    "| `MARVIS_USKEY_URL` / `MARVIS_QIMEI36` | 空 | 出票链（off 通道） |",
    "| `MARVIS_ALLOW_RANDOM_USKEY` | 关 | `1` = 找回随机 uskey 兜底（仅排查） |",
    "| `MARVIS_APP_VERSION` | 自动探测 | 覆盖上报给上游的客户端版本号 |",
    `| \`MARVIS_MAX_TOKENS_FLOOR\` | \`${d.maxFloor}\` | 思考档位过高时的预算下限；\`0\` 关闭 |`,
    "| `MARVIS_DYNAMIC_MODELS` | 关 | `1` = 从网关 `/v1/models` 拉真实清单（缓存 1 小时） |",
    "| `MARVIS_USAGE_WS` | 开 | `0` = 关闭网关额度查询 |",
    "| `MARVIS_RISK_AUTO_WS` | 开 | PC 端 4100404 时若 10123 可达自动 WS 重试一次 |",
    "| `MARVIS_TIMING_LOG` | 开 | `0` = 关闭 `<NATIVE_DIR>/timing.jsonl` 分段耗时日志 |",
  ].join("\n")
}

const BLOCKS = {
  "pacing-table": renderPacing,
  "breaker-table": renderBreaker,
  "env-table": renderEnv,
}

// ── 替换 / 校验 ──────────────────────────────────────────────────────

/** 把 readme 里 id 对应的标记块替换成 body；找不到标记就抛（防止静默不生效） */
export function replaceBlock(readme, id, body) {
  const { begin, end } = MARK(id)
  const b = readme.indexOf(begin)
  const e = readme.indexOf(end)
  if (b < 0 || e < 0) throw new Error(`readme-gen: README 里缺少标记块 ${id}（begin/end 必须成对出现）`)
  if (e < b) throw new Error(`readme-gen: 标记块 ${id} 的 END 在 BEGIN 之前`)
  return readme.slice(0, b + begin.length) + "\n" + body + "\n" + readme.slice(e)
}

/** 生成「期望的完整 README」 */
export function renderReadme(base = readFileSync(README, "utf8")) {
  const d = derive()
  let out = base
  for (const [id, render] of Object.entries(BLOCKS)) out = replaceBlock(out, id, render(d))
  return out
}

/** 校验 README 是否与源码一致；一致返回 null，否则返回首个差异说明 */
export function checkReadme() {
  const cur = readFileSync(README, "utf8")
  const want = renderReadme(cur)
  if (cur === want) return null
  const a = cur.split("\n")
  const b = want.split("\n")
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `README 第 ${i + 1} 行与源码生成的默认值不一致：\n  现在：${a[i] ?? "(缺行)"}\n  应为：${b[i] ?? "(多行)"}`
  }
  return "README 与生成结果不一致"
}

// ── CLI ──────────────────────────────────────────────────────────────

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]
if (isMain) {
  const mode = process.argv.includes("--write") ? "write" : "check"
  if (mode === "write") {
    const before = readFileSync(README, "utf8")
    const after = renderReadme(before)
    if (before === after) console.log("README 已是最新（三张默认值表与源码一致）")
    else {
      writeFileSync(README, after)
      console.log("✓ README 的三张默认值表已按源码重写")
    }
  } else {
    const diff = checkReadme()
    if (diff) {
      console.error(`✗ ${diff}`)
      console.error("  修：node scripts/readme-gen.mjs --write")
      process.exit(1)
    }
    console.log("✓ README 的默认值表与源码一致")
  }
}
