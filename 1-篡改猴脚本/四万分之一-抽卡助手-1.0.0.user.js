// ==UserScript==
// @name         四万分之一 · 抽卡助手
// @namespace    gacha-assistant
// @version      1.0.0
// @description  右下角「秘技」面板：奖杯一键全满 229/229、指定出货、全量 41899 张、自定义等级。
// @match        https://ani.linxy.dev/*
// @match        https://*.linxy.dev/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/* ============================================================
   四万分之一 · 抽卡助手 v1.0.0
   篡改猴脚本与 Chrome 扩展共用核心。
   面向 https://ani.linxy.dev/ 的 ES module 架构（js/game/*.js）。
   ============================================================ */
(() => {
  'use strict';

  const VERSION = '1.0.0';
  const HOST_ID = 'gacha-assistant-host';
  const SAVE_KEY = 'anime-archive-1';
  const BACKUP_KEY = 'gacha-assistant-backup';
  const AUTO_BACKUP_KEY = 'gacha-assistant-auto-backup';
  const PRE_RESTORE_KEY = 'gacha-assistant-pre-restore';
  const OPEN_KEY = 'gacha-assistant-open';
  const TOAST_KEY = 'gacha-assistant-toast';

  if (!/(^|\.)ani\.linxy\.dev$/i.test(location.hostname)) return;
  if (window.__gachaAssistantV2) return;
  window.__gachaAssistantV2 = true;

  /* ---------- 存档与卡池 ---------- */
  // 不把损坏/非对象存档伪装成空存档；发现异常时必须停止写入，避免静默覆盖。
  const parseSave = (raw, label) => {
    let value;
    try { value = JSON.parse(raw); }
    catch (e) { throw new Error(label + '不是有效 JSON，已停止修改以保护原存档'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error(label + '不是有效的存档对象，已停止修改');
    }
    return value;
  };
  const read = () => {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw === null ? {} : parseSave(raw, '当前存档');
  };
  const write = s => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('拒绝写入非对象存档');
    const serialized = JSON.stringify(s);
    if (typeof serialized !== 'string') throw new Error('存档序列化失败，未写入');
    // 写入前先保存上一份原始数据；备份失败则取消本次写入。
    const previous = localStorage.getItem(SAVE_KEY);
    if (previous !== null) {
      parseSave(previous, '当前存档');
      localStorage.setItem(AUTO_BACKUP_KEY, previous);
    }
    localStorage.setItem(SAVE_KEY, serialized);
  };
  const appVersion = () => document.querySelector('meta[name="app-version"]')?.content || '';

  let poolCache = null;
  const pool = async () => {
    if (poolCache) return poolCache;
    const v = appVersion();
    const res = await fetch('/data/cards.json' + (v ? '?v=' + encodeURIComponent(v) : ''), { cache: 'force-cache' });
    if (!res.ok) throw new Error('卡池读取失败 HTTP ' + res.status);
    poolCache = await res.json();
    return poolCache;
  };

  const findCard = async q => {
    const p = await pool();
    const s = String(q == null ? '' : q).trim();
    if (!s) throw new Error('先输入角色名');
    if (/^\d+$/.test(s)) {
      const i = p.cards.id.findIndex(x => String(x) === s);
      if (i < 0) throw new Error('卡池里没有 id ' + s);
      return { id: s, name: p.cards.name[i], tier: p.cards.tier[i] };
    }
    let i = p.cards.name.indexOf(s);
    if (i < 0) i = p.cards.name.findIndex(n => String(n).indexOf(s) >= 0);
    if (i < 0) throw new Error('卡池里没有“' + s + '”');
    return { id: String(p.cards.id[i]), name: p.cards.name[i], tier: p.cards.tier[i] };
  };

  const packOf = s => (s.currentPack && /^[A-Za-z]+:\d+(:\d+)?$/.test(s.currentPack) ? s.currentPack : 'base:1');
  const ensurePack = s => {
    s.packs = s.packs && typeof s.packs === 'object' ? s.packs : {};
    const k = packOf(s);
    if (!(Number(s.packs[k]) > 0)) s.packs[k] = 1;
    return k;
  };
  const TIERS = ['N', 'R', 'SR', 'SSR', 'UR'];
  /* 奖杯：卡池类看 keys 统计，计数类看 trophy.n；seen 只用于抑制重复颁奖，
     且 done 是 STICKY track（reached = max(value 档数, seen)），
     seen 超过 9 会让 reached 越界取 steps[18] 并抛错 —— 所以统一写 9。 */
  const TROPHY_KINDS = ['base','africa','asia','europe','americas','oceania','rare','gold','past','namesake',
    'ancient','antiquity','medieval','earlymodern','modern','superRare','mega','kid','youth','elder','women','men',
    'genius','lucky','beauty','strong','warrior','happy','famous','africaFamous','americasFamous','asiaFamous',
    'europeFamous','goldFamous','work'];
  const TROPHY_TRACKS = ['open','cards','level','r','sr','ssr','ur','rainbow','places','home','done','eras','old',
    'now','roles','elders','century','babies','talents','gifted','genius','peak','hex','body','mind','joy','fame',
    'looks','luck','kinds','ten','gold','blue','twin','hot','night','dawn','streak','market','refresh','past',
    'namesake','fav','shares','gifts','ads','stardust','exchange','total'];
  const TROPHY_N = { ten: 40, gold: 40, blue: 200, twin: 40, hot: 12, hotMax: 15, night: 150, dawn: 150,
    streak: 365, market: 500, refresh: 300, shares: 100, gifts: 40, ads: 200, stardust: 999999, exchange: 200 };


  /* ---------- 动作 ---------- */
  const ops = {
    async lock(name) {
      const card = await findCard(name);
      const s = read(), pack = ensurePack(s);
      s.pending = { cards: [card.id], pack, rest: [] };
      write(s);
      return '下一包已锁定：' + card.name + '（' + TIERS[card.tier] + '，id ' + card.id + '）· 直接撕包';
    },
    pity() {
      const s = read();
      s.gacha = { sr: 9, ssr: 49, ur: 79, urSeen: true };
      ensurePack(s);
      write(s);
      return '保底已推满：下一包必出 UR';
    },
    async allUR() {
      const p = await pool(), s = read();
      const ur = p.cards.id.map((id, i) => (p.cards.tier[i] === 4 ? String(id) : null)).filter(Boolean);
      s.keys = [...new Set([...(s.keys || []), ...ur])];
      s.gacha = Object.assign({}, s.gacha || {}, { urSeen: true });
      ensurePack(s);
      write(s);
      return '图鉴已并入 ' + ur.length + ' 张 UR（当前共 ' + s.keys.length + ' 张）';
    },
    async full(lv) {
      const p = await pool(), s = read();
      const ids = p.cards.id.map(String);
      s.pool = p.pool;
      s.keys = ids;
      s.favorites = p.cards.id.filter((_, i) => p.cards.tier[i] === 4).slice(0, 12).map(String);
      s.gacha = { sr: 9, ssr: 49, ur: 79, urSeen: true };
      s.stardust = 999999999;
      s.chests = 99;
      s.draws = Math.max(Number(s.draws) || 0, ids.length);
      s.packs = { 'base:1': 999, 'base:5': 999, 'base:10': 999, 'superRare:1': 999, 'gold:1': 999, 'rare:1': 999 };
      s.gifted = []; s.bought = [];
      s.level = { lv: Number(lv) || 999999999, charge: 0, tints: [] };
      s.pending = null;
      write(s);
      return '全量版完成：' + ids.length + ' 张卡 + ' + (s.level.lv) + ' 级';
    },
    async trophy(lv) {
      const p = await pool(), s = read();
      const ids = p.cards.id.map(String);
      const ur = p.cards.id.filter((_, i) => p.cards.tier[i] === 4).map(String);
      s.keys = ids;                                   // 卡池类奖杯的 value 来自 keys 统计，必须真全
      s.favorites = ur.slice(0, 120);                 // 心头好 需 120 张
      const sample = ids.slice(0, 24);
      s.pastLives = Object.fromEntries(sample.map(k => [k, '前世']));      // 前世 >= 24
      s.nameOverrides = Object.fromEntries(sample.map(k => [k, '同名']));  // 同名 >= 24
      s.draws = Math.max(Number(s.draws) || 0, 4200);                     // 开包 >= 3600
      if (!s.level || !(s.level.lv >= 160)) s.level = { lv: Number(lv) || 999999999, charge: 0, tints: [] };
      const kinds = [...new Set([...TROPHY_KINDS, ...Array.from({ length: 24 }, (_, i) => 'work:' + (1000 + i))])];
      const seen = {};
      TROPHY_TRACKS.forEach(id => { seen[id] = 9; });
      const d = new Date();
      s.trophy = {
        seen, n: { ...TROPHY_N }, kinds,
        day: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
      };
      s.pending = null;
      write(s);
      return '奖杯已全满：49 条线 · 229/229（含全收集）';
    },
    level(lv) {
      const n = Math.max(1, Math.floor(Number(lv) || 0));
      if (!Number.isSafeInteger(n)) throw new Error('等级必须是整数');
      const s = read();
      s.level = { lv: n, charge: 0, tints: [] };
      write(s);
      return '等级已设为 ' + n + ' 级';
    },
    max() {
      const s = read();
      s.stardust = 999999999; s.chests = 99;
      s.packs = Object.assign({}, s.packs || {}, { 'base:1': 999, 'base:5': 999, 'base:10': 999, 'superRare:1': 999, 'gold:1': 999 });
      write(s);
      return '星辰 999,999,999 / 宝箱 99 / 各包 999';
    },
    gift() {
      const s = read();
      s.giftDay = { day: '', count: 0 };
      write(s);
      return '礼物每日次数已清零';
    },
    backup() {
      const raw = localStorage.getItem(SAVE_KEY);
      const current = raw === null ? '{}' : raw;
      parseSave(current, '当前存档');
      localStorage.setItem(BACKUP_KEY, current);
      return '存档已备份（手动备份不会被自动备份覆盖）';
    },
    restore() {
      const backup = localStorage.getItem(BACKUP_KEY);
      if (!backup) throw new Error('还没有手动备份');
      parseSave(backup, '备份文件');
      const current = localStorage.getItem(SAVE_KEY);
      // 恢复前留存当前原始内容，便于撤销本次恢复；写入失败则不动当前存档。
      if (current !== null) localStorage.setItem(PRE_RESTORE_KEY, current);
      localStorage.setItem(SAVE_KEY, backup);
      return '已还原手动备份；恢复前存档已另存为 gacha-assistant-pre-restore';
    }
  };

  const peek = () => {
    const s = read(), g = s.gacha || {}, seen = g.urSeen === true;
    const lv = Number(s.level && s.level.lv) || 1;
    const f = -Math.expm1(-0.0246 * (lv - 1));
    const sr = 14 + 6 * f, ssr = 4 + 4 * f, ur = 1 + 2 * f;
    return [
      '等级 ' + lv + '｜单抽 SR ' + sr.toFixed(2) + '% SSR ' + ssr.toFixed(2) + '% UR ' + ur.toFixed(2) + '%',
      '保底还差 SR ' + Math.max(1, 10 - (g.sr || 0)) + ' / SSR ' + Math.max(1, 50 - (g.ssr || 0)) + ' / UR ' + Math.max(1, (seen ? 80 : 50) - (g.ur || 0)) + ' 抽',
      '收藏 ' + (s.keys || []).length + ' 张｜星辰 ' + (s.stardust || 0) + '｜已开 ' + (s.draws || 0) + ' 包'
    ].join('\n');
  };

  /* ---------- UI ---------- */
  const CSS = `
    :host{all:initial}
    *{box-sizing:border-box;font-family:system-ui,-apple-system,"PingFang SC","Noto Sans CJK SC",sans-serif}
    .wrap{position:fixed;right:18px;bottom:18px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
    .fab{width:64px;height:64px;border-radius:50%;border:0;cursor:pointer;color:#20143f;
      background:linear-gradient(140deg,#ffe9a6,#f1c75e 40%,#c08bff 100%);
      box-shadow:0 10px 28px #5a2bd880,0 0 0 3px #ffffff55 inset,0 0 0 6px #7a3fe022;
      font-weight:900;font-size:15px;line-height:1.05;letter-spacing:.5px;
      display:grid;place-items:center;transition:transform .15s}
    .fab:hover{transform:scale(1.06)}
    .fab .tag{display:block;font-size:10px;font-weight:700;opacity:.72;margin-top:2px}
    .panel{width:344px;max-height:min(78vh,720px);overflow:auto;border-radius:18px;color:#f0ecff;
      background:linear-gradient(165deg,#2a2052,#171029 62%,#1f1740);
      box-shadow:0 22px 60px #0b0620cc,0 0 0 1px #ffffff2b inset;padding:14px}
    .panel[hidden]{display:none}
    .head{display:flex;align-items:center;gap:8px;margin-bottom:4px}
    .head b{flex:1;font-size:14.5px;letter-spacing:.4px;color:#ffe9a6}
    .head .x{background:#ffffff14;border:1px solid #ffffff22;color:#cfc6ea;border-radius:8px;
      width:26px;height:26px;cursor:pointer;font-size:15px;line-height:1}
    .head .x:hover{background:#ffffff26;color:#fff}
    .sub{font-size:11px;color:#a99fca;margin:2px 0 10px;line-height:1.5}
    .dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#3ddc97;margin-right:5px;
      box-shadow:0 0 8px #3ddc97}
    .row{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px}
    .row.one{grid-template-columns:1fr}
    .b{border:1px solid #ffffff26;background:#ffffff12;color:#eee8ff;border-radius:10px;padding:9px 8px;
      font-size:12.5px;cursor:pointer;transition:.15s}
    .b:hover{background:#ffffff1f;border-color:#c08bff77}
    .b:active{transform:translateY(1px)}
    .b.hot{background:linear-gradient(135deg,#ff6fb02e,#c08bff22);border-color:#ff6fb066;color:#ffd9ee}
    .b.main{background:linear-gradient(135deg,#ffe9a622,#f1c75e1f);border-color:#f1c75e77;color:#ffe9a6}
    input{width:100%;padding:9px 11px;border-radius:10px;border:1px solid #ffffff33;background:#ffffff10;
      color:#fff;font-size:13px;outline:none}
    input:focus{border-color:#c08bff88;background:#ffffff18}
    input::placeholder{color:#9c92be}
    .hint{font-size:11px;color:#9c92be;margin:6px 0 2px}
    .stat{margin-top:10px;padding-top:9px;border-top:1px solid #ffffff1f;font-size:11.5px;color:#b7adda;
      white-space:pre-wrap;line-height:1.65;max-height:120px;overflow:auto}
    .toast{position:fixed;left:50%;top:16px;transform:translateX(-50%);z-index:2147483647;
      background:#241c47f7;color:#ffe9a6;border:1px solid #ffffff2b;border-radius:12px;padding:10px 16px;
      font-size:13px;box-shadow:0 14px 40px #0009;opacity:0;transition:.25s;pointer-events:none;max-width:80vw}
    .toast.on{opacity:1;top:26px}
  `;

  const build = () => {
    if (document.getElementById(HOST_ID)) return;
    const host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });

    root.innerHTML = `
      <style>${CSS}</style>
      <div class="wrap">
        <section class="panel" id="panel">
          <div class="head"><b>抽卡助手 v${VERSION}</b><button class="x" id="close" title="收起">×</button></div>
          <div class="sub"><span class="dot"></span>脚本已生效 · 卡池 <b id="poolN">…</b> 张 · 存档 <b id="ownN">0</b> 张</div>
          <input id="q" placeholder="输入角色名或 id，回车锁定下一包" autocomplete="off" spellcheck="false">
          <div class="hint" id="qhint">例：芙莉莲 / 初音未来 / 86246</div>
          <div class="row"><button class="b main" data-op="lock">下一包必出</button><button class="b" data-op="pity">保底必 UR</button></div>
          <div class="row"><button class="b hot" data-op="full">全量版 41899 张</button><button class="b" data-op="ur">图鉴全 UR</button></div>
          <div class="row one"><button class="b hot" data-op="trophy">奖杯全满 229/229</button></div>
          <div class="row"><button class="b" data-op="max">星辰/包满配</button><button class="b" data-op="gift">礼物清零</button></div>
          <div class="row"><button class="b" data-op="backup">备份</button><button class="b" data-op="restore">还原</button></div>
          <div class="hint">自定义等级（会写入存档并刷新）</div>
          <div class="row one"><input id="lv" placeholder="999999999" inputmode="numeric"><button class="b" data-op="level">设置等级</button></div>
          <div class="row one"><button class="b" data-op="peek">透视当前概率</button></div>
          <div class="stat" id="stat">就绪。点按钮即可，改动会自动刷新页面。</div>
        </section>
        <button class="fab" id="fab" title="抽卡助手">秘技<span class="tag">v${VERSION}</span></button>
      </div>
      <div class="toast" id="toast"></div>`;
    host.dataset.version = VERSION;

    const $ = sel => root.querySelector(sel);
    const panel = $('#panel'), fab = $('#fab'), stat = $('#stat'), toastEl = $('#toast');
    let toastTimer = 0;
    const toast = t => {
      toastEl.textContent = t;
      toastEl.classList.add('on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('on'), 5200);
    };
    const say = t => {
      stat.textContent = t;
      stat.scrollTop = 0;
    };
    const openPanel = () => { panel.hidden = false; fab.style.display = 'none'; };
    const closePanel = () => { panel.hidden = true; fab.style.display = 'grid'; };

    fab.addEventListener('click', openPanel);
    $('#close').addEventListener('click', closePanel);
    addEventListener('keydown', e => {
      if (e.ctrlKey && e.altKey && (e.key === 'g' || e.key === 'G')) {
        e.preventDefault();
        panel.hidden ? openPanel() : closePanel();
      }
      if (e.key === 'Escape' && !panel.hidden) closePanel();
    }, true);

    const refreshHead = async () => {
      try {
        const s = read();
        $('#ownN').textContent = (s.keys || []).length;
      } catch (err) {
        $('#ownN').textContent = '异常';
        say('存档读取失败：' + (err.message || String(err)) + '。请先通过网站自身的存档导出功能保存原始数据，再尝试恢复。');
      }
      try {
        const p = await pool();
        $('#poolN').textContent = p.cards.id.length;
      } catch (err) {
        $('#poolN').textContent = '读取失败';
      }
    };
    refreshHead();

    const run = async fn => {
      try {
        say('执行中…');
        const msg = await fn();
        say(msg);
        try { sessionStorage.setItem(TOAST_KEY, msg); } catch (e) {}
        setTimeout(() => location.reload(), 420);
      } catch (err) {
        const m = err && err.message ? err.message : String(err);
        say('失败：' + m);
        toast('失败：' + m);
      }
    };

    root.addEventListener('click', e => {
      const btn = e.target.closest('[data-op]');
      if (!btn) return;
      const op = btn.dataset.op;
      if (op === 'lock') return run(() => ops.lock($('#q').value));
      if (op === 'pity') return run(async () => ops.pity());
      if (op === 'ur') return run(() => ops.allUR());
      if (op === 'full') return run(() => ops.full($('#lv').value));
      if (op === 'level') return run(async () => ops.level($('#lv').value));
      if (op === 'trophy') return run(() => ops.trophy($('#lv').value));
      if (op === 'max') return run(async () => ops.max());
      if (op === 'gift') return run(async () => ops.gift());
      if (op === 'backup') return run(async () => ops.backup());
      if (op === 'restore') {
        if (!confirm('确定从手动备份恢复？当前存档会先另存为恢复前快照。')) return;
        return run(async () => ops.restore());
      }
      if (op === 'peek') { say(peek()); return; }
    });

    $('#q').addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      run(() => ops.lock($('#q').value));
    });

    try {
      const msg = sessionStorage.getItem(TOAST_KEY);
      if (msg) { sessionStorage.removeItem(TOAST_KEY); setTimeout(() => toast(msg), 500); }
    } catch (e) {}

    /* 重载后自动展开一次，避免"装好了却看不见" */
    let first = true;
    try {
      first = sessionStorage.getItem(OPEN_KEY) !== '1';
      sessionStorage.setItem(OPEN_KEY, '1');
    } catch (e) {}
    if (first) openPanel();
    else { closePanel(); setTimeout(() => toast('抽卡助手已就绪，右下角「秘技」按钮可展开'), 800); }

    console.log('[抽卡助手 v' + VERSION + '] 已注入，卡池接口 /data/cards.json，存档键 ' + SAVE_KEY);
  };

  const boot = () => {
    if (!document.body) { setTimeout(boot, 100); return; }
    build();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
