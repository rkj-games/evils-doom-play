// Matches EdWebTouchMode in src/main.c.
export const TOUCH_MODE = { TOWN: 1, DUNGEON: 2, NAME: 3, SHOP: 4, VISIT: 5 };

const PUNCTUATION = {
  '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight',
  '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period',
  '/': 'Slash', ' ': 'Space',
};

const SHIFTED_PUNCTUATION = {
  '~': '`', '!': '1', '@': '2', '#': '3', '$': '4', '%': '5', '^': '6', '&': '7',
  '*': '8', '(': '9', ')': '0', '_': '-', '+': '=', '{': '[', '}': ']', '|': '\\',
  ':': ';', '"': "'", '<': ',', '>': '.', '?': '/',
};

export function bindTouchControls(controls, {sendKey, back}) {
  const coarse = matchMedia('(pointer: coarse)');
  const secondary = controls.querySelector('[data-secondary]');
  const town = controls.querySelector('[data-town]');
  const shop = controls.querySelector('[data-shop]');
  const dungeon = controls.querySelectorAll('[data-dungeon]');
  const name = controls.querySelector('[data-name]');
  const field = name.querySelector('input');
  let mode = -1;
  let armed = false;

  function arm(value) {
    armed = value;
    secondary.setAttribute('aria-pressed', String(value));
    secondary.textContent = value ? 'Tap target (right click)' : 'Right-click next tap';
  }

  function sync() {
    controls.hidden = !coarse.matches || mode < 0;
    town.hidden = mode !== TOUCH_MODE.TOWN && mode !== TOUCH_MODE.SHOP;
    shop.hidden = mode !== TOUCH_MODE.SHOP;
    for (const group of dungeon) group.hidden = mode !== TOUCH_MODE.DUNGEON;
    const wasEditing = !name.hidden;
    name.hidden = controls.hidden || mode !== TOUCH_MODE.NAME;
    if (!wasEditing && !name.hidden) field.focus({preventScroll: true});
    if (name.hidden && wasEditing) {
      field.blur();
      field.value = '';
    }
  }

  coarse.addEventListener('change', () => {
    arm(false);
    sync();
  });
  controls.addEventListener('click', (ev) => {
    const button = ev.target.closest('button');
    if (controls.hidden || !button) return;
    if (button === secondary) arm(!armed);
    else if ('back' in button.dataset) {
      arm(false);
      if (mode === TOUCH_MODE.NAME || mode === TOUCH_MODE.VISIT) sendKey('Escape');
      else back();
    } else if (button.dataset.key) {
      sendKey(button.dataset.key);
    }
  });

  // Mobile IMEs may emit Unidentified key events. Read their committed text,
  // then let the native slot editor apply its own character and length rules.
  function commitText() {
    if (name.hidden) return;
    for (const char of field.value) {
      const base = SHIFTED_PUNCTUATION[char] || char;
      const code = /^[a-z]$/i.test(base) ? 'Key' + base.toUpperCase()
        : /^[0-9]$/.test(base) ? 'Digit' + base : PUNCTUATION[base];
      if (code) sendKey(code, base, base !== char || /^[A-Z]$/.test(char));
    }
    field.value = '';
  }

  field.addEventListener('input', (ev) => {
    if (!ev.isComposing) commitText();
  });
  field.addEventListener('compositionend', commitText);
  field.addEventListener('beforeinput', (ev) => {
    if (ev.inputType !== 'deleteContentBackward' || ev.isComposing || name.hidden) return;
    ev.preventDefault();
    sendKey('Backspace');
  });
  field.addEventListener('keydown', (ev) => {
    if (ev.isComposing || !['Enter', 'Backspace', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    ev.preventDefault();
    sendKey(ev.key);
  });

  return {
    setMode(next) {
      if (mode === next) return;
      mode = next;
      arm(false);
      sync();
    },
    takeButton() {
      if (!armed || controls.hidden) return 1;
      arm(false);
      return 3;
    },
  };
}
