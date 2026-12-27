import {bindTouchControls, TOUCH_MODE} from './touch-controls.mjs';
import {FrameClock, SoundQueue} from './playback.mjs';
import {createLifecycle} from './lifecycle.mjs';

const GAME_ROOT = '/game';
const SAVE_ROOT = '/saves';
const LOGICAL_WIDTH = 640;
const LOGICAL_HEIGHT = 512;
const DISPLAY_ASPECT = 4 / 3;

const CODE_TO_SDL_SCANCODE = {
  KeyA: 4, KeyB: 5, KeyC: 6, KeyD: 7, KeyE: 8, KeyF: 9, KeyG: 10, KeyH: 11,
  KeyI: 12, KeyJ: 13, KeyK: 14, KeyL: 15, KeyM: 16, KeyN: 17, KeyO: 18, KeyP: 19,
  KeyQ: 20, KeyR: 21, KeyS: 22, KeyT: 23, KeyU: 24, KeyV: 25, KeyW: 26, KeyX: 27,
  KeyY: 28, KeyZ: 29,
  Digit1: 30, Digit2: 31, Digit3: 32, Digit4: 33, Digit5: 34,
  Digit6: 35, Digit7: 36, Digit8: 37, Digit9: 38, Digit0: 39,
  Enter: 40, Escape: 41, Backspace: 42, Tab: 43, Space: 44,
  Minus: 45, Equal: 46, BracketLeft: 47, BracketRight: 48, Backslash: 49,
  Semicolon: 51, Quote: 52, Backquote: 53, Comma: 54, Period: 55, Slash: 56,
  PageUp: 75, Delete: 76, PageDown: 78,
  ArrowRight: 79, ArrowLeft: 80, ArrowDown: 81, ArrowUp: 82,
  NumpadEnter: 88, IntlBackslash: 100, ShiftLeft: 225, ShiftRight: 229,
};

function domEventToSdlSym(ev) {
  switch (ev.code) {
    case 'Enter': return 0x0d;
    case 'NumpadEnter': return 0x40000058;
    case 'Escape': return 0x1b;
    case 'Tab': return 0x09;
    case 'Space': return 0x20;
    case 'PageUp': return 0x4000004b;
    case 'PageDown': return 0x4000004e;
    case 'ArrowRight': return 0x4000004f;
    case 'ArrowLeft': return 0x40000050;
    case 'ArrowDown': return 0x40000051;
    case 'ArrowUp': return 0x40000052;
    case 'Numpad4': return 0x4000005c;
    case 'Numpad5': return 0x4000005d;
    case 'Numpad6': return 0x4000005e;
    case 'Numpad7': return 0x4000005f;
    case 'Numpad8': return 0x40000060;
    case 'Numpad9': return 0x40000061;
    case 'Minus': return 0x2d;
    case 'Equal': return 0x3d;
    default:
      if (ev.key && ev.key.length === 1) return ev.key.toLowerCase().charCodeAt(0);
      return 0;
  }
}

const el = {
  stage: document.querySelector('.stage'),
  frame: document.querySelector('.screen-frame'),
  canvas: document.querySelector('#screen'),
  loading: document.querySelector('#loading'),
  error: document.querySelector('#error'),
  localSetup: document.querySelector('#local-setup'),
  localStatus: document.querySelector('#local-status'),
  dirInput: document.querySelector('#dir-input'),
  lhaInput: document.querySelector('#lha-input'),
  localStartBtn: document.querySelector('#local-start-btn'),
  localClearBtn: document.querySelector('#local-clear-btn'),
  recoveryStatus: document.querySelector('#recovery-status'),
  saveStatus: document.querySelector('#save-status'),
};

const ctx = el.canvas.getContext('2d', {alpha: false, desynchronized: true});
let imageData = new ImageData(LOGICAL_WIDTH, LOGICAL_HEIGHT);

