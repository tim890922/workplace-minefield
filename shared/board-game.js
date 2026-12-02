/*
 * 兩人棋類遊戲共用框架（window.BoardGame）
 * 西洋棋、象棋、五子棋共用：設定頁、玩家列、悔棋、提和、認輸、罰喝計數、自動存檔、結算。
 * 各遊戲只要提供：規則引擎、畫棋盤、處理點擊。
 *
 * 用法：
 *   BoardGame.mount({
 *     key: 'chess',                       // 存檔用
 *     title: '♟️ 西洋棋',
 *     theme: 'text-amber-200',            // 標題顏色 class
 *     sides: [{ label: '白方', chip: '#f8fafc' }, { label: '黑方', chip: '#111827' }],  // [先手（下方）, 後手（上方）]
 *     rules: ['…', '…'],                  // 設定頁規則說明（HTML）
 *     options: [{ id, label, desc, default }],
 *     allowDraw: true,                    // 是否顯示「提和」
 *     newState(options) → state,          // state 必須可以 JSON 序列化，並含 turn（0 或 1）
 *     render(ctx),                        // 把棋盤畫進 ctx.board
 *     onClick(ctx, event),                // 棋盤被點擊（框架只綁一次 click）
 *   })
 *
 * ctx 提供：
 *   ctx.state / ctx.options / ctx.players / ctx.over / ctx.board / ctx.flipTop（面對面模式）
 *   ctx.ui        — 遊戲自己的暫存 UI 狀態（選取中的棋子等，不存檔、悔棋時清空）
 *   ctx.commit(nextState, { log, drinks: [{ side, n, why }], sound })
 *   ctx.end({ winner: 0 | 1 | null, reason })
 *   ctx.toast(text)
 *   ctx.rerender()
 *   ctx.choose({ html, actions, columns })   — 等於 Party.sheet
 */
