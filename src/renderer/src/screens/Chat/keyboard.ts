/**
 * keyboard.ts — IME（输入法）组合输入检测。
 *
 * 原理：在中文/日文/韩文输入法中，用户按下 Enter 键可能是在"确认候选词"而非"发送消息"。
 * 通过检测键盘事件的 isComposing 属性和 keyCode===229 来判断当前是否处于 IME 组合输入状态。
 */

interface ImeKeyEvent {
  keyCode?: number;
  nativeEvent: {
    isComposing?: boolean;
  };
}

export function isImeComposing(event: ImeKeyEvent): boolean {
  return Boolean(event.nativeEvent.isComposing || event.keyCode === 229);
}
