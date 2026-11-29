// USB HID keyboard usages used by QMK's basic KC_* keycodes.
const entries = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((letter, index) => [`Key${letter}`, index + 4, letter]),
  ...'1234567890'.split('').map((digit, index) => [`Digit${digit}`, index + 30, digit]),
  ['Enter', 40, 'Enter'], ['Escape', 41, 'Esc'], ['Backspace', 42, 'Backspace'],
  ['Tab', 43, 'Tab'], ['Space', 44, 'Space'], ['Minus', 45, '-'], ['Equal', 46, '='],
  ['BracketLeft', 47, '['], ['BracketRight', 48, ']'], ['Backslash', 49, '\\'],
  ['Semicolon', 51, ';'], ['Quote', 52, "'"], ['Backquote', 53, '`'],
  ['Comma', 54, ','], ['Period', 55, '.'], ['Slash', 56, '/'], ['CapsLock', 57, 'Caps Lock'],
  ...Array.from({ length: 12 }, (_, index) => [`F${index + 1}`, 58 + index, `F${index + 1}`]),
  ['PrintScreen', 70, 'Print Screen'], ['ScrollLock', 71, 'Scroll Lock'], ['Pause', 72, 'Pause'],
  ['Insert', 73, 'Insert'], ['Home', 74, 'Home'], ['PageUp', 75, 'Page Up'],
  ['Delete', 76, 'Delete'], ['End', 77, 'End'], ['PageDown', 78, 'Page Down'],
  ['ArrowRight', 79, '→'], ['ArrowLeft', 80, '←'], ['ArrowDown', 81, '↓'], ['ArrowUp', 82, '↑'],
  ['NumLock', 83, 'Num Lock'], ['NumpadDivide', 84, 'テンキー /'],
  ['NumpadMultiply', 85, 'テンキー *'], ['NumpadSubtract', 86, 'テンキー -'],
  ['NumpadAdd', 87, 'テンキー +'], ['NumpadEnter', 88, 'テンキー Enter'],
  ...'1234567890'.split('').map((digit, index) => [`Numpad${digit}`, digit === '0' ? 98 : 88 + Number(digit), `テンキー ${digit}`]),
  ['NumpadDecimal', 99, 'テンキー .'], ['IntlBackslash', 100, 'ろ'],
  ['ContextMenu', 101, 'メニュー'], ['NumpadEqual', 103, 'テンキー ='],
  ...Array.from({ length: 12 }, (_, index) => [`F${index + 13}`, 104 + index, `F${index + 13}`]),
  ['ControlLeft', 224, '左 Ctrl'], ['ShiftLeft', 225, '左 Shift'],
  ['AltLeft', 226, '左 Alt'], ['MetaLeft', 227, '左 Windows'],
  ['ControlRight', 228, '右 Ctrl'], ['ShiftRight', 229, '右 Shift'],
  ['AltRight', 230, '右 Alt'], ['MetaRight', 231, '右 Windows'],
];
const byCode = new Map(entries.map(([code, keycode]) => [code, keycode]));
const byKeycode = new Map(entries.map(([, keycode, label]) => [keycode, label]));
export function keycodeForCode(code) { return byCode.get(code) ?? null; }
export function isSelectableKeycode(keycode) { return byKeycode.has(keycode); }
export function keyLabel(keycode) {
  if (keycode === 0) return 'なし';
  return byKeycode.get(keycode) ?? `キーコード 0x${keycode.toString(16).toUpperCase().padStart(4, '0')}`;
}
