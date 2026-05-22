/**
 * ============================================================================
 * askpass.ts — SSH Askpass 预加载入口
 * ============================================================================
 *
 * 这是一个独立的 preload 入口（在 electron.vite.config.ts 中注册）。
 * 用于 SSH askpass 对话框窗口：接收用户输入的密码，通过 IPC 发送到主进程。
 */

import { ipcRenderer } from "electron";
import { ASKPASS_SUBMIT_CHANNEL } from "../shared/askpass";

function submit(value: string | null): void {
  ipcRenderer.send(ASKPASS_SUBMIT_CHANNEL, value);
}

window.addEventListener("DOMContentLoaded", () => {
  const passwordInput = document.getElementById(
    "pw",
  ) as HTMLInputElement | null;
  const okButton = document.getElementById("ok");
  const cancelButton = document.getElementById("cancel");

  if (!passwordInput || !okButton || !cancelButton) {
    submit(null);
    return;
  }

  okButton.addEventListener("click", () => submit(passwordInput.value));
  cancelButton.addEventListener("click", () => submit(null));
  passwordInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") submit(passwordInput.value);
    if (event.key === "Escape") submit(null);
  });
  passwordInput.focus();
});
