// requestlog.mjs —— 每个补全请求的**分段耗时**日志（0.9.2）
//
// 为什么要有它：
//   宿主写的 usage.jsonl 只有一个 `ms`（整次请求总耗时），排查「慢」时无法区分
//   三件完全不同的事：
//     · pacing_ms   —— 插件自己的节奏闸等了多久（可以优化）
//     · upstream_ms —— 上游到「吐出头」用了多久（网络 / 排队 / 预填充）
//     · ttfb_ms     —— 上游到「吐出第一个正文字节」用了多久（含思考阶段）
//   2026-11-30 实际排查时，正是因为缺这三个字段，只能在插件里反复加日志才定位到
//   「慢在上游生成，不在插件」。这份日志让下一次一眼就能看出瓶颈在哪一段。
//
// 落盘：<稳定资产目录>/timing.jsonl（与 qimei36.txt / breaker-state.json 同目录）
//   · JSONL，每行一条，追加写；超过 MAX_BYTES 滚动成 timing.jsonl.1（只留一份旧档）
//   · 只记数字与模型名 / 状态码，**不记 prompt、不记正文、不记凭据**
//
// 关闭：MARVIS_TIMING_LOG=0（默认开启；写一行 <200 字节，开销远小于一次网络往返）

import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs"
import { dirname, join } from "node:path"

import { nativeDir } from "./marvis/localgateway.mjs"

const MAX_BYTES = 2 * 1024 * 1024

/** 计时日志是否开启（默认开；`MARVIS_TIMING_LOG=0` 关） */
export function timingEnabled() {
  return String(process.env.MARVIS_TIMING_LOG ?? "").trim() !== "0"
}

/** 计时日志的绝对路径（诊断面板 / doctor 显示用） */
export function timingLogPath() {
  return join(nativeDir(), "timing.jsonl")
}

/**
 * 追加一条计时记录。任何异常都吞掉 —— 诊断日志绝不能影响补全主流程。
 *
 * @param {{
 *   model?: string, status?: number, stream?: boolean,
 *   pacingMs?: number, upstreamMs?: number, ttfbMs?: number|null, totalMs?: number|null,
 *   inBytes?: number, outBytes?: number, errType?: string,
 * }} rec
 */
export function recordTiming(rec = {}) {
  if (!timingEnabled()) return
  try {
    const file = timingLogPath()
    // 目录可能还不存在（首次运行 / 用户刚改了 MARVIS_NATIVE_DIR）——
    // appendFileSync 不会自己建目录，静默 catch 会让「日志一条都没有」变成新的谜题。
    mkdirSync(dirname(file), { recursive: true })
    // 滚动：只在真的超限时拍一份旧档，平时只有一次 statSync
    try {
      if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.1`)
    } catch {
      /* 滚动失败就算了，继续追加 */
    }
    const line = {
      t: new Date().toISOString(),
      model: rec.model ?? "",
      status: rec.status ?? 0,
      stream: Boolean(rec.stream),
      // 三段耗时统一取整到毫秒；缺失补 null，便于统计脚本区分「没测到」与「0」
      pacing_ms: round(rec.pacingMs),
      upstream_ms: round(rec.upstreamMs),
      ttfb_ms: round(rec.ttfbMs),
      total_ms: round(rec.totalMs),
      in_bytes: round(rec.inBytes),
      out_bytes: round(rec.outBytes),
      err_type: rec.errType ?? "",
    }
    appendFileSync(file, `${JSON.stringify(line)}\n`)
  } catch {
    /* 诊断日志写不进去，绝不影响补全 */
  }
}

function round(v) {
  return Number.isFinite(Number(v)) ? Math.round(Number(v)) : null
}
