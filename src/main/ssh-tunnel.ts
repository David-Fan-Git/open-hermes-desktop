/**
 * ============================================================================
 * ssh-tunnel.ts — SSH 隧道管理
 * ============================================================================
 *
 * 职责：管理 SSH 端口转发隧道，将远程 Hermes Gateway 端口映射到本地。
 *
 * 隧道生命周期：
 * - startSshTunnel() → 分配本地空闲端口 → 启动 ssh -N -L 进程 → 等待端口就绪
 *   → 等待 /health 端点响应 → 标记隧道运行
 * - 退出信号处理：SSH 进程退出时通过 /health 检查二次确认隧道是否真的已死
 *   （因为 ControlMaster=auto 下进程可能退出但隧道通过 mux master 存活）
 * - 隧道运行期间每 30s 发送 ServerAlive 保持连接
 *
 * SSH 参数设计：
 * - N: 不执行远程命令（纯转发）
 * - L: 本地端口转发 (localPort:127.0.0.1:remotePort)
 * - BatchMode=yes: 禁止密码/键盘交互认证
 * - StrictHostKeyChecking=accept-new: 首次连接自动接受主机密钥
 * - ExitOnForwardFailure=yes: 端口转发失败时立即退出
 * - ServerAliveInterval=30: 每 30s 发送 keepalive
 * - ServerAliveCountMax=3: 3 次 keepalive 失败后断开
 */

import { ChildProcess, spawn } from "child_process";
import { homedir } from "os";
import { join } from "path";
import net from "net";
import http from "http";
import { buildSshControlOptions } from "./ssh-options";
import { HIDDEN_SUBPROCESS_OPTIONS } from "./process-options";

/** SSH 连接配置 */
export interface SshConfig {
  host: string;       // 远程主机地址
  port: number;       // SSH 端口（默认 22）
  username: string;   // SSH 用户名
  keyPath: string;    // 私钥路径
  remotePort: number; // 远程 Gateway 端口（默认 8642）
  localPort: number;  // 本地转发端口
}

/** 隧道进程状态 */
let tunnelProcess: ChildProcess | null = null;
let activeConfig: SshConfig | null = null;
let tunnelRunning = false;

/**
 * 获取当前隧道的本地 URL。
 * 隧道未运行时返回 null，调用方应在调用前检查 isSshTunnelActive()。
 */
export function getSshTunnelUrl(): string | null {
  if (!activeConfig || !tunnelRunning) return null;
  return `http://127.0.0.1:${activeConfig.localPort}`;
}

/** 检查隧道是否标记为活跃 */
export function isSshTunnelActive(): boolean {
  return tunnelRunning && activeConfig !== null;
}

/**
 * 隧道健康检查 — 向本地转发端口发送 /health HTTP 请求。
 * 超时 3 秒，非 200 状态码或连接失败视为不健康。
 */
function checkTunnelHealth(port: number, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.request(
      `http://127.0.0.1:${port}/health`,
      { method: "GET", timeout: timeoutMs },
      (res) => {
        const healthy = res.statusCode === 200;
        res.resume();
        resolve(healthy);
      },
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

/**
 * 轮询等待隧道健康检查通过。
 * 每 500ms 检查一次，超时后抛出异常。
 */
async function waitForHealth(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (await checkTunnelHealth(port, 1500)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`SSH tunnel health check failed after ${timeoutMs}ms`);
}

/** 异步检查隧道健康（不阻塞） */
export async function isSshTunnelHealthy(): Promise<boolean> {
  return activeConfig !== null && tunnelRunning
    ? checkTunnelHealth(activeConfig.localPort)
    : false;
}

/**
 * 寻找本地空闲端口。
 *
 * 编程思路：
 * 先尝试绑定 preferred 端口，如果被占用则让操作系统分配随机端口（port 0）。
 * 这样设计是因为开发环境下多个桌面实例可能同时运行，
 * 或者在测试中固定端口已被使用。
 */
function findFreePort(preferred: number): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(preferred, "127.0.0.1", () => {
      const port = (server.address() as net.AddressInfo).port;
      server.close(() => resolve(port));
    });
    server.on("error", () => {
      // 首选端口被占用 → 让 OS 分配
      const fallback = net.createServer();
      fallback.listen(0, "127.0.0.1", () => {
        const port = (fallback.address() as net.AddressInfo).port;
        fallback.close(() => resolve(port));
      });
    });
  });
}

/**
 * 轮询等待端口可连接。
 * 每 400ms 尝试 TCP 连接，超时后 reject。
 */
function waitForPort(port: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    function attempt(): void {
      const socket = net.connect(port, "127.0.0.1", () => {
        socket.destroy();
        resolve();
      });
      socket.on("error", () => {
        socket.destroy();
        if (Date.now() > deadline) {
          reject(new Error(`SSH tunnel not ready after ${timeoutMs}ms`));
        } else {
          setTimeout(attempt, 400);
        }
      });
    }
    attempt();
  });
}

/**
 * 构建 SSH 隧道命令参数。
 *
 * 参数说明：
 * - N: 不执行远程命令，只做端口转发
 * - L: 本地端口转发 localPort:127.0.0.1:remotePort
 * - BatchMode=yes: 禁止交互式认证（密码/键盘交互），强制使用密钥
 * - StrictHostKeyChecking=accept-new: 首次连接自动接受，再次连接验证
 * - ExitOnForwardFailure=yes: 转发失败立即退出（立即反馈，不错配用户等待）
 * - ServerAliveInterval=30 / ServerAliveCountMax=3: 保持连接活跃
 */