(() => {
  'use strict';

  const esc = (s) => Party.escapeHTML(s);
  const fmt = (n) => Party.formatDrinks(n);
  const LOSER_DRINK = 10; // 輸的人乾一杯
  const DRAW_DRINK = 3; // 和棋各喝 3 口
  const UNDO_DRINK = 1; // 悔棋喝 1 口
  const HISTORY_LIMIT = 400;

  const btnIcon = 'shrink-0 rounded-xl border border-white/10 bg-white/5 p-2.5 text-gray-300 transition hover:bg-white/10 hover:text-white active:scale-90';
  const btnSmall =
    'flex items-center justify-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2 py-2.5 text-sm font-bold text-gray-100 transition hover:bg-white/10 enabled:active:scale-95 disabled:opacity-30';

  function mount(cfg) {
    const SAVE_KEY = `workplace-minefield:${cfg.key}:save`;
    const OPT_KEY = `workplace-minefield:${cfg.key}:options`;
    const NAME_KEY = `workplace-minefield:${cfg.key}:names`;

    /* ---------------- 版面 ---------------- */
    document.body.insertAdjacentHTML(
      'beforeend',
      `
      <section id="bg-setup" class="page-shell mx-auto flex w-full max-w-md flex-col gap-4">
        <header class="flex items-center justify-between gap-3">
          <a href="../index.html" aria-label="回首頁" class="${btnIcon}"><span data-icon="chevron-left" data-icon-class="h-5 w-5"></span></a>
          <h1 class="flex-1 text-[1.7rem] font-black tracking-wide ${cfg.theme}">${cfg.title}</h1>
          <button type="button" data-sound-toggle class="${btnIcon}"></button>
        </header>

        <div class="rounded-2xl border border-white/10 bg-black/25 p-4 text-sm leading-relaxed text-gray-300">
          <ul class="list-disc space-y-1 pl-5">${cfg.rules.map((r) => `<li>${r}</li>`).join('')}</ul>
        </div>

        <div class="rounded-2xl border border-white/10 bg-black/25 p-4">
          <h2 class="text-base font-bold">對戰雙方</h2>
          <div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            ${cfg.sides
              .map(
                (s, i) => `
              <label class="flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-white/5 py-1 pl-2.5 pr-2">
                <span class="h-4 w-4 shrink-0 rounded-full ring-2 ring-white/40" style="background:${s.chip}"></span>
                <span class="shrink-0 text-sm font-bold text-gray-300">${s.label}${i === 0 ? '（先）' : ''}</span>
                <input data-name="${i}" type="text" maxlength="8" autocomplete="off" enterkeyhint="done" placeholder="玩家${i + 1}"
                  class="min-w-0 flex-1 bg-transparent py-1.5 text-base font-bold text-white placeholder:text-gray-500 focus:outline-none" />
              </label>`
              )
              .join('')}
          </div>
          <button type="button" id="bg-swap" class="mt-2 w-full rounded-xl border border-white/10 bg-white/5 py-2 text-sm font-bold text-gray-200 transition hover:bg-white/10 active:scale-95">⇅ 交換先後手</button>
        </div>

        <div class="rounded-2xl border border-white/10 bg-black/25 p-4">
          <h2 class="text-base font-bold">選項</h2>
          <div id="bg-options" class="mt-2 flex flex-col divide-y divide-white/10"></div>
        </div>

        <div class="mt-auto flex flex-col gap-2">
          <button id="bg-resume" type="button" class="hidden w-full rounded-2xl border border-amber-300/60 bg-amber-400/15 px-4 py-3.5 text-base font-black text-amber-100 transition hover:bg-amber-400/25 active:scale-95">↩︎ 繼續上一局</button>
          <button id="bg-start" type="button" class="party-btn-primary w-full rounded-2xl px-4 py-4 text-lg font-black shadow-lg shadow-black/40 transition-transform hover:brightness-110 active:scale-95">開始對戰</button>
        </div>
        <p class="pb-1 text-center text-xs text-gray-500">飲酒過量，有害健康 · 喝酒不開車，開車不喝酒</p>
      </section>

      <section id="bg-game" data-shake class="bg-game page-shell mx-auto hidden w-full max-w-md flex-col gap-3">
        <header class="flex items-center justify-between gap-2">
          <a href="../index.html" aria-label="回首頁" class="${btnIcon}"><span data-icon="chevron-left" data-icon-class="h-5 w-5"></span></a>
          <h1 class="min-w-0 flex-1 truncate text-xl font-black ${cfg.theme}">${cfg.title}</h1>
          <button type="button" data-sound-toggle class="${btnIcon}"></button>
          <button id="bg-settings" type="button" aria-label="設定" class="${btnIcon}"><span data-icon="settings" data-icon-class="h-5 w-5"></span></button>
        </header>

        <div class="bg-layout">
          <div class="bg-board-col">
            <div id="bg-bar-1" class="bg-bar"></div>
            <div class="bg-board-wrap">
              <div id="bg-board" class="bg-board no-touch-ui"></div>
              <div id="bg-toast" class="bg-toast" aria-live="polite"></div>
            </div>
            <div id="bg-bar-0" class="bg-bar"></div>
          </div>

          <aside class="bg-side">
            <p id="bg-status" class="rounded-2xl border border-white/10 bg-black/30 px-4 py-2.5 text-center text-sm font-bold" aria-live="polite"></p>
            <div class="grid grid-cols-4 gap-2 lg:grid-cols-2">
              <button id="bg-undo" type="button" class="${btnSmall}">↶ 悔棋</button>
              <button id="bg-draw" type="button" class="${btnSmall}">🤝 提和</button>
              <button id="bg-resign" type="button" class="${btnSmall}">🏳️ 認輸</button>
              <button id="bg-new" type="button" class="${btnSmall}">🔄 新局</button>
            </div>
            <section class="rounded-2xl border border-white/10 bg-black/25 p-3" aria-label="棋譜">
              <h2 class="text-xs font-bold tracking-widest text-gray-400">棋譜</h2>
              <ol id="bg-log" class="bg-log mt-2 text-sm tabular-nums"></ol>
            </section>
          </aside>
        </div>
      </section>`
    );

    const $ = (id) => document.getElementById(id);
    const els = {
      setup: $('bg-setup'),
      game: $('bg-game'),
      options: $('bg-options'),
      start: $('bg-start'),
      resume: $('bg-resume'),
      swap: $('bg-swap'),
      board: $('bg-board'),
      toast: $('bg-toast'),
      bars: [$('bg-bar-0'), $('bg-bar-1')],
      status: $('bg-status'),
      undo: $('bg-undo'),
      draw: $('bg-draw'),
      resign: $('bg-resign'),
      newGame: $('bg-new'),
      settings: $('bg-settings'),
      log: $('bg-log'),
      names: [...document.querySelectorAll('[data-name]')],
    };
    if (!cfg.allowDraw) els.draw.classList.add('hidden');
    if (!cfg.allowDraw) els.undo.parentElement.classList.replace('grid-cols-4', 'grid-cols-3');

    /* ---------------- 設定頁 ---------------- */
    const savedOpts = Party.store.getJSON(OPT_KEY, {}) || {};
    const opts = {};
    cfg.options.forEach((o) => {
      opts[o.id] = typeof savedOpts[o.id] === 'boolean' ? savedOpts[o.id] : o.default;
    });
    function renderOptions() {
      els.options.innerHTML = cfg.options
        .map(
          (o) => `
        <label class="flex cursor-pointer items-center gap-3 py-2.5">
          <span class="min-w-0 flex-1">
            <span class="block font-bold">${o.label}</span>
            ${o.desc ? `<span class="block text-xs text-gray-400">${o.desc}</span>` : ''}
          </span>
          <input type="checkbox" data-opt="${o.id}" ${opts[o.id] ? 'checked' : ''} class="h-6 w-6 shrink-0 accent-amber-400" />
        </label>`
        )
        .join('');
    }
    renderOptions();
    els.options.addEventListener('change', (e) => {
      const id = e.target.dataset.opt;
      if (!id) return;
      opts[id] = e.target.checked;
      Party.store.setJSON(OPT_KEY, opts);
    });

    // 名字：優先用這款遊戲上次的名字，否則用共用玩家名單的前兩位
    const sharedNames = Party.store.getJSON('workplace-minefield:players', []) || [];
    const lastNames = Party.store.getJSON(NAME_KEY, null);
    els.names.forEach((input, i) => {
      input.value = (Array.isArray(lastNames) ? lastNames[i] : sharedNames[i]) || '';
    });
    const readNames = () => els.names.map((input, i) => input.value.trim() || `玩家${i + 1}`);
    const saveNames = () => Party.store.setJSON(NAME_KEY, els.names.map((i) => i.value));
    els.names.forEach((input) => input.addEventListener('input', saveNames));
    els.swap.addEventListener('click', () => {
      const [a, b] = els.names.map((i) => i.value);
      els.names[0].value = b;
      els.names[1].value = a;
      saveNames();
    });

    /* ---------------- 遊戲狀態 ---------------- */
    // G：會存檔的部分；ctx.ui：不存檔的暫時狀態
    let G = null;
    const ctx = {
      board: els.board,
      ui: {},
      get state() {
        return G.state;
      },
      get options() {
        return G.options;
      },
      get players() {
        return G.players;
      },
      get over() {
        return G.over;
      },
      get flipTop() {
        return !!G.options.faceToFace;
      },
      commit,
      end,
      toast,
      rerender: render,
      choose: (o) => Party.sheet(o),
    };

    const clone = (o) => JSON.parse(JSON.stringify(o));
    const save = () => Party.store.setJSON(SAVE_KEY, G);

    function newGame(players, options) {
      G = {
        players,
        options: { ...options },
        state: cfg.newState(options),
        history: [],
        log: [],
        drinks: [0, 0],
        over: null,
      };
      ctx.ui = {};
      save();
    }

    function commit(next, { log, drinks = [], sound } = {}) {
      G.history.push({ state: G.state, logLen: G.log.length });
      if (G.history.length > HISTORY_LIMIT) G.history.shift();
      G.state = next;
      if (log) G.log.push({ side: 1 - next.turn, text: log });
      ctx.ui = {};
      drinks.forEach((d) => addDrink(d.side, d.n, d.why));
      if (sound) Party.sound[sound]();
      save();
      render();
    }

    function addDrink(side, n, why) {
      if (!n) return;
      G.drinks[side] += n;
      toast(`🍺 ${G.players[side]} 喝 ${fmt(n)}${why ? `（${why}）` : ''}`);
      Party.vibrate(120);
    }

    let toastTimer = 0;
    function toast(text) {
      els.toast.textContent = text;
      els.toast.classList.add('show');
      Party.replayAnimation(els.toast, 'pop');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
    }

    async function end({ winner, reason }) {
      G.over = { winner, reason };
      ctx.ui = {};
      if (winner === null) {
        G.drinks[0] += DRAW_DRINK;
        G.drinks[1] += DRAW_DRINK;
      } else {
        G.drinks[1 - winner] += LOSER_DRINK;
      }
      save();
      render();
      if (winner === null) {
        Party.sound.fanfare();
      } else {
        Party.drinkAlert(els.game);
      }
      await wait(500);
      showResult();
    }

    const wait = Party.wait;

    async function showResult() {
      const { winner, reason } = G.over;
      const loser = winner === null ? null : 1 - winner;
      const html =
        winner === null
          ? `<div class="py-2 text-center">
              <p class="text-6xl" aria-hidden="true">🤝</p>
              <p class="mt-2 text-3xl font-black">和棋！</p>
              <p class="mt-1 text-sm text-gray-400">${esc(reason)}</p>
              <p class="mt-3 text-lg font-bold">兩位各喝 ${fmt(DRAW_DRINK)} 🍻</p>
            </div>`
          : `<div class="py-2 text-center">
              <p class="text-6xl" aria-hidden="true">🏆</p>
              <p class="mt-2 text-3xl font-black">${esc(G.players[winner])} 獲勝！</p>
              <p class="mt-1 text-sm text-gray-400">${esc(reason)}</p>
              <p class="mt-3 text-lg font-bold text-red-200">🍺 ${esc(G.players[loser])} 乾一杯！</p>
            </div>`;
      const stats = `
        <div class="mt-3 grid grid-cols-2 gap-2 text-center text-sm">
          ${G.players
            .map((p, i) => `<div class="rounded-xl bg-white/5 px-2 py-2"><span class="block truncate font-bold">${esc(p)}</span><span class="text-gray-300">這局共喝 ${fmt(G.drinks[i]) || '0 口'}</span></div>`)
            .join('')}
        </div>`;
      const choice = await Party.sheet({
        html: html + stats,
        actions: [
          { label: '再來一局（交換先後手）', value: 'rematch', variant: 'primary' },
          { label: '看一下棋盤', value: 'view', variant: 'secondary' },
        ],
      });
      if (choice === 'rematch') rematch();
    }

    function rematch() {
      const players = [G.players[1], G.players[0]];
      els.names[0].value = players[0];
      els.names[1].value = players[1];
      saveNames();
      newGame(players, G.options);
      render();
    }

    /* ---------------- 畫面 ---------------- */
    function renderBar(side) {
      const el = els.bars[side];
      const active = !G.over && G.state.turn === side;
      const won = G.over && G.over.winner === side;
      const s = cfg.sides[side];
      const extra = cfg.barExtra ? cfg.barExtra(ctx, side) : '';
      el.className = `bg-bar ${active ? 'active' : ''} ${won ? 'won' : ''} ${side === 1 && ctx.flipTop ? 'flipped' : ''}`;
      el.innerHTML = `
        <span class="h-5 w-5 shrink-0 rounded-full ring-2 ring-white/50" style="background:${s.chip}"></span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-base font-black leading-tight">${esc(G.players[side])}</span>
          <span class="block truncate text-[11px] text-gray-400">${s.label}${extra ? ` · ${extra}` : ''}</span>
        </span>
        ${active ? '<span class="bg-turn-chip">輪到你</span>' : ''}
        ${won ? '<span class="bg-turn-chip">🏆 勝</span>' : ''}
        <span class="shrink-0 text-right text-xs tabular-nums text-amber-200"><span class="block text-[10px] text-gray-400">已喝</span>${fmt(G.drinks[side]) || '0 口'}</span>`;
    }

    function render() {
      renderBar(0);
      renderBar(1);
      cfg.render(ctx);
      const status = G.over
        ? G.over.winner === null
          ? `🤝 和棋：${esc(G.over.reason)}`
          : `🏆 ${esc(G.players[G.over.winner])} 獲勝：${esc(G.over.reason)}`
        : (cfg.status && cfg.status(ctx)) || `輪到 <b>${esc(G.players[G.state.turn])}</b>（${cfg.sides[G.state.turn].label}）`;
      els.status.innerHTML = status;
      els.undo.disabled = !G.history.length;
      els.draw.disabled = !!G.over;
      els.resign.disabled = !!G.over;
      renderLog();
    }

    function renderLog() {
      if (!G.log.length) {
        els.log.innerHTML = '<li class="text-gray-500">還沒有人下棋</li>';
        return;
      }
      // 兩步一行
      const rows = [];
      G.log.forEach((m, i) => {
        if (i % 2 === 0) rows.push([m]);
        else rows[rows.length - 1].push(m);
      });
      els.log.innerHTML = rows
        .map(
          (r, i) => `<li class="grid grid-cols-[2rem_1fr_1fr] gap-1 py-0.5"><span class="text-gray-500">${i + 1}.</span>${r
            .map((m) => `<span class="truncate">${esc(m.text)}</span>`)
            .join('')}</li>`
        )
        .join('');
      els.log.scrollTop = els.log.scrollHeight;
    }

    /* ---------------- 按鈕 ---------------- */
    els.board.addEventListener('click', (e) => {
      if (!G || G.over || Party.isSheetOpen()) return;
      Party.sound.unlock();
      Party.keepScreenAwake();
      cfg.onClick(ctx, e);
    });

    els.undo.addEventListener('click', async () => {
      if (!G.history.length) return;
      const last = G.log[G.log.length - 1];
      const who = last ? last.side : 1 - G.state.turn;
      const ok = await Party.sheet({
        html: `<div class="text-center"><p class="text-5xl" aria-hidden="true">↶</p>
          <h2 class="mt-2 text-2xl font-black">悔棋</h2>
          <p class="mt-2 text-gray-300">退回上一步${G.over ? '（這局結束的結果會取消）' : ''}。<br/>悔棋的人 <b class="text-amber-200">${esc(G.players[who])}</b> 要喝 ${fmt(UNDO_DRINK)}。</p></div>`,
        actions: [
          { label: `喝 ${fmt(UNDO_DRINK)}，退一步`, value: true, variant: 'primary' },
          { label: '算了', value: false, variant: 'secondary' },
        ],
        columns: 2,
        dismissible: true,
      });
      if (!ok) return;
      const prev = G.history.pop();
      G.state = prev.state;
      G.log.length = prev.logLen;
      if (G.over) {
        // 取消結算時加的罰酒
        if (G.over.winner === null) {
          G.drinks[0] -= DRAW_DRINK;
          G.drinks[1] -= DRAW_DRINK;
        } else G.drinks[1 - G.over.winner] -= LOSER_DRINK;
        G.over = null;
      }
      ctx.ui = {};
      addDrink(who, UNDO_DRINK, '悔棋');
      Party.sound.womp();
      save();
      render();
    });

    els.draw.addEventListener('click', async () => {
      if (G.over) return;
      const asker = G.state.turn;
      const other = 1 - asker;
      const ok = await Party.sheet({
        html: `<div class="text-center"><p class="text-5xl" aria-hidden="true">🤝</p>
          <h2 class="mt-2 text-2xl font-black">${esc(G.players[asker])} 提和</h2>
          <p class="mt-2 text-gray-300">請 <b>${esc(G.players[other])}</b> 決定要不要接受。<br/>接受的話算和棋，兩位各喝 ${fmt(DRAW_DRINK)}。</p></div>`,
        actions: [
          { label: '接受和棋', value: true, variant: 'good' },
          { label: '拒絕，繼續下', value: false, variant: 'secondary' },
        ],
        columns: 2,
        dismissible: true,
      });
      if (ok) end({ winner: null, reason: '雙方同意和棋' });
    });

    els.resign.addEventListener('click', async () => {
      if (G.over) return;
      const side = G.state.turn;
      const ok = await Party.sheet({
        html: `<div class="text-center"><p class="text-5xl" aria-hidden="true">🏳️</p>
          <h2 class="mt-2 text-2xl font-black">${esc(G.players[side])} 要認輸？</h2>
          <p class="mt-2 text-gray-300">認輸就直接算輸，乾一杯。</p></div>`,
        actions: [
          { label: '認輸，乾杯', value: true, variant: 'danger' },
          { label: '再撐一下', value: false, variant: 'secondary' },
        ],
        columns: 2,
        dismissible: true,
      });
      if (ok) end({ winner: 1 - side, reason: `${G.players[side]} 認輸` });
    });

    els.newGame.addEventListener('click', async () => {
      if (!G.over && G.history.length) {
        const ok = await Party.sheet({
          html: `<div class="text-center"><h2 class="text-2xl font-black">重新開一局？</h2><p class="mt-2 text-gray-300">這局還沒下完，會直接放棄（不算輸贏）。</p></div>`,
          actions: [
            { label: '重新開始', value: true, variant: 'primary' },
            { label: '取消', value: false, variant: 'secondary' },
          ],
          columns: 2,
          dismissible: true,
        });
        if (!ok) return;
      }
      if (G.over) rematch();
      else {
        newGame(G.players, G.options);
        render();
      }
    });

    function showScreen(game) {
      els.setup.classList.toggle('hidden', game);
      els.setup.classList.toggle('flex', !game);
      els.game.classList.toggle('hidden', !game);
      els.game.classList.toggle('flex', game);
      window.scrollTo(0, 0);
    }

    els.settings.addEventListener('click', () => {
      updateResume();
      showScreen(false);
    });

    els.start.addEventListener('click', () => {
      Party.sound.unlock();
      Party.keepScreenAwake();
      saveNames();
      newGame(readNames(), opts);
      showScreen(true);
      render();
    });

    els.resume.addEventListener('click', () => {
      Party.sound.unlock();
      Party.keepScreenAwake();
      if (!G) G = loadSave();
      if (!G) return;
      // 回設定頁改了選項：面對面之類的顯示選項立即生效，規則類選項沿用開局時的
      cfg.options.forEach((o) => {
        if (o.live) G.options[o.id] = opts[o.id];
      });
      ctx.ui = {};
      showScreen(true);
      render();
    });

    function loadSave() {
      const s = Party.store.getJSON(SAVE_KEY, null);
      if (!s || !s.state || !Array.isArray(s.players) || !Array.isArray(s.history)) return null;
      if (cfg.validate && !cfg.validate(s.state)) return null;
      return s;
    }

    function updateResume() {
      const s = G || loadSave();
      const show = !!(s && !s.over && s.history.length);
      els.resume.classList.toggle('hidden', !show);
      if (show) els.resume.textContent = `↩︎ 繼續上一局（${s.players[0]} vs ${s.players[1]}，第 ${Math.ceil((s.log.length + 1) / 2)} 回合）`;
    }

    // 鍵盤：Ctrl/⌘+Z 悔棋（電腦版）
    document.addEventListener('keydown', (e) => {
      if (els.game.classList.contains('hidden') || Party.isSheetOpen()) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        els.undo.click();
      }
      if (e.key === 'Escape' && ctx.ui && Object.keys(ctx.ui).length) {
        ctx.ui = {};
        render();
      }
    });

    updateResume();
    Party.mountIcons();
    document.querySelectorAll('[data-sound-toggle]').forEach((b) => Party.bindSoundToggle(b));

    return {
      ctx,
      get G() {
        return G;
      },
    };
  }

  window.BoardGame = { mount };
})();
