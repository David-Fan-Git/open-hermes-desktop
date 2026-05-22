/**
 * ============================================================================
 * office-start.ts — Hermes Office (Claw3D) 启动编排器
 * ============================================================================
 *
 * 职责：按正确的依赖顺序启动 Office 3D 可视化环境所需的全部组件。
 *
 * 启动顺序根据连接模式不同：
 * - SSH 模式：确保远程网关运行 → 建立 SSH 隧道 → 缓存远程 API Key → 启动 Claw3D
 * - local 模式：确保本地网关运行 → 启动 Claw3D
 * - remote 模式：直接启动 Claw3D（网关是外部托管的）
 *
 * 编程思路：使用依赖注入模式（OfficeStartDependencies 接口），
 * 避免循环依赖（index.ts 导入此模块并提供实际实现）。
 */

import type { ConnectionConfig, SshConnectionConfig } from "./config";

type StartResult = { success: boolean; error?: string };

export interface OfficeStartDependencies {
  getConnectionConfig: () => ConnectionConfig;
  isGatewayRunning: () => boolean;
  startGateway: (profile?: string) => boolean;
  sshGatewayStatus: (config: SshConnectionConfig) => Promise<boolean>;
  sshStartGateway: (config: SshConnectionConfig) => Promise<void>;
  startSshTunnel: (config: SshConnectionConfig) => Promise<void>;
  sshReadRemoteApiKey: (config: SshConnectionConfig) => Promise<string>;
  setSshRemoteApiKey: (key: string) => void;
  startClaw3dAll: () => StartResult;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function startOfficeStack(
  profile: string | undefined,
  deps: OfficeStartDependencies,
): Promise<StartResult> {
  try {
    const conn = deps.getConnectionConfig();

    if (conn.mode === "ssh") {
      if (!(await deps.sshGatewayStatus(conn.ssh))) {
        await deps.sshStartGateway(conn.ssh);
      }
      await deps.startSshTunnel(conn.ssh);
      deps.setSshRemoteApiKey(await deps.sshReadRemoteApiKey(conn.ssh));
    } else if (conn.mode === "local" && !deps.isGatewayRunning()) {
      deps.startGateway(profile);
    }

    return deps.startClaw3dAll();
  } catch (error) {
    return { success: false, error: errorMessage(error) };
  }
}
