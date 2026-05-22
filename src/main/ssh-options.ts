/**
 * ============================================================================
 * ssh-options.ts — SSH 控制选项生成
 * ============================================================================
 *
 * 职责：根据平台和场景生成 SSH 连接复用（ControlMaster）选项。
 *
 * 编程思路：
 * ControlMaster=auto + ControlPersist 在多路复用场景下可以让多个 SSH 会话
 * 共享一个 TCP 连接，减少握手开销。但这对隧道进程来说是有问题的。
 *
 * 隧道场景 (forTunnel=true) 的特殊处理：
 * ControlPersist 会 fork 一个后台 master 进程并立即退出前台进程，
 * 这会破坏 sshTunnelProcess 的生命周期追踪（进程退出了但隧道还活着，
 * exit 事件触发但隧道实际还在运行 → 导致假阳性 dead 检测）。
 * 见 issue #195 和 #159。
 *
 * Windows 平台：OpenSSH for Windows 不支持 ControlMaster，设为 no。
 */

export interface SshControlOptions {
  /**
   * 隧道模式：ControlPersist 会 fork 后台进程并退出前台，
   * 直接退出会打断 sshTunnelProcess 生命周期追踪（Linux 和 macOS 上的实际 bug）。
   */
  forTunnel?: boolean;
}

/**
 * 构建 SSH 的 ControlMaster / ControlPath / ControlPersist 选项数组。
 *
 * - 普通 exec 模式（非隧道）：启用 ControlMaster=auto + 60s 持久化，复用连接提高性能
 * - 隧道模式：禁用复用（ControlMaster=no），保持隧道进程在前台可追踪
 * - Windows：总是禁用（OpenSSH for Windows 不支持）
 */
export function buildSshControlOptions(
  platform = process.platform,
  options: SshControlOptions = {},
): string[] {
  if (platform === "win32" || options.forTunnel) {
    return [
      "-o",
      "ControlMaster=no",
      "-o",
      "ControlPath=none",
      "-o",
      "ControlPersist=no",
    ];
  }

  return [
    "-o",
    "ControlMaster=auto",
    "-o",
    "ControlPath=~/.ssh/cm-hermes-%r@%h:%p",
    "-o",
    "ControlPersist=60s",
  ];
}
