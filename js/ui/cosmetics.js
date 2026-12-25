// NEON DODGE — cosmetics screen. Previews are generated as inline SVG (no image files).
import { SKINS } from '../data/config.js';
import { setText, setDisabled } from './dom.js';

function starPoints(cx, cy, outer, inner, points = 5) {
  const out = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    out.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return out.join(' ');
}

function hexPoints(cx, cy, r) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 - Math.PI / 6;
    out.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return out.join(' ');
}

export function skinPreviewSvg(skin) {
  const id = `nd-grad-${skin.id}`;
  const c = 32;
  let shape = '';
  switch (skin.shape) {
    case 'diamond':
      shape = `<polygon points="32,7 55,32 32,57 9,32" fill="url(#${id})" stroke="${skin.secondary}" stroke-width="2"/>`;
      break;
    case 'star':
      shape = `<polygon points="${starPoints(c, c, 25, 11)}" fill="url(#${id})" stroke="${skin.secondary}" stroke-width="2"/>`;
      break;
    case 'hex':
      shape = `<polygon points="${hexPoints(c, c, 23)}" fill="url(#${id})" stroke="${skin.secondary}" stroke-width="2"/>`;
      break;
    case 'prism':
      shape = `<polygon points="32,6 56,52 8,52" fill="url(#${id})" stroke="${skin.secondary}" stroke-width="2"/>`;
      break;
    default:
      shape = `<circle cx="32" cy="32" r="19" fill="url(#${id})" stroke="${skin.secondary}" stroke-width="2"/>`;
  }
  const accentRing = skin.shape === 'prism'
    ? `<circle cx="32" cy="32" r="28" fill="none" stroke="url(#${id})" stroke-width="2.5" stroke-dasharray="7 5" opacity="0.9"/>`
    : `<circle cx="32" cy="32" r="28" fill="none" stroke="${skin.accent}" stroke-width="1.6" stroke-dasharray="6 5" opacity="0.85"/>`;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <radialGradient id="${id}" cx="40%" cy="35%" r="72%">
        <stop offset="0" stop-color="#FFFFFF"/>
        <stop offset="0.35" stop-color="${skin.secondary}"/>
        <stop offset="0.75" stop-color="${skin.primary}"/>
        <stop offset="1" stop-color="#101629"/>
      </radialGradient>
    </defs>
    ${accentRing}
    ${shape}
    <circle cx="32" cy="32" r="7" fill="none" stroke="${skin.secondary}" stroke-width="1.6" opacity="0.9"/>
  </svg>`;
}

export function createCosmetics({ els, t, onSelect, onBuy, onReward }) {
  let rewardBusy = false;

  function render(save) {
    if (els.tokens) setText(els.tokens, t('cosmetics.tokens', { n: save.tokens }));
    if (!els.list) return;
    els.list.textContent = '';
    for (const skin of SKINS) {
      const card = document.createElement('div');
      card.className = 'cos-card';
      const selected = save.cosmetics.selected === skin.id;
      const owned = save.cosmetics.unlocked.includes(skin.id);
      if (selected) card.classList.add('selected');

      const preview = document.createElement('div');
      preview.className = 'cos-preview';
      preview.innerHTML = skinPreviewSvg(skin);

      const name = document.createElement('div');
      name.className = 'cos-name';
      name.textContent = t(`skin.${skin.id}.name`);

      const desc = document.createElement('div');
      desc.className = 'cos-desc';
      desc.textContent = t(`skin.${skin.id}.desc`);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      if (selected) {
        btn.textContent = t('cosmetics.selected');
        btn.classList.add('selected-btn');
        btn.setAttribute('aria-pressed', 'true');
      } else if (owned) {
        btn.textContent = t('cosmetics.select');
        btn.classList.add('owned-btn');
        btn.addEventListener('click', () => onSelect && onSelect(skin.id));
      } else {
        const affordable = save.tokens >= skin.cost;
        btn.textContent = affordable ? t('cosmetics.buy', { n: skin.cost }) : t('cosmetics.locked');
        btn.classList.add('locked-btn');
        btn.addEventListener('click', () => onBuy && onBuy(skin.id));
      }

      card.append(preview, name, desc, btn);
      els.list.appendChild(card);
    }
    if (els.rewardBtn) setDisabled(els.rewardBtn, rewardBusy);
  }

  function setRewardBusy(busy) {
    rewardBusy = !!busy;
    if (els.rewardBtn) setDisabled(els.rewardBtn, rewardBusy);
  }

  if (els.rewardBtn) {
    els.rewardBtn.addEventListener('click', () => { if (!rewardBusy && onReward) onReward(); });
  }

  return { render, setRewardBusy };
}