let runtime = null;
let ready = false;
let terminal = false;
let inputSuppressed = false;
let suspended = false;
let animation = 0;
let audio = null;
let audioInit = null;
let lastSaveGen = 0;
let savingPromise = Promise.resolve();
const frameClock = new FrameClock();

// A complete touch click must reach at least one native field, even when
// pointerdown and pointerup arrive in the same browser frame.
let touchClick = null;
function releaseTouchClick() {
  if (!touchClick) return;
  const {button, x, y, down} = touchClick;
  touchClick = null;
  if (down) runtime._ed_web_mouse_button(button, 0, x, y);
}

function beginTouchClick(button, x, y, pointerId = null) {
  if (!ready || terminal || inputSuppressed || touchClick) return;
  const dungeon = runtime._ed_web_touch_mode?.() === TOUCH_MODE.DUNGEON;
  touchClick = {button, x, y, pointerId, released: pointerId === null, stepped: false, down: !dungeon};
  // The dungeon samples hit regions at the position from its previous field.
  if (dungeon) runtime._ed_web_mouse_move(x, y);
  else runtime._ed_web_mouse_button(button, 1, x, y);
}

const touchControls = bindTouchControls(document.querySelector('#touch-controls'), {
  sendKey(code, key = '', shift = false) {
    if (!ready || terminal || inputSuppressed) return;
    const scancode = CODE_TO_SDL_SCANCODE[code];
    const sym = domEventToSdlSym({code, key: key || (code.startsWith('Key') ? code.slice(3) : '')});
    if (shift) runtime._ed_web_key(0, 225, 0x0003, 1);
    runtime._ed_web_key(sym, scancode, shift ? 0x0003 : 0, 1);
    runtime._ed_web_key(sym, scancode, shift ? 0x0003 : 0, 0);
    if (shift) runtime._ed_web_key(0, 225, 0, 0);
  },
  back() {
    if (runtime?._ed_web_touch_mode?.() === TOUCH_MODE.DUNGEON) {
      // Right-click empty space in the dungeon viewport to dismiss a panel.
      beginTouchClick(3, 480, 36);
    } else {
      beginTouchClick(3, 0, 0);
    }
  },
});

function fitStage() {
  if (!el.stage || !el.frame) return;
  const style = getComputedStyle(el.stage);
  const availW = Math.max(240, el.stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
  const availH = Math.max(180, el.stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom));
  let w = availW;
  let h = w / DISPLAY_ASPECT;
  if (h > availH) {
    h = availH;
    w = h * DISPLAY_ASPECT;
  }
  el.frame.style.setProperty('--screen-width', `${Math.floor(w)}px`);
  el.frame.style.setProperty('--screen-height', `${Math.floor(h)}px`);
}

if (typeof ResizeObserver === 'function') {
  new ResizeObserver(fitStage).observe(el.stage);
}
window.addEventListener('resize', fitStage);
fitStage();

function mkdirp(fs, path) {
  const parts = path.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += '/' + part;
    try { fs.mkdir(cur); } catch {}
  }
}

function syncIdb(fs, populate) {
  return new Promise((resolve, reject) => {
    fs.syncfs(populate, (err) => (err ? reject(err) : resolve()));
  });
}

function setSaveStatus(text) {
  if (el.saveStatus) el.saveStatus.textContent = text;
}

function clearSavedStatus(text) {
  setTimeout(() => {
    if (el.saveStatus.textContent === text) setSaveStatus('');
  }, 2500);
}

createLifecycle({
    releaseInputs() {
      try { releaseTouchClick(); runtime?._ed_web_release_inputs?.(); } catch {}
    },
    setInputSuppressed(value) {
      inputSuppressed = Boolean(value);
      if (inputSuppressed) {
        try { releaseTouchClick(); runtime?._ed_web_release_inputs?.(); } catch {}
      }
    },
    onSuspend() {
      suspended = true;
      cancelAnimationFrame(animation);
      frameClock.reset();
      try { releaseTouchClick(); runtime?._ed_web_release_inputs?.(); } catch {}
      try { audio?.mute(true); } catch {}
    },
    onResume() {
      suspended = false;
      frameClock.reset();
      try { audio?.mute(false); } catch {}
      if (ready && !terminal && !document.hidden) {
        cancelAnimationFrame(animation);
        animation = requestAnimationFrame(tick);
      }
    },
});

