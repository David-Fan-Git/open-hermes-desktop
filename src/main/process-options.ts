/**
 * ============================================================================
 * process-options.ts — 子进程选项
 * ============================================================================
 *
 * Windows 平台专用：隐藏子进程窗口。
 * 在 Windows 上，spawn 默认会弹出控制台窗口（尤其是 .cmd/.bat 脚本），
 * `windowsHide: true` 可以避免用户体验中出现闪烁的黑框。
 *
 * 编程思路：将 windowsHide 提取为共享常量，避免每个 spawn 调用都需要手动设置。
 */

export const HIDDEN_SUBPROCESS_OPTIONS = { windowsHide: true } as const;

/**
 * 将 windowsHide 合并到已有选项中。
 * 用于需要在 spawn 选项中添加额外配置的调用方。
 */
export function hiddenSubprocessOptions<T extends object>(
  options: T,
): T & typeof HIDDEN_SUBPROCESS_OPTIONS {
  return { ...options, ...HIDDEN_SUBPROCESS_OPTIONS };
}
