/**
 * ============================================================================
 * attachment-staging.ts — 附件暂存管理
 * ============================================================================
 *
 * 职责：为从剪贴板粘贴的附件（无法获取文件系统原始路径）创建磁盘暂存副本。
 *
 * 两种附件来源的路径处理：
 * 1. 文件选择器 / 拖拽 → 保留原始文件系统路径（无需暂存）
 * 2. 剪贴板粘贴 → 无原始路径，将 base64 字节写入暂存目录
 *
 * 目录结构：
 *   %LOCALAPPDATA%/hermes/desktop-staging/<sessionId>/<filename>
 *
 * 文件跨桌面重启持久化，以便 agent 在会话恢复时重新读取。
 * 对应的会话子目录在会话删除时清理。
 *
 * 安全考虑：
 * - 文件名和 sessionId 都经过 sanitizeSegment 清理（剥离路径分隔符、空字节等危险字符）
 * - 使用 uniquePath 防止同名文件覆盖
 */

import { mkdirSync, writeFileSync, rmSync, existsSync } from "fs";
import { join } from "path";
import { HERMES_HOME } from "./installer";

/** 暂存根目录 */
const STAGING_ROOT = join(HERMES_HOME, "desktop-staging");

/**
 * 清理路径段中的危险字符。
 * 剥离路径分隔符、空字节、控制字符，将空白字符压缩为下划线。
 * 保留可读性但拒绝任何可以逃逸暂存目录的内容。
 */
function sanitizeSegment(value: string, fallback: string): string {
  // 剥离路径分隔符和 Windows 禁用字符 <>:"/\\|?*
  // eslint-disable-next-line no-control-regex
  const cleaned = value
    .replace(/[\x00-\x1F<>:"/\\|?*]/g, "")
    .replace(/\s+/g, "_")
    .replace(/\.{2,}/g, ".") // 防止路径遍历 (..)
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") return fallback;
  return cleaned.slice(0, 200); // 长度截断防止文件系统限制
}

/**
 * 在目标目录中生成唯一文件路径，防止同名冲突。
 * 如果 "file.txt" 已存在 → 尝试 "file_1.txt" → "file_2.txt" → ...
 * 极端情况回退到时间戳后缀。
 */
function uniquePath(dir: string, filename: string): string {
  const base = sanitizeSegment(filename, "file");
  let candidate = join(dir, base);
  if (!existsSync(candidate)) return candidate;
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let i = 1; i < 1000; i++) {
    candidate = join(dir, `${stem}_${i}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
  // 极端情况（1000+ 个同名文件）— 追加时间戳
  return join(dir, `${stem}_${Date.now()}${ext}`);
}

/**
 * 将 base64 编码的附件写入暂存区，返回绝对路径。
 *
 * 编程思路：
 * 渲染进程通过 IPC 调用此函数，文件名来自用户粘贴的内容（不可信）。
 * sessionId 和 filename 都会重新清理以防御路径注入攻击。
 */
export function stageAttachment(
  sessionId: string,
  filename: string,
  base64Bytes: string,
): string {
  const sessionSegment = sanitizeSegment(sessionId || "default", "default");
  const dir = join(STAGING_ROOT, sessionSegment);
  mkdirSync(dir, { recursive: true });
  const target = uniquePath(dir, filename);
  writeFileSync(target, Buffer.from(base64Bytes, "base64"));
  return target;
}

/**
 * 删除整个会话的暂存目录。
 * 当会话从 UI 中删除时调用。
 *
 * 使用 rmSync 的 { recursive: true, force: true } 确保递归删除，
 * 即使文件被锁定（在其他应用中打开）也不会抛出异常。
 */
export function clearStagedAttachments(sessionId: string): void {
  if (!sessionId) return;
  const sessionSegment = sanitizeSegment(sessionId, "");
  if (!sessionSegment) return;
  const dir = join(STAGING_ROOT, sessionSegment);
  if (existsSync(dir)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // 文件可能被锁定（在其他应用中打开），尽力清理
    }
  }
}
