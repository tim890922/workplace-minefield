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

  /* =========================================================
   * 以下是給新遊戲用的共用元件（舊的三款各自有自己的版本）
   * 顏色主題用 CSS 變數：--party-accent、--party-accent-ink、--party-sheet-bg
   * ========================================================= */
  const COLORS = ['#ef4444', '#38bdf8', '#f59e0b', '#10b981', '#a78bfa', '#f472b6', '#fb923c', '#a3e635', '#22d3ee', '#e879f9', '#facc15', '#94a3b8'];

  // 動態建立一次性的 DOM（第一次用到才插進 <body>）
  function ensureElement(id, html) {
    let el = document.getElementById(id);
    if (!el) {
      const wrap = document.createElement('div');
      wrap.innerHTML = html.trim();
      el = wrap.firstElementChild;
      document.body.appendChild(el);
    }
    return el;
  }

  /* ---------- 底部彈出卡片 ---------- */
  const SHEET_ACTIONS = {
    primary: 'party-btn-primary',
    danger: 'bg-red-500 text-white',
    good: 'bg-emerald-500 text-white',
    info: 'bg-sky-500 text-white',
    secondary: 'border border-white/15 bg-white/5 text-gray-100',
  };
  let sheetResolve = null;

  /**
   * 顯示底部彈出卡片，回傳使用者按的按鈕 value。
   * actions: [{ label, value, variant, disabled, span, color }]
   *   variant：primary（遊戲主題色）/ danger / good / info / secondary
   *   color  ：自訂顏色（例如玩家顏色），會蓋過 variant
   *   span   ：在兩欄排版時佔滿整列
   */
  function sheet({ html = '', actions, columns = 1, dismissible = false } = {}) {
    const root = ensureElement(
      'party-sheet',
      `<div id="party-sheet" class="fixed inset-0 z-40 hidden" role="dialog" aria-modal="true">
        <div data-backdrop class="fade-in absolute inset-0 bg-black/65"></div>
        <div data-panel class="party-sheet-panel absolute inset-x-0 bottom-0 mx-auto max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-white/10 px-5 pt-5 text-gray-100 shadow-2xl"></div>
      </div>`
    );
    const panel = root.querySelector('[data-panel]');
    const backdrop = root.querySelector('[data-backdrop]');
    const list = actions || [{ label: '好', value: true, variant: 'primary' }];

    const buttons = list
      .map((a, i) => {
        const style = a.color ? `style="background:${a.color}2e;border:2px solid ${a.color};color:#fff"` : '';
        const cls = a.color ? '' : SHEET_ACTIONS[a.variant || 'secondary'];
        return `<button type="button" data-action="${i}" ${a.disabled ? 'disabled' : ''} ${style}
          class="${a.span ? 'col-span-full' : ''} w-full rounded-2xl px-4 py-3.5 text-base font-black shadow-lg shadow-black/30 transition enabled:active:scale-95 disabled:opacity-35 ${cls}">${a.label}</button>`;
      })
      .join('');
    // 前一張還開著就先收掉（回傳 null），再畫新的
    if (sheetResolve) sheetResolve(null);

    panel.innerHTML = `${html}<div class="mt-5 grid gap-2.5 ${columns === 2 ? 'grid-cols-2' : 'grid-cols-1'}">${buttons}</div>`;
    root.classList.remove('hidden');
    replayAnimation(panel, 'sheet-up');

    return new Promise((resolve) => {
      const close = (value) => {
        if (sheetResolve !== finish) return;
        sheetResolve = null;
        root.classList.add('hidden');
        panel.innerHTML = '';
        resolve(value);
      };
      const finish = (value) => close(value);
      sheetResolve = finish;
      panel.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          sound.unlock();
          close(list[Number(btn.dataset.action)].value);
        });
      });
      backdrop.onclick = dismissible ? () => close(null) : null;
    });
  }

  const isSheetOpen = () => {
    const root = document.getElementById('party-sheet');
    return !!root && !root.classList.contains('hidden');
  };

  /* ---------- 喝酒特效：警報、震動、紅光、畫面晃動 ---------- */
  function drinkAlert(shakeTarget) {
    const flash = ensureElement('party-flash', '<div id="party-flash" class="pointer-events-none fixed inset-0 z-50 bg-red-600 opacity-0" aria-hidden="true"></div>');
    sound.alarm();
    vibrate([400, 120, 400]);
    replayAnimation(flash, 'flash');
    replayAnimation(shakeTarget || document.querySelector('[data-shake]') || document.body, 'shake');
  }

  /* ---------- 18 禁確認 ---------- */
  function adultGate() {
    return sheet({
      html: `
        <div class="text-center">
          <p class="text-5xl" aria-hidden="true">🔞</p>
          <h2 class="mt-2 text-2xl font-black">18 禁題庫</h2>
          <p class="mt-2 text-gray-300">內容包含曖昧、感情與輕度肢體接觸。<br />請確認<b class="text-rose-200">所有玩家都已滿 18 歲</b>，並且都同意玩這個尺度。</p>
          <p class="mt-2 text-xs text-gray-400">任何人都可以隨時選擇喝酒跳過；身體接觸一定要對方同意。</p>
        </div>`,
      actions: [
        { label: '大家都滿 18 歲，開啟', value: true, variant: 'danger' },
        { label: '算了，玩一般的', value: false, variant: 'secondary' },
      ],
      dismissible: true,
    }).then((ok) => ok === true);
  }

  /* ---------- 牌組：洗牌後依序抽，抽完重洗，存在 localStorage ---------- */
  function deck(key, size) {
    const storeKey = `workplace-minefield:deck:${key}`;
    return {
      draw() {
        let list = store.getJSON(storeKey, []);
        list = Array.isArray(list) ? list.filter((i) => Number.isInteger(i) && i >= 0 && i < size) : [];
        if (!list.length) list = shuffle(Array.from({ length: size }, (_, i) => i));
        const idx = list.shift();
        store.setJSON(storeKey, list);
        return idx;
      },
      reset() {
        store.remove(storeKey);
      },
    };
  }

  /* ---------- 共用玩家名單（所有新遊戲共用，輸入一次就好） ---------- */
  const ROSTER_KEY = 'workplace-minefield:players';

  function loadRosterNames() {
    const saved = store.getJSON(ROSTER_KEY, null);
    const names = Array.isArray(saved) ? saved.filter((n) => typeof n === 'string').slice(0, 12) : [];
    while (names.length < 4) names.push('');
    return names;
  }

  /**
   * 在 container 裡畫出玩家名單（名字輸入框、刪除、新增）。
   * 回傳 { names, count, render }，names 會把空白補成「玩家N」。
   */
  function roster({ container, min = 2, max = 12, title = '玩家', onChange } = {}) {
    let names = loadRosterNames();
    while (names.length < min) names.push('');

    const visible = () => names.slice(0, max);
    const save = () => store.setJSON(ROSTER_KEY, names);

    function render() {
      const list = visible();
      const count = list.length;
      container.innerHTML = `
        <div class="flex items-center justify-between">
          <h2 class="text-base font-bold">${title} <span class="text-sm font-normal text-gray-400">（${count} 人，${min}–${max} 人）</span></h2>
          <button type="button" data-roster-add ${count >= max ? 'disabled' : ''}
            class="rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white transition enabled:active:scale-95 disabled:opacity-30">＋ 新增</button>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-2">
          ${list
            .map(
              (name, i) => `
            <div class="flex min-w-0 items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 py-1 pl-2 pr-1" style="border-left:4px solid ${COLORS[i % COLORS.length]}">
              <input data-roster-name="${i}" type="text" maxlength="8" autocomplete="off" enterkeyhint="done"
                value="${escapeHTML(name)}" placeholder="玩家${i + 1}" aria-label="玩家 ${i + 1} 名字"
                class="min-w-0 flex-1 bg-transparent py-1.5 text-base font-bold text-white placeholder:text-gray-500 focus:outline-none" />
              <button type="button" data-roster-remove="${i}" aria-label="刪除玩家 ${i + 1}" ${count <= min ? 'disabled' : ''}
                class="shrink-0 rounded-lg px-2 py-1 text-gray-400 transition enabled:hover:text-red-300 enabled:active:scale-90 disabled:opacity-20">✕</button>
            </div>`
            )
            .join('')}
        </div>`;
    }

    container.addEventListener('input', (event) => {
      const i = event.target.dataset.rosterName;
      if (i === undefined) return;
      names[Number(i)] = event.target.value;
      save();
      if (onChange) onChange();
    });
    container.addEventListener('click', (event) => {
      if (event.target.closest('[data-roster-add]')) {
        if (visible().length >= max) return;
        names.splice(visible().length, 0, '');
        save();
        render();
        const inputs = container.querySelectorAll('input');
        inputs[inputs.length - 1].focus();
        if (onChange) onChange();
        return;
      }
      const rm = event.target.closest('[data-roster-remove]');
      if (rm && visible().length > min) {
        names.splice(Number(rm.dataset.rosterRemove), 1);
        save();
        render();
        if (onChange) onChange();
      }
    });

    render();
    return {
      get names() {
        return visible().map((n, i) => n.trim() || `玩家${i + 1}`);
      },
      get count() {
        return visible().length;
      },
      render,
    };
  }

  /* ---------- 輪流偷看：交給某人 → 按住看 → 放開蓋住 → 下一位 ---------- */
  function peek({ players, render, title = '偷看時間', hint = '按住下面的卡片才會顯示，放開就蓋起來。' }) {
    const root = ensureElement(
      'party-peek',
      `<div id="party-peek" class="fixed inset-0 z-40 hidden overflow-y-auto bg-gray-950/95" role="dialog" aria-modal="true"></div>`
    );
    root.classList.remove('hidden');

    return new Promise((resolve) => {
      let i = 0;

      function handoff() {
        const color = COLORS[i % COLORS.length];
        root.innerHTML = `
          <div class="mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center gap-5 px-6 py-10 text-center">
            <p class="text-sm font-bold tracking-[0.3em] text-gray-400">${escapeHTML(title)} · ${i + 1} / ${players.length}</p>
            <p class="text-lg text-gray-300">請把手機交給</p>
            <p class="pop text-5xl font-black" style="color:${color}">${escapeHTML(players[i])}</p>
            <p class="text-sm text-gray-400">其他人先別偷看喔 🙈</p>
            <button type="button" data-peek-ready class="party-btn-primary mt-4 w-full rounded-2xl px-4 py-4 text-lg font-black shadow-lg transition active:scale-95">我是 ${escapeHTML(players[i])}，開始看</button>
          </div>`;
        root.querySelector('[data-peek-ready]').addEventListener('click', view);
      }

      function view() {
        let seen = false;
        root.innerHTML = `
          <div class="mx-auto flex min-h-full w-full max-w-md flex-col items-center justify-center gap-4 px-6 py-10 text-center">
            <p class="text-lg font-black">${escapeHTML(players[i])}</p>
            <p class="text-sm text-gray-400">${hint}</p>
            <div data-peek-card role="button" tabindex="0" aria-label="按住偷看"
              class="no-touch-ui relative flex aspect-[4/3] w-full select-none items-center justify-center overflow-hidden rounded-3xl border-2 border-dashed border-white/25 bg-white/5 p-5">
              <div data-peek-cover class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gray-800">
                <span class="text-5xl" aria-hidden="true">👀</span>
                <span class="text-lg font-black text-gray-200">按住這裡偷看</span>
              </div>
              <div data-peek-content class="pointer-events-none invisible w-full">${render(i)}</div>
            </div>
            <button type="button" data-peek-next disabled
              class="party-btn-primary w-full rounded-2xl px-4 py-4 text-lg font-black shadow-lg transition enabled:active:scale-95 disabled:opacity-30">
              ${i + 1 < players.length ? '看好了，交給下一位 →' : '看好了，大家都看完了 ✓'}
            </button>
          </div>`;
        const card = root.querySelector('[data-peek-card]');
        const cover = root.querySelector('[data-peek-cover]');
        const content = root.querySelector('[data-peek-content]');
        const next = root.querySelector('[data-peek-next]');
        const show = (on) => {
          cover.classList.toggle('invisible', on);
          content.classList.toggle('invisible', !on);
          if (on && !seen) {
            seen = true;
            next.disabled = false;
          }
        };
        card.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          show(true);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => card.addEventListener(ev, () => show(false)));
        card.addEventListener('contextmenu', (e) => e.preventDefault());
        // 鍵盤：按住空白鍵偷看
        card.addEventListener('keydown', (e) => {
          if (e.key === ' ' || e.key === 'Enter') show(true);
        });
        card.addEventListener('keyup', () => show(false));
        next.addEventListener('click', () => {
          i += 1;
          if (i < players.length) {
            handoff();
          } else {
            root.classList.add('hidden');
            root.innerHTML = '';
            resolve();
          }
        });
      }

      handoff();
    });
  }

  /* ---------- 全螢幕 3-2-1 倒數 ---------- */
  async function countdown(n = 3, finalText = '開始！') {
    const root = ensureElement(
      'party-countdown',
      `<div id="party-countdown" class="pointer-events-none fixed inset-0 z-50 hidden items-center justify-center bg-black/55" aria-live="assertive"></div>`
    );
    root.classList.remove('hidden');
    root.classList.add('flex');
    for (let k = n; k >= 1; k -= 1) {
      root.innerHTML = `<span class="count-pop text-[9rem] font-black leading-none text-white drop-shadow-[0_0_30px_rgba(255,255,255,0.5)]">${k}</span>`;
      sound.tick();
      vibrate(30);
      await wait(800);
    }
    root.innerHTML = `<span class="count-pop px-6 text-center text-7xl font-black leading-tight text-amber-300 drop-shadow-[0_0_30px_rgba(251,191,36,0.6)]">${escapeHTML(finalText)}</span>`;
    sound.fanfare();
    vibrate([60, 40, 60]);
    await wait(900);
    root.classList.add('hidden');
    root.classList.remove('flex');
    root.innerHTML = '';
  }

  // 口數 → 「3 口」「半杯」「一杯」「1 杯半」（10 口 = 一杯）
  function formatDrinks(n) {
    const cups = Math.floor(n / 10);
    const rest = n % 10;
    if (cups === 0) return rest === 5 ? '半杯' : `${rest} 口`;
    if (rest === 0) return cups === 1 ? '一杯' : `${cups} 杯`;
    if (rest === 5) return `${cups} 杯半`;
    return `${cups} 杯又 ${rest} 口`;
  }

  window.Party = {
    COLORS,
    formatDrinks,
    sheet,
    isSheetOpen,
    drinkAlert,
    adultGate,
    deck,
    roster,
    peek,
    countdown,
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
