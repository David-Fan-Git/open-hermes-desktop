/**
 * ============================================================================
 * providers.ts — Provider 类型判断
 * ============================================================================
 *
 * 定义哪些 provider 不需要 API Key（本地/自定义端点）。
 * 这些 provider 连接到本地 LLM 服务（Ollama、LM Studio、vLLM、llama.cpp），
 * 不需要第三方 API Key 即可使用。
 *
 * 编程思路：使用 Set 而非 Array 以 O(1) 查找性能，
 * 配合 config.ts 和 installer.ts 中的 hasApiKey 判断逻辑。
 */

/** 不需要 API Key 的 provider 列表（本地或自定义端点） */
export const PROVIDERS_WITHOUT_API_KEYS = new Set([
  "custom",       // 自定义 OpenAI 兼容端点
  "lmstudio",     // LM Studio 本地推理
  "ollama",       // Ollama 本地推理
  "vllm",         // vLLM 本地推理
  "llamacpp",     // llama.cpp 本地推理
  "openai-codex", // OpenAI Codex（内部 API，无需用户配置 Key）
]);

/**
 * 判断指定 provider 是否需要 API Key。
 * 用于安装检查和配置验证流程中跳过 API Key 验证。
 */
export function providerDoesNotNeedApiKey(provider: string): boolean {
  return PROVIDERS_WITHOUT_API_KEYS.has(provider);
}
