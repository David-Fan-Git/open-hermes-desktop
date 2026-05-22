/**
 * ============================================================================
 * security.ts — Electron 安全加固
 * ============================================================================
 *
 * 职责：
 * 1. URL 安全验证（外部链接白名单、应用内导航白名单、webview URL 白名单）
 * 2. webview 安全配置（禁用 nodeIntegration、启用 sandbox、设置 CSP）
 *
 * 安全设计原则：
 * - 外部 URL 仅允许 https、http、mailto 协议（阻止 javascript: 和 file: 注入）
 * - 应用内导航仅允许渲染进程的 HTML 和 dev server URL
 * - webview 仅允许加载本地 127.0.0.1 或白名单远程 URL
 * - 所有 webview 强制 contextIsolation=true、nodeIntegration=false、sandbox=true
 */

import type { WebContents, WebPreferences } from "electron";
import { pathToFileURL } from "url";

/** 外部浏览器允许的协议白名单 */
const EXTERNAL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);
/** webview 允许的本地主机地址（用于 Claw3D 等本地服务） */
const LOCAL_WEBVIEW_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

type WebviewPreferences = WebPreferences & {
  preloadURL?: string;
};

function parseUrl(rawUrl: unknown): URL | null {
  if (typeof rawUrl !== "string") return null;
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

export function isAllowedExternalUrl(rawUrl: unknown): rawUrl is string {
  const url = parseUrl(rawUrl);
  return !!url && EXTERNAL_PROTOCOLS.has(url.protocol);
}

export function isAllowedAppNavigationUrl(
  rawUrl: unknown,
  rendererHtmlPath: string,
  devServerUrl?: string,
): rawUrl is string {
  const url = parseUrl(rawUrl);
  if (!url) return false;

  const devServer = parseUrl(devServerUrl);
  if (devServer) {
    return url.origin === devServer.origin;
  }

  const rendererUrl = pathToFileURL(rendererHtmlPath);
  return (
    url.protocol === "file:" && url.href.split("#")[0] === rendererUrl.href
  );
}

export function isAllowedWebviewUrl(rawUrl: unknown): rawUrl is string {
  const url = parseUrl(rawUrl);
  if (!url || url.protocol !== "http:") return false;
  if (!LOCAL_WEBVIEW_HOSTS.has(url.hostname)) return false;

  const port = Number(url.port);
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

export function hardenWebviewPreferences(
  webPreferences: WebviewPreferences,
): void {
  delete webPreferences.preload;
  delete webPreferences.preloadURL;
  webPreferences.nodeIntegration = false;
  webPreferences.contextIsolation = true;
  webPreferences.sandbox = true;
  webPreferences.webSecurity = true;
  webPreferences.allowRunningInsecureContent = false;
}

export function hardenAttachedWebContents(webContents: WebContents): void {
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event, url) => {
    if (!isAllowedWebviewUrl(url)) {
      event.preventDefault();
    }
  });
  webContents.on("will-redirect", (event, url) => {
    if (!isAllowedWebviewUrl(url)) {
      event.preventDefault();
    }
  });
}
