/**
 * ============================================================================
 * soul.ts — Agent 人格文件（SOUL.md）读写
 * ============================================================================
 *
 * SOUL.md 定义了 agent 的行为风格、语气和角色设定。
 * 每个 profile 可以有独立的 SOUL.md，存储在 ~/.hermes/profiles/<name>/SOUL.md。
 *
 * 操作：read → write → reset（恢复为默认人格）
 * 默认人格：友好、知识渊博、乐于助人的 AI 助手。
 */

import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { profileHome, safeWriteFile } from "./utils";

/** 默认 SOUL.md 内容 — reset 操作的目标状态 */
const DEFAULT_SOUL = `You are Hermes, a helpful AI assistant. You are friendly, knowledgeable, and always eager to help.

You communicate clearly and concisely. When asked to perform tasks, you think step-by-step and explain your reasoning. You are honest about your limitations and ask for clarification when needed.

You strive to be helpful while being safe and responsible. You respect the user's privacy and handle sensitive information carefully.
`;

/** 读取指定 profile 的 SOUL.md */
export function readSoul(profile?: string): string {
  const soulFile = join(profileHome(profile), "SOUL.md");
  if (!existsSync(soulFile)) return "";

  try {
    return readFileSync(soulFile, "utf-8");
  } catch {
    return "";
  }
}

export function writeSoul(content: string, profile?: string): boolean {
  const soulFile = join(profileHome(profile), "SOUL.md");

  try {
    safeWriteFile(soulFile, content);
    return true;
  } catch {
    return false;
  }
}

/** 重置为默认人格 */
export function resetSoul(profile?: string): string {
  writeSoul(DEFAULT_SOUL, profile);
  return DEFAULT_SOUL;
}
