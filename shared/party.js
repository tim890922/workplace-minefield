/*
 * 派對遊戲共用工具（window.Party）
 * 用 classic script 載入（不是 ES module），直接用 file:// 打開也能跑。
 */
(() => {
  'use strict';

  const SOUND_PREF_KEY = 'workplace-minefield:sound'; // 所有遊戲共用一個音效開關

  /* =========================================================
   * localStorage 包一層：無痕模式或被封鎖時不會報錯
   * ========================================================= */
  const store = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* 存不了就算了 */
      }
    },
    remove(key) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* 忽略 */
      }
    },
    getJSON(key, fallback = null) {
      const raw = store.get(key);
      if (raw == null) return fallback;
      try {
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    setJSON(key, value) {
      store.set(key, JSON.stringify(value));
    },
  };

  /* =========================================================
   * 亂數
   * ========================================================= */
  // 0 ~ max-1 的均勻亂數（用拒絕取樣避免取餘數造成的偏差）
  function randomInt(max) {
    if (window.crypto && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / max) * max;
      do {
        crypto.getRandomValues(buf);
      } while (buf[0] >= limit);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  }

  const pickOne = (list) => list[randomInt(list.length)];

  // Fisher–Yates，回傳新陣列
  function shuffle(list) {
    const out = list.slice();
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /* =========================================================
   * 動畫
   * ========================================================= */
  // 重播一次性的 CSS 動畫（shake、flash、pop…）
  function replayAnimation(el, className) {
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth; // 強制 reflow，動畫才會重新開始
    el.classList.add(className);
    const onEnd = (event) => {
      if (event.target !== el) return; // 忽略子元素冒泡上來的 animationend
      el.classList.remove(className);
      el.removeEventListener('animationend', onEnd);
    };
    el.addEventListener('animationend', onEnd);
  }

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const escapeHTML = (text) =>
    String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  /* =========================================================
   * 圖示（Lucide；CDN 載不到時退回 emoji）
   * ========================================================= */
  const ICON_FALLBACK = {
    'alarm-clock': '⏰',
    coffee: '☕',
    angry: '🤬',
    bomb: '💣',
    siren: '🚨',
    'rotate-ccw': '🔄',
    'volume-2': '🔊',
    'volume-x': '🔇',
    minus: '➖',
    plus: '➕',
    'chevron-left': '◀',
    house: '🏠',
    menu: '☰',
    x: '✖',
    dices: '🎲',
    beer: '🍺',
    trophy: '🏆',
    'trash-2': '🗑️',
    'user-plus': '➕',
    'refresh-cw': '🔄',
    check: '✅',
    'shield-check': '🛡️',
    play: '▶',
    settings: '⚙️',
    'log-out': '🚪',
  };

  const toPascalCase = (name) => name.replace(/(^|-)(\w)/g, (_, __, ch) => ch.toUpperCase());

  // fallbackSize：Lucide 不在時 emoji 的大小（icon-lg / icon-md / icon-sm）
  function icon(name, className = '', fallbackSize = '') {
    const node = window.lucide && lucide.icons && lucide.icons[toPascalCase(name)];
    if (!node) {
      return `<span class="icon-fallback ${fallbackSize} ${className}" aria-hidden="true">${ICON_FALLBACK[name] || '•'}</span>`;
    }
    const svg = lucide.createElement(node);
    svg.setAttribute('class', `lucide lucide-${name} ${className}`);
    svg.setAttribute('aria-hidden', 'true');
    return svg.outerHTML;
  }

  // 把 HTML 裡的 <span data-icon="..."> 佔位換成真正的圖示
  function mountIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      el.outerHTML = icon(el.dataset.icon, el.dataset.iconClass || '');
    });
  }

  function addIconFallbacks(map) {
    Object.assign(ICON_FALLBACK, map);
  }

  /* =========================================================
   * 音效（Web Audio API 即時合成，不需要任何音檔）
   * ========================================================= */
  const sound = (() => {
    let ctx = null;
    let enabled = store.get(SOUND_PREF_KEY) !== 'off';

    // 手機瀏覽器要求在使用者點擊時才能啟動 AudioContext
    function getContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!ctx) ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    /**
     * 播放單一音。
     * envelope = 'pluck'：瞬間起音後快速衰減（叮）
     * envelope = 'beep' ：維持音量再收尾（嗶）
     */
    function tone(ac, { freq, type = 'sine', at = 0, duration = 0.2, volume = 0.2, envelope = 'pluck', slideTo }) {
      const t0 = ac.currentTime + at;
      const osc = ac.createOscillator();
      const gain = ac.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + duration);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.008);
      if (envelope === 'beep') gain.gain.setValueAtTime(volume, t0 + duration - 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.05);
    }

    function play(notes) {
      if (!enabled) return;
      const ac = getContext();
      if (!ac) return;
      notes.forEach((note) => tone(ac, note));
    }

    return {
      unlock() {
        if (enabled) getContext();
      },

      // 叮：高音正弦波 + 泛音，清脆短促
      ding() {
        play([
          { freq: 1760, duration: 0.55, volume: 0.28 },
          { freq: 2637, duration: 0.3, volume: 0.1 },
          { freq: 3520, duration: 0.15, volume: 0.05 },
        ]);
      },

      // 嗶嗶嗶：低音方波 + 微失諧鋸齒波，聽起來像警報
      alarm() {
        play(
          [0, 0.26, 0.52].flatMap((at) => [
            { freq: 240, type: 'square', at, duration: 0.2, volume: 0.22, envelope: 'beep' },
            { freq: 254, type: 'sawtooth', at, duration: 0.2, volume: 0.12, envelope: 'beep' },
          ])
        );
      },

      // 噠：轉盤經過一格、棋子走一格
      tick() {
        play([{ freq: 1250, type: 'triangle', duration: 0.045, volume: 0.16 }]);
      },

      // 骰子在桌上滾：一串短促的低噪音
      dice() {
        play(
          [0, 0.06, 0.13, 0.21, 0.3].map((at, i) => ({
            freq: 320 + i * 55, type: 'square', at, duration: 0.04, volume: 0.07,
          }))
        );
      },

      // 叮叮：買地、領錢
      coin() {
        play([
          { freq: 988, duration: 0.12, volume: 0.2 },
          { freq: 1319, at: 0.09, duration: 0.35, volume: 0.22 },
        ]);
      },

      // 噹噹噹～：抽卡、公布結果
      fanfare() {
        play(
          [523, 659, 784, 1047].map((freq, i) => ({
            freq, type: 'triangle', at: i * 0.09, duration: i === 3 ? 0.45 : 0.14, volume: 0.18,
          }))
        );
      },

      // 咻～下滑：倒楣事件
      womp() {
        play([
          { freq: 420, type: 'sawtooth', duration: 0.28, volume: 0.1, slideTo: 300 },
          { freq: 300, type: 'sawtooth', at: 0.3, duration: 0.5, volume: 0.1, slideTo: 160 },
        ]);
      },

      get enabled() {
        return enabled;
      },
      set enabled(on) {
        enabled = on;
        store.set(SOUND_PREF_KEY, on ? 'on' : 'off');
      },
    };
  })();

  /* =========================================================
   * 音效開關按鈕：傳入 <button>，自動畫圖示與切換
   * ========================================================= */
  // 同一頁可能有好幾顆（設定頁、遊戲頁各一顆），切換時全部一起更新
  const soundButtons = [];
  function renderSoundButtons() {
    const on = sound.enabled;
    soundButtons.forEach((btn) => {
      btn.innerHTML = icon(on ? 'volume-2' : 'volume-x', 'h-5 w-5');
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? '關閉音效' : '開啟音效');
      btn.title = on ? '音效：開' : '音效：關';
    });
  }

  function bindSoundToggle(btn) {
    if (!btn) return;
    soundButtons.push(btn);
    btn.addEventListener('click', () => {
      sound.enabled = !sound.enabled;
      renderSoundButtons();
      if (sound.enabled) sound.ding(); // 打開時試聽一下
    });
    renderSoundButtons();
  }

  /* =========================================================
   * 震動 & 螢幕常亮
   * ========================================================= */
  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch {
      /* iOS Safari 不支援震動，忽略 */
    }
  }

  // 手機平放在桌上玩，避免螢幕自動熄滅（支援 Screen Wake Lock 的瀏覽器才有效）
  let wakeLock = null;
  let wakeLockPending = false;
  let wakeLockWanted = false;
  async function keepScreenAwake() {
    wakeLockWanted = true;
    if (!('wakeLock' in navigator) || wakeLock || wakeLockPending) return;
    wakeLockPending = true;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    } catch {
      /* 不支援或被拒絕就算了 */
    } finally {
      wakeLockPending = false;
    }
  }

  // 切回前景時，重新要求螢幕常亮（切到背景時系統會自動釋放）
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && wakeLockWanted) keepScreenAwake();
  });

  window.Party = {
    store,
    randomInt,
    pickOne,
    shuffle,
    replayAnimation,
    wait,
    escapeHTML,
    icon,
    mountIcons,
    addIconFallbacks,
    sound,
    bindSoundToggle,
    vibrate,
    keepScreenAwake,
  };
})();