function showFatalError(code, error, message) {
  if (terminal) return;
  terminal = true;
  ready = false;
  cancelAnimationFrame(animation);
  try { audio?.mute(true); } catch {}
  try { releaseTouchClick(); runtime?._ed_web_release_inputs?.(); } catch {}
  touchControls.setMode(-1);
  console.error(code, error);
  el.loading.hidden = true;
  el.localSetup.hidden = true;
  el.error.textContent = message || 'Evil\u2019s Doom stopped. Reload the page to continue. Your local saved slots remain intact.';
  el.error.hidden = false;
}

async function startAudio() {
  if (terminal || suspended) return null;
  if (audio) {
    if (audio.context.state === 'suspended') await audio.context.resume();
    return audio;
  }
  if (!audioInit) {
    audioInit = (async () => {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Web Audio unavailable');
      const audioContext = new AudioContextClass({sampleRate: 48000, latencyHint: 'interactive'});
      try {
        await audioContext.resume();
      } catch (err) {
        await audioContext.close();
        throw err;
      }
      if (terminal) {
        await audioContext.close();
        return null;
      }
      audio = new SoundQueue(audioContext);
      if (suspended || document.hidden) audio.mute(true);
      return audio;
    })().catch((err) => {
      audioInit = null;
      throw err;
    });
  }
  return audioInit;
}

function unlockAudio() {
  if (terminal || suspended || audio?.context.state === 'running') return;
  startAudio().catch(() => {});
}
document.addEventListener('pointerdown', unlockAudio, {capture: true});
document.addEventListener('keydown', unlockAudio, {capture: true});

function canvasCoords(ev) {
  const rect = el.canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(el.canvas.width - 1, Math.floor(((ev.clientX - rect.left) / rect.width) * el.canvas.width)));
  const y = Math.max(0, Math.min(el.canvas.height - 1, Math.floor(((ev.clientY - rect.top) / rect.height) * el.canvas.height)));
  return [x, y];
}

function bindInputHandlers() {
  el.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
  el.canvas.addEventListener('pointermove', (ev) => {
    if (!ready || terminal || inputSuppressed) return;
    if (ev.pointerType === 'touch' && !ev.isPrimary) return;
    if (touchClick && !touchClick.down) return;
    const [x, y] = canvasCoords(ev);
    runtime._ed_web_mouse_move(x, y);
  });
  el.canvas.addEventListener('pointerdown', (ev) => {
    if (!ready || terminal || inputSuppressed) return;
    ev.preventDefault();
    el.canvas.focus({preventScroll: true});
    const [x, y] = canvasCoords(ev);
    if (ev.pointerType === 'touch') {
      if (ev.isPrimary && !touchClick) {
        el.canvas.setPointerCapture(ev.pointerId);
        beginTouchClick(touchControls.takeButton(), x, y, ev.pointerId);
        touchControls.setMode(runtime._ed_web_touch_mode?.() ?? -1);
      }
      return;
    }
    const btn = ev.button === 2 ? 3 : 1;
    runtime._ed_web_mouse_button(btn, 1, x, y);
  });
  window.addEventListener('pointerup', (ev) => {
    if (!ready || terminal) return;
    if (ev.pointerType === 'touch') {
      if (touchClick?.pointerId === ev.pointerId) {
        touchClick.released = true;
        if (touchClick.stepped) releaseTouchClick();
      }
      return;
    }
    const [x, y] = canvasCoords(ev);
    const btn = ev.button === 2 ? 3 : 1;
    runtime._ed_web_mouse_button(btn, 0, x, y);
  });

  el.canvas.addEventListener('lostpointercapture', (ev) => {
    if (touchClick?.pointerId === ev.pointerId && !touchClick.released) releaseTouchClick();
  });

  const handleKey = (down) => (ev) => {
    if (!ready || terminal || inputSuppressed) return;
    if (ev.target?.closest?.('.px-feedback, #touch-controls, input, textarea, select')) return;
    const scancode = CODE_TO_SDL_SCANCODE[ev.code] || 0;
    const sym = domEventToSdlSym(ev);
    if (!scancode && !sym) return;
    if (ev.code.startsWith('Arrow') || ev.code === 'Space' || ev.code === 'Backspace' || ev.code === 'Tab') {
      ev.preventDefault();
    }
    const mod = ev.shiftKey ? 0x0003 : 0;
    runtime._ed_web_key(sym, scancode, mod, down ? 1 : 0);
  };
  window.addEventListener('keydown', handleKey(true));
  window.addEventListener('keyup', handleKey(false));
}

