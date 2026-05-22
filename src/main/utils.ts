/**
 * ============================================================================
 * utils.ts — 主进程通用工具函数
 * ============================================================================
 *
 * 提供跨模块共享的底层工具函数：
 * - 字符串处理（ANSI 转义码剥离、正则转义）
 * - Profile 名称验证和路径解析
 * - 进程存活检查（PID 探测，含 Windows 特殊处理）
 * - 安全的文件写入（自动创建父目录）
 */

import { execFileSync } from "child_process";
import { join, dirname } from "path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { HERMES_HOME } from "./installer";

/** Profile 名称正则：小写字母/数字/下划线/连字符开头，最大 64 字符 */
const PROFILE_NAME_RE = /^[a-z0-9_][a-z0-9_-]{0,63}$/;
export const PROFILE_NAME_ERROR =
  "Profile names may contain lowercase letters, numbers, underscores, and hyphens, and cannot start with a hyphen.";

// ═══════════════════════════════════════════════════════════════════════════
// 字符串处理
// ═══════════════════════════════════════════════════════════════════════════

/** ANSI 转义码正则：匹配颜色码、光标移动、控制序列等终端控制字符 */
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]|\x1B\][^\x07]*\x07|\x1B\(B|\r/g;

/**
 * 剥离终端输出中的 ANSI 转义码。
 * hermes.ts、claw3d.ts、installer.ts 在处理子进程输出并发送到渲染进程前调用此函数，
 * 因为渲染进程的浏览器环境无法正确渲染这些终端控制字符。
 */
export function stripAnsi(str: string): string {
  return str.replace(ANSI_RE, "");
}

// ═══════════════════════════════════════════════════════════════════════════
// Profile 名称验证与路径解析
// ═══════════════════════════════════════════════════════════════════════════

/** 验证是否为合法的自定义 profile 名称（非 "default"） */
export function isValidNamedProfileName(profile: unknown): profile is string {
  return typeof profile === "string" && PROFILE_NAME_RE.test(profile);
}

/** 验证是否为合法的 profile 名称（"default" 或符合自定义命名规则） */
export function isValidProfileName(profile: unknown): profile is string {
  return profile === "default" || isValidNamedProfileName(profile);
}

/**
 * 规范化 profile 参数。
 * "default"、undefined、空字符串 → 返回 undefined（表示使用默认 profile）
 * 无效名称 → 抛出错误
 */
export function normalizeProfileName(profile?: unknown): string | undefined {
  if (profile === undefined || profile === "" || profile === "default") {
    return undefined;
  }

  if (!isValidNamedProfileName(profile)) {
    throw new Error(PROFILE_NAME_ERROR);
  }

  return profile;
}

/**
 * 解析指定 profile 的根目录。
 * - "default" 或 undefined → ~/.hermes
 * - 命名 profile → ~/.hermes/profiles/<name>
 */
export function profileHome(profile?: unknown): string {
  const normalized = normalizeProfileName(profile);
  return normalized ? join(HERMES_HOME, "profiles", normalized) : HERMES_HOME;
}

/**
 * 解析指定 profile 的标准文件路径（.env、config.yaml）。
 * 返回 { home, envFile, configFile } 对象。
 */
export function profilePaths(profile?: unknown): {
  envFile: string;
  configFile: string;
  home: string;
} {
  const home = profileHome(profile);
  return {
    home,
    envFile: join(home, ".env"),
    configFile: join(home, "config.yaml"),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 进程存活检查
// ═══════════════════════════════════════════════════════════════════════════

/**
 * PID 存活检查。
 *
 * 编程思路：
 * process.kill(pid, 0) 是 POSIX 标准的进程存活探测方式——信号 0 不会真的发送信号，
 * 只检查调用者是否有权限向目标进程发信号。但在 Windows 上，libuv 需要
 * PROCESS_TERMINATE 权限来执行 kill 调用，如果进程是由不同控制台启动的
 * 后台进程（如 Python 的 pythonw），会返回 EPERM（权限不足）。
 *
 * EPERM = 进程存在（但我们没有权限操作它）
 * ESRCH = 进程不存在
 *
 * 之前的实现 catch 所有错误返回 false，会把 EPERM 误判为进程已停止，
 * 导致桌面端报告网关为 "已停止" 而实际上它正在运行。
 */
export function pidIsAlive(pid: number): boolean {
  if (!pid || !Number.isFinite(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // ESRCH: 进程不存在。其他所有错误（特别是 Windows 的 EPERM）
    // 意味着进程存在但我们没有权限发信号。
    return code !== "ESRCH";
  }
}

/**
 * 在 Windows 上获取指定 PID 的进程映像名（.exe 名称）。
 *
 * 编程思路：
 * 这是 pidIsAlive 的补充验证。EPERM 只能确认 "某个 Windows 进程占用了此 PID"，
 * 但不能确认是我们的进程。PID 复用场景（进程退出后 PID 被分配给不相关进程）
 * 和 WSL 场景（PID 文件包含 Linux PID，process.kill 作用于 Windows PID 空间）
 * 都需要通过映像名来进一步确认。
 *
 * 使用 Windows tasklist 命令同步查询，超时时间设为 5 秒。
 * 只在 pidIsAlive 确认存活后才调用（已过滤了"进程已死"的常见路径）。
 */
export function getProcessImageNameWin(pid: number): string | null {
  if (process.platform !== "win32") return null;
  if (!pid || !Number.isFinite(pid)) return null;
  try {
    const output = execFileSync(
      "tasklist",
      ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"],
      { encoding: "utf-8", timeout: 5000, windowsHide: true },
    );
    // CSV 行格式: "image.exe","27652","Console","1","45,000 K"
    // 如果 PID 不存在，返回: "INFO: No tasks are running…"
    const m = output.match(/^"([^"]+)"/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/**
 * pidIsAlive 的增强版本。
 *
 * 编程思路：
 * 在 Windows 上额外验证进程映像名是否匹配预期前缀（如 "python"），
 * 防御 PID 复用和 WSL PID 跨空间冲突导致的假阳性。
 *
 * 如果无法获取映像名（tasklist 缺失/超时等），回退到信任 pidIsAlive 的结果。
 * 原则：一个有瑕疵的验证步骤不应该让健康的网关被错误地报告为已死。
 */
export function pidIsAliveAs(
  pid: number,
  expectedImagePrefixes: string[],
): boolean {
  if (!pidIsAlive(pid)) return false;
  if (process.platform !== "win32") return true; // 非 Windows 不需要映像名验证
  const image = getProcessImageNameWin(pid);
  if (!image) return true; // 查找失败，不惩罚调用者
  const lower = image.toLowerCase();
  return expectedImagePrefixes.some((prefix) =>
    lower.startsWith(prefix.toLowerCase()),
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// 其他工具函数
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 同步读取当前活跃 profile 名称。
 * 从 ~/.hermes/active_profile 文件读取，文件不存在时返回 "default"。
 *
 * 编程思路：这是一个共享的同步辅助函数，installer.ts 和 config.ts 都会使用。
 * profiles.ts 的异步包装器也委托到这里。
 */
export function getActiveProfileNameSync(): string {
  try {
    const activeFile = join(HERMES_HOME, "active_profile");
    if (!existsSync(activeFile)) return "default";
    const name = readFileSync(activeFile, "utf-8").trim();
    return name || "default";
  } catch {
    return "default";
  }
}

/**
 * 转义正则表达式中的特殊字符。
 * 用于 config.ts 中将用户输入的值安全地插入到 YAML 配置的搜索/替换模式中。
 */
export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 安全写文件：自动创建不存在的父目录。
 *
 * 编程思路：
 * 防止 ~/.hermes 被删除或尚不存在时的 ENOENT 异常。
 * recursive: true 确保多级目录一次性创建。
 */
export function safeWriteFile(filePath: string, content: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(filePath, content, "utf-8");
}
