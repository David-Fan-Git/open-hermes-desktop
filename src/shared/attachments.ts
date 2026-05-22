/**
 * ============================================================================
 * src/shared/attachments.ts — 附件共享类型与校验逻辑
 * ============================================================================
 *
 * 这是主进程、预加载脚本和渲染进程之间的"契约"——三个层都可以安全地导入此文件。
 * 定义了附件类型、大小限制、MIME 白名单和文件扩展名白名单。
 *
 * 架构要点：
 * - 主进程在接收附件时根据这些常量进行校验
 * - 预加载脚本和渲染进程使用这些类型来预览和拖拽附件
 * - 此文件不能导入任何仅限主进程或渲染进程的模块
 */

/** 附件类型：图片 | 文本文件 | 路径引用（PDF/docx 等二进制文件） */
export type AttachmentKind = "image" | "text-file" | "path-ref";

/** 附件数据结构 */
export interface Attachment {
  id: string;
  kind: AttachmentKind;
  name: string; // 原始文件名
  mime: string; // MIME 类型
  size: number; // 文件大小（字节）
  /** 图片：data:image/<mime>;base64,<...> 格式的 data URL */
  dataUrl?: string;
  /** 文本文件：已验证为文本的 UTF-8 内容 */
  text?: string;
  /** 路径引用附件（PDF、docx 等）：绝对文件系统路径。
   *  来源：文件选择器/拖拽的原始路径，或粘贴时暂存在 %LOCALAPPDATA%/hermes/desktop-staging/<session>/ 下的副本。 */
  path?: string;
}

// ═══ 附件大小限制 ═══
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // 20 MB
export const MAX_TEXT_BYTES = 256 * 1024; // 256 KB
export const MAX_ATTACHMENTS_PER_MESSAGE = 10;

/** 图片 MIME 白名单 —— 仅允许 PNG、JPEG、WebP、GIF */
export const ALLOWED_IMAGE_MIMES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

/** 文本文件扩展名白名单（不区分大小写，不含开头的点号）。
 *  不在白名单内且 MIME 非 text/* 的文件将被拒绝，防止将二进制内容错误转换为 UTF-8 字符串。 */
export const ALLOWED_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "md",
  "markdown",
  "txt",
  "text",
  "log",
  "csv",
  "tsv",
  "json",
  "yaml",
  "yml",
  "toml",
  "ini",
  "env",
  "xml",
  "html",
  "htm",
  "css",
  "scss",
  "less",
  "sql",
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "py",
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "go",
  "rs",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hpp",
  "java",
  "kt",
  "kts",
  "rb",
  "php",
  "swift",
  "scala",
  "lua",
  "r",
  "pl",
  "vue",
  "svelte",
  "dockerfile",
  "makefile",
  "gitignore",
  "editorconfig",
]);

/**
 * 获取文件扩展名（不含点号，小写）。
 * 对特殊无扩展名文件（Dockerfile、Makefile 等），直接用完整文件名匹配白名单。
 */
export function getFileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) {
    return name.toLowerCase();
  }
  return name.slice(dot + 1).toLowerCase();
}

/** 判断是否为允许的图片 MIME 类型 */
export function isImageMime(mime: string): boolean {
  return ALLOWED_IMAGE_MIMES.has(mime.toLowerCase());
}

/** 判断文件是否为文本：MIME 以 text/ 开头，或扩展名在白名单中 */
export function isTextFile(mime: string, name: string): boolean {
  if (mime.toLowerCase().startsWith("text/")) return true;
  return ALLOWED_TEXT_EXTENSIONS.has(getFileExtension(name));
}

/**
 * 对 XML 属性值中的敏感字符进行转义。
 * 防止文件名中包含引号或尖括号时破坏内联附件的 <file ...> 包裹结构。
 */
export function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