function queueAudioField() {
  if (!audio || audio.muted) return;
  const frames = runtime._ed_web_audio_frames();
  const ptr = runtime._ed_web_audio_ptr();
  if (!frames || !ptr) return;
  const samples = runtime.HEAP16.subarray(ptr >> 1, (ptr >> 1) + frames * 2);
  audio.pushInt16(samples, frames);
}

function tick(now) {
  if (!ready || terminal || suspended || document.hidden) return;
  try {
    const frames = frameClock.advance(now);
    let running = 1;
    let stepped = false;
    for (let i = 0; i < frames && running; i++) {
      running = runtime._ed_web_step_frame();
      if (touchClick?.down) {
        touchClick.stepped = true;
        if (touchClick.released) releaseTouchClick();
      } else if (touchClick) {
        const {button, x, y} = touchClick;
        touchClick.down = true;
        runtime._ed_web_mouse_button(button, 1, x, y);
      }
      queueAudioField();
      stepped = true;
    }

    if (stepped) {
      const ptr = runtime._ed_web_framebuffer_ptr();
      if (ptr) {
        const w = el.canvas.width;
        const h = el.canvas.height;
        imageData.data.set(runtime.HEAPU8.subarray(ptr, ptr + w * h * 4));
        ctx.putImageData(imageData, 0, 0);
      }
      touchControls.setMode(runtime._ed_web_touch_mode?.() ?? -1);
      const gen = runtime._ed_web_save_generation();
      if (gen !== lastSaveGen) {
        lastSaveGen = gen;
          setSaveStatus('Saving locally…');
          savingPromise = savingPromise
            .then(() => syncIdb(runtime.FS, false))
            .then(() => {
              setSaveStatus('Saved locally.');

              clearSavedStatus('Saved locally.');
            })
            .catch((err) => {
              console.error('save.write', err);
              setSaveStatus('Local save could not be persisted.');
            });
      }
    }

    if (running) {
      animation = requestAnimationFrame(tick);
    } else {
      touchControls.setMode(-1);
      setSaveStatus('Session ended.');
    }
  } catch (error) {
    showFatalError('runtime.frame', error);
  }
}

function launchGame(mountArg) {
  const args = ['--game-dir', mountArg, '--web-loop'];
  const exitCode = runtime.callMain(args);
  if (exitCode !== 0) {
    throw new Error(`Native runtime exited with status ${exitCode}.`);
  }
  const w = runtime._ed_web_framebuffer_width();
  const h = runtime._ed_web_framebuffer_height();
  if (el.canvas.width !== w || el.canvas.height !== h) {
    el.canvas.width = w;
    el.canvas.height = h;
    imageData = new ImageData(w, h);
  }
  const ptr = runtime._ed_web_framebuffer_ptr();
  if (ptr) {
    imageData.data.set(runtime.HEAPU8.subarray(ptr, ptr + w * h * 4));
    ctx.putImageData(imageData, 0, 0);
  }
  lastSaveGen = runtime._ed_web_save_generation();
  el.loading.hidden = true;
  el.localSetup.hidden = true;
  ready = true;
  window.dispatchEvent(new Event('game-started'));
  touchControls.setMode(runtime._ed_web_touch_mode?.() ?? -1);

  fitStage();
  frameClock.reset();
  animation = requestAnimationFrame(tick);
}

