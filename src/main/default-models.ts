/**
 * ============================================================================
 * default-models.ts — 首次安装时的默认模型种子数据
 * ============================================================================
 *
 * 首次安装后，这些模型会自动出现在用户的模型列表中。
 * 设计意图：为新用户提供开箱即用的模型配置，避免首次使用时需要手动添加模型的困扰。
 *
 * Provider Key 说明：
 * - openrouter：通过 OpenRouter API 使用（200+ 模型，单一 API Key）
 * - anthropic：直接调用 Anthropic API
 * - openai：直接调用 OpenAI API
 * - custom：自定义 OpenAI 兼容端点
 *
 * OpenRouter 模型需使用完整路径格式："provider/model-id"（如 "anthropic/claude-sonnet-4-20250514"）
 * 直连 Provider 使用原始 model ID（如 "claude-sonnet-4-20250514"）
 */

export interface DefaultModel {
  name: string;     // 用户界面显示名称
  provider: string; // provider 标识
  model: string;    // 模型 ID
  baseUrl: string;  // 自定义端点 URL（直连 Provider 留空）
}

const DEFAULT_MODELS: DefaultModel[] = [
  // ── OpenRouter（通过单一 API Key 访问 200+ 模型） ──
  {
    name: "Claude Sonnet 4",
    provider: "openrouter",
    model: "anthropic/claude-sonnet-4-20250514",
    baseUrl: "",
  },

  // ── Anthropic（直连） ──
  {
    name: "Claude Sonnet 4",
    provider: "anthropic",
    model: "claude-sonnet-4-20250514",
    baseUrl: "",
  },

  // ── OpenAI（直连） ──
  {
    name: "GPT-4.1",
    provider: "openai",
    model: "gpt-4.1",
    baseUrl: "",
  },
];

export default DEFAULT_MODELS;
