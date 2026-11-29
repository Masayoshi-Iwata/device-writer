// QMK basic USB keyboard usages mapped to KeyboardEvent.code (layout independent).
const codes = new Map();
for (let i = 0; i < 26; i++) codes.set(4 + i, `Key${String.fromCharCode(65 + i)}`);
for (let i = 0; i < 9; i++) codes.set(30 + i, `Digit${i + 1}`);
codes.set(39, 'Digit0');
const ordinary = ['Enter', 'Escape', 'Backspace', 'Tab', 'Space', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'IntlHash', 'Semicolon', 'Quote', 'Backquote', 'Comma', 'Period', 'Slash', 'CapsLock'];
ordinary.forEach((code, i) => codes.set(40 + i, code));
for (let i = 0; i < 12; i++) codes.set(58 + i, `F${i + 1}`);
['PrintScreen', 'ScrollLock', 'Pause', 'Insert', 'Home', 'PageUp', 'Delete', 'End', 'PageDown', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].forEach((code, i) => codes.set(70 + i, code));
['ControlLeft', 'ShiftLeft', 'AltLeft', 'MetaLeft', 'ControlRight', 'ShiftRight', 'AltRight', 'MetaRight'].forEach((code, i) => codes.set(224 + i, code));

export function keyboardTestMapping(keys) {
  const base = keys.slice(0, 8).map(key => codes.get(key));
  // A shared key or a layer/macro action cannot identify one physical control.
  return base.map(code => code && base.filter(other => other === code).length === 1 ? code : null);
}

export function keyboardTestPosition(mapping, held) {
  const active = index => mapping[index] && held.has(mapping[index]) ? 1 : 0;
  const x = active(3) - active(1), y = active(2) - active(0);
  const length = Math.max(1, Math.hypot(x, y));
  return { x: x / length, y: y / length };
}