function hasLocalGameData(fs) {
  try {
    return fs.readdir(GAME_ROOT).some((n) => n !== '.' && n !== '..');
  } catch {
    return false;
  }
}

function setupLocalPicker(fs) {
  const refresh = () => {
    const ok = hasLocalGameData(fs);
    el.localStartBtn.hidden = !ok;
    el.localClearBtn.hidden = !ok;
    el.localStatus.textContent = ok
      ? 'Local Evil\u2019s Doom data ready in IndexedDB.'
      : 'Select your Evil\u2019s Doom folder or .lha archive.';
  };
  const importFiles = async (fileList) => {
    if (!fileList || !fileList.length) return;
    el.localStatus.textContent = `Importing ${fileList.length} file(s)…`;
    for (const file of fileList) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const rel = (file.webkitRelativePath || file.name).replace(/^[^/]+\//, '');
      const dst = `${GAME_ROOT}/${rel}`;
      const slash = dst.lastIndexOf('/');
      if (slash > 0) mkdirp(fs, dst.slice(0, slash));
      fs.writeFile(dst, buf);
    }
    await syncIdb(fs, false);
    refresh();
  };
  el.dirInput.addEventListener('change', (e) => void importFiles(e.target.files));
  el.lhaInput.addEventListener('change', (e) => void importFiles(e.target.files));
  el.localStartBtn.addEventListener('click', () => {
    try {
      const top = fs.readdir(GAME_ROOT).filter((n) => n !== '.' && n !== '..');
      const mountArg = (top.length === 1 && /\.(lha|lzh)$/i.test(top[0])) ? `${GAME_ROOT}/${top[0]}` : GAME_ROOT;
      launchGame(mountArg);
    } catch (err) {
      showFatalError('runtime.native', err);
    }
  });
  el.localClearBtn.addEventListener('click', async () => {
    const wipe = (p) => {
      for (const n of fs.readdir(p)) {
        if (n === '.' || n === '..') continue;
        const full = `${p}/${n}`;
        const st = fs.stat(full);
        if (fs.isDir(st.mode)) { wipe(full); fs.rmdir(full); }
        else fs.unlink(full);
      }
    };
    wipe(GAME_ROOT);
    await syncIdb(fs, false);
    refresh();
  });
  el.loading.hidden = true;
  el.localSetup.hidden = false;
  refresh();
}

async function boot() {
  bindInputHandlers();
  let factory;
  try {
    const mod = await import('./evils_doom.js');
    factory = mod.default;
    if (typeof factory !== 'function') throw new Error('WASM runtime factory missing.');
  } catch (err) {
    showFatalError('bootstrap.import', err, 'Evil\u2019s Doom runtime could not be loaded. Reload to try again.');
    return;
  }

  try {
    runtime = await factory({
      noInitialRun: true,
      locateFile: (file) => `./${file}`,
      onAbort: (reason) => {
        showFatalError('runtime.abort', new Error(String(reason || 'WASM abort')));
      },
    });
    mkdirp(runtime.FS, GAME_ROOT);
    mkdirp(runtime.FS, SAVE_ROOT);
    runtime.FS.mount(runtime.IDBFS, {}, SAVE_ROOT);
    runtime.FS.mount(runtime.IDBFS, {}, GAME_ROOT);
    await syncIdb(runtime.FS, true);
  } catch (err) {
    showFatalError('runtime.native', err);
    return;
  }

  setupLocalPicker(runtime.FS);
}

void boot();
