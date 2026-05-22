/**
 * ============================================================================
 * yaml-path.ts — 缩进感知的 YAML 路径解析器
 * ============================================================================
 *
 * 职责：给定 YAML 文档内容和点号分隔的键路径（如 "memory.provider"），
 * 返回对应的叶节点标量值（字符串），找不到则返回 null。
 *
 * 设计约束：
 * 刻意保持轻量，避免引入 js-yaml 等外部依赖到主进程 bundle 中。
 * Hermes 的 config.yaml 是简单结构（键值对 + 缩进嵌套），没有 YAML 锚点、
 * 合并键、多行标量等高级特性，这个小解析器完全够用。
 *
 * 支持的边界情况：
 * - 2 空格或多于 2 空格的缩进（Hermes 目前固定使用 2 空格）
 * - 内联空 map：  `providers: {}` → 返回 "{}"
 * - 内联空 list：  `disabled_toolsets: []` → 返回 "[]"
 * - 单/双引号标量：`provider: 'honcho'` → 返回 "honcho"
 * - 行尾注释：      `model: gpt-4  # 默认模型` → 返回 "gpt-4"
 *
 * 不支持的边界情况（回退到 null）：
 * - 块标量（| 和 > 语法）
 * - 流式映射带内容（{a: 1, b: 2}）
 * - 带 - 前缀的 YAML 列表项
 *
 * 编程思路：使用栈结构追踪缩进级别和键路径的匹配状态。
 * 如果未来需要完整的 YAML 语义，只需替换调用实现，getYamlPath 的公共契约不变。
 */

function stripQuotes(s: string): string {
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' || first === "'") && first === last) {
      return s.slice(1, -1);
    }
  }
  return s;
}

function parseScalar(remainderAfterColon: string): string | null {
  // 去除行尾 # 注释，但不影响引号内的 # 字符。
  // 简化的处理：
  // - 值以引号开头 → 找到匹配的闭合引号，忽略其后的所有内容
  // - 值不以引号开头 → 在第一个 ` #` 处截断
  let value = remainderAfterColon.trimStart();
  if (value === "") {
    // `key:` 后无内联值 → 值是子级 map，不属于 getter 的返回值
    return null;
  }
  if (value.startsWith('"') || value.startsWith("'")) {
    const quote = value[0];
    const end = value.indexOf(quote, 1);
    if (end > 0) value = value.slice(1, end);
    else value = value.slice(1); // 引号未闭合 — 尽力而为
  } else {
    const commentIdx = value.search(/\s+#/);
    if (commentIdx >= 0) value = value.slice(0, commentIdx);
  }
  return value.trim();
}

/**
 * 核心解析函数。
 *
 * 算法原理（栈式追踪）：
 * 1. 将点号键路径拆分为 parts 数组（如 ["memory", "provider"]）
 * 2. 逐行扫描 YAML 文档
 * 3. 维护一个栈 [(indent, key), ...]，追踪当前所处的嵌套路径
 *    - 行缩进 > 栈顶缩进 → 进入子级（push）
 *    - 行缩进 <= 栈顶缩进 → 退回到同级或父级（pop）
 * 4. 键名与当前 parts[pathIdx] 匹配时：
 *    - 如果是最后一个 part（叶节点）→ 返回 parseScalar
 *    - 如果是中间 part → push 到栈，继续扫描子级
 * 5. 如果扫描完所有行仍未找到 → 返回 null
 *
 * 缩进弹出逻辑：
 * 当遇到缩进 <= 栈顶缩进的行时，弹出栈中所有缩进 >= 当前行缩进的帧。
 * 这意味着当前行是某个祖先级别的兄弟节点，而非子节点。
 */
export function getYamlPath(content: string, dottedKey: string): string | null {
  const parts = dottedKey.split(".").filter(Boolean);
  if (parts.length === 0) return null;

  const lines = content.split(/\r?\n/);
  // 栈：追踪当前遍历到的父级路径 [(indent, key), ...]
  const stack: { indent: number; key: string }[] = [];
  let pathIdx = 0; // 当前正在 parts 中匹配的位置

  for (const raw of lines) {
    const trimmed = raw.trimStart();
    if (!trimmed || trimmed.startsWith("#")) continue; // 跳过空行和注释

    const indent = raw.length - trimmed.length;
    // 弹出栈中缩进 >= 当前行缩进的帧（这些是兄弟节点或表亲，非父节点）
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    // 如果栈深度与 pathIdx 不一致，说明点号路径断裂
    // （我们走过了预期的深度却没有找到对应键），重置 pathIdx
    pathIdx = stack.length;

    const colon = trimmed.indexOf(":");
    if (colon < 0) continue;
    const rawKey = trimmed.slice(0, colon).trim();
    if (!rawKey) continue;
    // 去除可能存在的引号包裹，Hermes 配置中不用引号键，但防御性处理
    const key = stripQuotes(rawKey);
    const remainder = trimmed.slice(colon + 1);

    if (pathIdx < parts.length && key === parts[pathIdx]) {
      const isLeaf = pathIdx === parts.length - 1;
      if (isLeaf) {
        return parseScalar(remainder); // 找到叶节点值
      }
      // 中间键 — 推入栈，继续在子级行中查找下一个 part
      stack.push({ indent, key });
      pathIdx = stack.length;
    }
  }
  return null; // 遍历完所有行未找到
}
