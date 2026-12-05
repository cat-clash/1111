// 腾讯 Marvis 的 magpie 供应商插件
//
// 这个文件只做**装配**：钩子实现全在 src/ 里。改哪一块就去看哪个文件。
//
//   ① config          src/hooks/config.mjs        声明 provider + 静态模型表
//   ② auth.methods    src/hooks/methods.mjs       QQ / 微信 登录 · 从本机导入
//   ③ auth.refresh    src/hooks/refresh.mjs       /v3/marvis_refresh_token（串行，成对轮换）
//   ④ auth.loader     src/hooks/loader.mjs        换 Ual-Access-*、每请求现签 uskey、错误分流
//   ⑤ auth.usage      src/hooks/usage.mjs         令牌钱包
//   ⑥ provider.models src/hooks/models.mjs        静态注册表（上游没有模型接口）
//
// ═══ 三条铁律 ═══════════════════════════════════════════════════════
//   1. config.models 必须有内容 —— 未登录也要有，否则显示 "0 models"
//   2. authorize() 立刻返回 —— 等用户放在 callback() 里
//   3. refresh 返回的是**合并**语义 —— 只给新字段会覆盖旧的
//
// ═══ 上游 ═══════════════════════════════════════════════════════════
//   模型   https://yybadaccess.3g.qq.com/v1/chat/completions   （OpenAI 兼容，不要 UAL 签名）
//   业务   https://yybadaccess.3g.qq.com/v3/*                  （要 md5 签名）
//
// 非官方插件：Marvis 的接口随时可能变，边界见 README「已知边界」。

// ── 宿主进程兜底（2026-12-05）───────────────────────────────────────────
// 连接层错误（socket hang up / ECONNRESET / EPIPE / 管道被关）在 Bun 里可能从
// 已经没人持有的 socket 上冒成 uncaughtException，直接打死插件宿主进程，把
// 正在流式的响应截断（HTTP 200 已发出 → magpie 记 "connection lost mid-reply"，
// GUI 卡片就是「200 · 失败」）。这类错误只该让**那一个**请求失败，不该杀进程。
// 其他任何异常照旧抛出，不掩盖真 bug。
const _hostErrorGuard = (err) => {
  const msg = String((err && err.message) || err || "")
  if (/socket hang up|ECONNRESET|EPIPE|pipe has been ended|pipe is being closed/i.test(msg)) return
  throw err
}
process.on("uncaughtException", _hostErrorGuard)
process.on("unhandledRejection", _hostErrorGuard)

import { configHook } from "./src/hooks/config.mjs"
import { authHooks } from "./src/auth.mjs"
import { modelsHook } from "./src/hooks/models.mjs"
import { PROVIDER, PROVIDER_NAME, BASE_V1, staticModels, providerModels, DEFAULT_MODEL } from "./src/context.mjs"

export const MarvisAuthPlugin = async (input, options) => {
  return {
    config: configHook(),
    auth: authHooks(input, options),

    provider: {
      id: PROVIDER,
      models: modelsHook(),
    },
  }
}

// 供测试引用（⚠ 入口里只导出**一个**函数，否则会被当成多个插件）
export const _internal = {
  PROVIDER,
  PROVIDER_NAME,
  BASE_V1,
  staticModels,
  providerModels,
  DEFAULT_MODEL,
}
