/**
 * ============================================================================
 * sse-parser.ts — SSE（Server-Sent Events）解析器
 * ============================================================================
 *
 * 从 hermes.ts 中提取的纯逻辑，可脱离 Electron 和 HTTP 独立测试。
 *
 * 职责：
 * 1. 解析 SSE 数据块（标准 data: 行 + 自定义 event: 行）
 * 2. 处理 [DONE] 终止信号
 * 3. 提取流式响应的增量内容、工具进度、Token 用量统计
 *
 * SSE 协议基础：
 * - 每个 SSE 消息由一个或多个 "field: value" 行组成
 * - 消息以空行（\n\n）分隔
 * - data: 行包含实际数据（JSON）
 * - event: 行标识自定义事件类型（如 hermes.tool.progress）
 * - 流结束标志：data: [DONE]
 */

export interface ParsedUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost?: number;
  rateLimitRemaining?: number;
  rateLimitReset?: number;
}

/** SSE 解析回调接口 */
export interface SseCallbacks {
  onChunk: (text: string) => void;        // 增量文本内容
  onToolProgress?: (tool: string) => void; // 工具调用进度（emoji + 工具名）
  onUsage?: (usage: ParsedUsage) => void;  // Token 用量 + 成本信息
  onError?: (message: string) => void;     // 错误信息
  onDone?: () => void;                     // 流结束
}

/** 工具进度解析模式：`emoji tool_name` 或 `emoji description` */
const toolProgressRe = /^`([^\s`]+)\s+([^`]+)`$/;

/**
 * 处理自定义 SSE 事件（非标准 data 行，带 event: 前缀）。
 *
 * 目前支持的事件类型：
 * - hermes.tool.progress：工具调用进度通知
 *   payload 格式：{ label: "工具名", emoji: "🔧", tool: "搜索中..." }
 *
 * 返回 true 表示事件已被处理。
 */
export function processCustomEvent(
  eventType: string,
  data: string,
  cb: Pick<SseCallbacks, "onToolProgress">,
): boolean {
  if (eventType === "hermes.tool.progress" && cb.onToolProgress) {
    try {
      const payload = JSON.parse(data);
      const label = payload.label || payload.tool || "";
      const emoji = payload.emoji || "";
      cb.onToolProgress(emoji ? `${emoji} ${label}` : label);
      return true;
    } catch {
      /* 格式异常 — 跳过 */
    }
  }
  return false;
}

export interface SseDataResult {
  done: boolean;       // 流是否结束
  hasContent: boolean; // 是否已收到内容
  error?: string;      // 错误信息
}

/**
 * 处理单条 SSE data 负载（data: 前缀已剥离后的内容）。
 *
 * 编程思路：
 * 1. 检查是否为 [DONE] 信号 → 流结束，如果有内容则回调 onDone
 * 2. 解析 JSON → 检查 error 字段 → 提取 delta.content → 检测工具进度模式
 * 3. 提取 usage 信息（Token 消耗、成本、速率限制）
 *
 * 状态管理：state 对象在多次调用间保持 { hasContent, lastError }，
 * 支持跨 chunk 追踪错误和内容状态。
 */
export function processSseData(
  data: string,
  cb: SseCallbacks,
  state: { hasContent: boolean; lastError: string },
): SseDataResult {
  if (data === "[DONE]") {
    if (state.hasContent) {
      cb.onDone?.();
    }
    return { done: true, hasContent: state.hasContent, error: state.lastError };
  }

  try {
    const parsed = JSON.parse(data);

    // 捕获通过 SSE 转发过来的错误响应
    if (parsed.error) {
      state.lastError = parsed.error.message || JSON.stringify(parsed.error);
      return { done: false, hasContent: state.hasContent };
    }

    const delta = parsed.choices?.[0]?.delta;

    // 从最后一个 chunk 中提取 usage 信息（Token 消耗 + 可选成本/速率限制）
    if (parsed.usage && cb.onUsage) {
      cb.onUsage({
        promptTokens: parsed.usage.prompt_tokens || 0,
        completionTokens: parsed.usage.completion_tokens || 0,
        totalTokens: parsed.usage.total_tokens || 0,
        cost: parsed.usage.cost,
        rateLimitRemaining: parsed.usage.rate_limit_remaining,
        rateLimitReset: parsed.usage.rate_limit_reset,
      });
    }

    if (delta?.content) {
      const content = delta.content.trim();
      // 兼容旧版：检测注入到 content 中的工具进度行（如 `🔍 search_web`）
      const match = toolProgressRe.exec(content);
      if (match && cb.onToolProgress) {
        cb.onToolProgress(`${match[1]} ${match[2]}`);
      } else {
        state.hasContent = true;
        cb.onChunk(delta.content);
      }
    }
  } catch {
    /* 格式异常的 chunk — 跳过 */
  }

  return { done: false, hasContent: state.hasContent };
}

/**
 * 解析一个完整的 SSE 块（可能包含 event: 和 data: 行）。
 *
 * SSE 块格式示例：
 *   event: hermes.tool.progress
 *   data: {"tool": "search_web", "emoji": "🔍"}
 *
 *   或标准格式：
 *   data: {"choices":[{"delta":{"content":"Hello"}}]}
 *
 * 返回 { eventType, data } 或 null（如果块中没有 data 行）。
 */
export function parseSseBlock(
  block: string,
): { eventType: string; data: string } | null {
  let eventType = "";
  let dataLine = "";
  for (const line of block.split("\n")) {
    if (line.startsWith("event: ")) {
      eventType = line.slice(7).trim();
    } else if (line.startsWith("data: ")) {
      dataLine = line.slice(6);
    }
  }
  if (!dataLine) return null;
  return { eventType, data: dataLine };
}