function buildSshArgs(config: SshConfig, localPort: number): string[] {
  const keyPath = config.keyPath || join(homedir(), ".ssh", "id_rsa");
  return [
    "-N",
    "-L",
    `${localPort}:127.0.0.1:${config.remotePort}`,
    "-p",
    String(config.port),
    "-i",
    keyPath,
    "-o",
    "StrictHostKeyChecking=accept-new",
    "-o",
    "BatchMode=yes",
    ...buildSshControlOptions(process.platform, { forTunnel: true }),
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=30",
    "-o",
    "ServerAliveCountMax=3",
    `${config.username}@${config.host}`,
  ];
}

/**
 * 启动 SSH 隧道。
 *
 * 流程：
 * 1. 停止已有隧道（确保干净状态）
 * 2. 分配本地空闲端口
 * 3. 启动 ssh -N -L 子进程
 * 4. 等待端口就绪（端口级 TCP 连接确认）
 * 5. 等待健康检查通过（应用级 /health HTTP 确认）
 * 6. 任一阶段失败 → 清理并抛出异常
 *
 * 退出处理：
 * SSH 进程退出不立即标记隧道为 dead，而是异步检查 /health 确认。
 * 这样做的原因是 ControlMaster=auto 下，spawn 的前台进程可能在向 master
 * 交接后立即退出，但隧道通过 mux master 仍然存活。
 */
export async function startSshTunnel(config: SshConfig): Promise<void> {
  stopSshTunnel();

  const localPort = await findFreePort(config.localPort || 18642);
  activeConfig = { ...config, localPort };
  tunnelRunning = false;

  tunnelProcess = spawn("ssh", buildSshArgs(config, localPort), {
    stdio: "ignore",
    detached: false,
    ...HIDDEN_SUBPROCESS_OPTIONS,
  });

  tunnelProcess.on("exit", () => {
    tunnelProcess = null;
    // ControlMaster=auto 下进程退出不一定意味着隧道死了，
    // 通过 /health 二次确认
    checkTunnelHealth(localPort, 2000).then((healthy) => {
      if (!healthy) {
        tunnelRunning = false;
        activeConfig = null;
      }
    });
  });

  tunnelProcess.on("error", () => {
    tunnelProcess = null;
    checkTunnelHealth(localPort, 2000).then((healthy) => {
      if (!healthy) {
        tunnelRunning = false;
        activeConfig = null;
      }
    });
  });

  try {
    await waitForPort(localPort, 12000);    // 12s 内端口必须可达
    tunnelRunning = true;
    await waitForHealth(localPort, 20000);  // 20s 内健康检查必须通过
  } catch (err) {
    stopSshTunnel();
    throw err;
  }
}

/** 停止 SSH 隧道：SIGTERM 信号杀掉 SSH 进程，重置状态 */
export function stopSshTunnel(): void {
  if (tunnelProcess && !tunnelProcess.killed) {
    tunnelProcess.kill("SIGTERM");
  }
  tunnelRunning = false;
  activeConfig = null;
}

/** 确保隧道运行（如果未运行或不健康则重新启动） */
export async function ensureSshTunnel(config: SshConfig): Promise<void> {
  if (isSshTunnelActive() && (await isSshTunnelHealthy())) return;
  await startSshTunnel(config);
}

/**
 * 测试 SSH 连接是否可用。
 *
 * 流程：
 * 1. 分配本地空闲端口
 * 2. 启动临时 SSH 隧道
 * 3. 轮询端口是否可达（每 400ms，最长 15s）
 * 4. 端口可达后 → 访问 /health 端点
 * 5. 无论结果如何都清理临时隧道
 *
 * 用于设置页面的 "测试连接" 按钮，给用户即时反馈。
 */
export function testSshConnection(config: SshConfig): Promise<boolean> {
  return findFreePort(config.localPort || 19642)
    .then(
      (localPort) =>
        new Promise<boolean>((resolve) => {
          const args = buildSshArgs(config, localPort);
          const proc = spawn("ssh", args, {
            stdio: "ignore",
            ...HIDDEN_SUBPROCESS_OPTIONS,
          });

          let done = false;
          const finish = (result: boolean): void => {
            if (done) return;
            done = true;
            proc.kill("SIGTERM");
            resolve(result);
          };

          proc.on("error", () => finish(false));

          const timeout = setTimeout(() => finish(false), 20000);

          // 轮询直到隧道端口可达，然后访问 /health
          const deadline = Date.now() + 15000;
          async function poll(): Promise<void> {
            if (done) return;
            const portOpen = await new Promise<boolean>((res) => {
              const s = net.connect(localPort, "127.0.0.1", () => {
                s.destroy();
                res(true);
              });
              s.on("error", () => {
                s.destroy();
                res(false);
              });
            });

            if (!portOpen) {
              if (Date.now() > deadline) {
                clearTimeout(timeout);
                finish(false);
                return;
              }
              setTimeout(poll, 400);
              return;
            }

            // 端口开放 — 访问 hermes /health 端点
            const req = http.request(
              `http://127.0.0.1:${localPort}/health`,
              { method: "GET", timeout: 3000 },
              (res) => {
                clearTimeout(timeout);
                finish(res.statusCode === 200);
                res.resume();
              },
            );
            req.on("error", () => {
              clearTimeout(timeout);
              finish(false);
            });
            req.end();
          }

          setTimeout(poll, 600);
        }),
    )
    .catch(() => false);
}
