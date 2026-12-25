// NEON DODGE — leaderboard screen: world TOP-20 (Yandex Games) and local history.
// Local data is always clearly separated from platform data. No avatar images are used.
import { setText, setHidden, setDisabled, toggleClass } from './dom.js';
import { formatTime } from '../core/difficulty.js';
import { fetchLeaderboard } from '../platform/yandex-leaderboard.js';

function reasonText(t, reason) {
  switch (reason) {
    case 'offline': return t('leaderboard.offline');
    case 'network': return t('leaderboard.offline');
    case 'not_configured': return t('leaderboard.notConfigured');
    default: return t('leaderboard.error');
  }
}

export function createLeaderboard({ els, t, getSave, getBest, getLang, isSdkReady, isAuthorized, getPlayerName, onLogin }) {
  let tab = 'world';
  let world = null;
  let loading = false;
  let errorReason = null;
  let loginBusy = false;
  let requestSeq = 0;

  function formatDate(ts) {
    try {
      const locale = getLang() === 'ru' ? 'ru-RU' : 'en-US';
      return new Date(ts).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    } catch (e) {
      return '';
    }
  }

  function renderStatus() {
    const el = els.status;
    if (!el) return;
    el.textContent = '';
    el.className = 'lb-status';
    let text = '';
    let cls = '';
    let retry = false;

    if (loading) {
      text = t('leaderboard.loading');
    } else if (errorReason) {
      text = reasonText(t, errorReason);
      cls = 'error';
      retry = true;
    } else if (!isSdkReady()) {
      text = t('leaderboard.unavailable');
      cls = 'error';
    } else if (world && world.entries.length === 0) {
      text = t('leaderboard.empty');
    } else if (isAuthorized()) {
      text = t('leaderboard.loggedIn', { name: getPlayerName() || '—' });
      cls = 'ok';
    }
    if (cls) el.classList.add(cls);
    if (text) {
      const span = document.createElement('span');
      span.textContent = text;
      el.appendChild(span);
    }
    if (retry) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-small';
      btn.textContent = t('leaderboard.retry');
      btn.addEventListener('click', () => refresh(true));
      el.appendChild(document.createTextNode(' '));
      el.appendChild(btn);
    }
  }

  function renderYour() {
    const el = els.your;
    if (!el) return;
    if (world && world.userRank > 0) {
      el.classList.remove('hidden');
      el.textContent = '';
      const label = document.createElement('span');
      label.className = 'your-label';
      label.textContent = t('leaderboard.yourRank');
      const rank = document.createElement('span');
      rank.className = 'your-rank';
      rank.textContent = `#${world.userRank}`;
      const mine = world.entries.find((e) => e.isYou);
      const score = document.createElement('span');
      score.className = 'your-score';
      score.textContent = String(mine ? mine.score : getBest());
      el.append(label, rank, score);
    } else {
      el.classList.add('hidden');
    }
  }

  function renderList() {
    const list = els.list;
    if (!list) return;
    list.textContent = '';
    if (!world || !world.entries || world.entries.length === 0) return;
    for (const e of world.entries) {
      const row = document.createElement('div');
      row.className = 'lb-row';
      if (e.rank >= 1 && e.rank <= 3) row.classList.add(`top${e.rank}`);
      if (e.isYou) row.classList.add('you');

      const rank = document.createElement('span');
      rank.className = 'lb-rank';
      rank.textContent = e.rank > 0 ? `#${e.rank}` : '—';

      const name = document.createElement('span');
      name.className = 'lb-name';
      name.textContent = e.name || (e.isYou ? t('leaderboard.you') : '—');
      if (e.isYou) {
        const tag = document.createElement('span');
        tag.className = 'you-tag';
        tag.textContent = t('leaderboard.you');
        name.appendChild(tag);
      }

      const score = document.createElement('span');
      score.className = 'lb-score';
      score.textContent = String(e.score);

      row.append(rank, name, score);
      list.appendChild(row);
    }
  }

  function renderGuest() {
    const el = els.guest;
    if (!el) return;
    const show = isSdkReady() && !isAuthorized();
    el.classList.toggle('hidden', !show);
    if (els.loginBtn) {
      const label = els.loginBtn.querySelector('span') || els.loginBtn;
      label.textContent = loginBusy ? t('leaderboard.loginWorking') : t('leaderboard.login');
      setDisabled(els.loginBtn, loginBusy);
    }
  }

  function renderWorld() {
    renderStatus();
    renderYour();
    renderList();
    renderGuest();
  }

  function renderLocal() {
    const save = getSave();
    if (els.localStats) {
      els.localStats.textContent = '';
      const stats = [
        [t('leaderboard.localBest'), String(save.bestScore)],
        [t('leaderboard.localRuns'), String(save.runs)],
        [t('leaderboard.localOrbs'), String(save.totalOrbs)],
        [t('leaderboard.localDodged'), String(save.totalDodged)],
      ];
      for (const [label, value] of stats) {
        const card = document.createElement('div');
        card.className = 'stat-card';
        const l = document.createElement('span');
        l.className = 'stat-label';
        l.textContent = label;
        const v = document.createElement('span');
        v.className = 'stat-value';
        v.textContent = value;
        card.append(l, v);
        els.localStats.appendChild(card);
      }
    }
    if (els.localHistory) {
      els.localHistory.textContent = '';
      if (!save.history || save.history.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'lb-empty';
        empty.textContent = t('leaderboard.noHistory');
        els.localHistory.appendChild(empty);
      } else {
        for (const h of save.history) {
          const row = document.createElement('div');
          row.className = 'lb-history-row';
          const left = document.createElement('span');
          left.className = 'h-score';
          left.textContent = `${h.score}`;
          const mid = document.createElement('span');
          mid.className = 'h-time';
          mid.textContent = formatTime(h.time);
          const right = document.createElement('span');
          right.className = 'h-time';
          right.textContent = formatDate(h.date);
          row.append(left, mid, right);
          els.localHistory.appendChild(row);
        }
      }
    }
  }

  function switchTab(next) {
    tab = next === 'local' ? 'local' : 'world';
    toggleClass(els.tabWorld, 'active', tab === 'world');
    toggleClass(els.tabLocal, 'active', tab === 'local');
    setHidden(els.worldPane, tab !== 'world');
    setHidden(els.localPane, tab !== 'local');
    if (tab === 'local') renderLocal();
    else renderWorld();
  }

  async function refresh(force = false) {
    if (loading) return;
    const seq = ++requestSeq;
    loading = true;
    errorReason = null;
    renderWorld();
    let res;
    try {
      res = await fetchLeaderboard({ force: !!force });
    } catch (e) {
      res = { ok: false, reason: 'error' };
    }
    if (seq !== requestSeq) return;
    loading = false;
    if (res && res.ok) {
      world = res;
      errorReason = null;
    } else {
      world = null;
      errorReason = res && res.reason ? res.reason : 'error';
    }
    renderWorld();
  }

  async function handleLogin() {
    if (loginBusy) return;
    loginBusy = true;
    renderGuest();
    let res = { ok: false };
    try {
      res = await onLogin();
    } catch (e) {
      res = { ok: false };
    }
    loginBusy = false;
    renderGuest();
    if (res && res.ok) {
      await refresh(true);
    }
  }

  function open() {
    tab = 'world';
    switchTab('world');
    renderLocal();
    refresh(false);
  }

  function refreshLabels() {
    if (tab === 'local') renderLocal();
    else renderWorld();
    renderLocal();
  }

  if (els.tabWorld) els.tabWorld.addEventListener('click', () => switchTab('world'));
  if (els.tabLocal) els.tabLocal.addEventListener('click', () => switchTab('local'));
  if (els.refreshBtn) els.refreshBtn.addEventListener('click', () => { if (tab === 'world') refresh(true); else renderLocal(); });
  if (els.loginBtn) els.loginBtn.addEventListener('click', handleLogin);

  return { open, refresh, refreshLabels, switchTab };
}
