/**
 * ============================================================================
 * locale.ts — 主进程语言管理
 * ============================================================================
 *
 * 职责：
 * - 从 desktop.json 读取/写入用户选择的语言
 * - 与 shared/i18n 模块配合，管理应用级的语言切换
 *
 * 数据流：
 * 1. 模块加载时从 desktop.json 读取已保存的语言并应用到 shared/i18n
 * 2. 渲染进程通过 IPC (get-locale / set-locale) 调用这些函数
 * 3. 语言变更同步写入 desktop.json 持久化
 */

import {
  APP_LOCALES,
  DEFAULT_ACTIVE_LOCALE,
  getLocale as getSharedLocale,
  setLocale as setSharedLocale,
  type AppLocale,
} from "../shared/i18n";
import { readDesktopConfig, writeDesktopConfig } from "./config";

const DESKTOP_LOCALE_KEY = "locale";

/** 类型守卫：验证值是否为合法的 AppLocale */
function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === "string" && APP_LOCALES.includes(value as AppLocale);
}

/** 从 desktop.json 读取已保存的语言设置 */
function readSavedLocale(): AppLocale | undefined {
  const value = readDesktopConfig()[DESKTOP_LOCALE_KEY];
  return isAppLocale(value) ? value : undefined;
}

/** 将语言设置写入 desktop.json */
function writeSavedLocale(locale: AppLocale): void {
  const data = readDesktopConfig();
  data[DESKTOP_LOCALE_KEY] = locale;
  writeDesktopConfig(data);
}

// 模块加载时立即恢复已保存的语言设置
const savedLocale = readSavedLocale();
if (savedLocale) {
  setSharedLocale(savedLocale);
}

/**
 * 获取当前应用语言。
 * 优先级：desktop.json 已保存设置 > shared/i18n 当前值 > 默认值 (zh-CN)
 */
export function getAppLocale(): AppLocale {
  return readSavedLocale() || getSharedLocale() || DEFAULT_ACTIVE_LOCALE;
}

/**
 * 设置应用语言。
 * 同时更新 shared/i18n 模块和 desktop.json 持久化。
 */
export function setAppLocale(locale: AppLocale): AppLocale {
  const nextLocale = setSharedLocale(locale);
  writeSavedLocale(nextLocale);
  return nextLocale;
}
