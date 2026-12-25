// NEON DODGE — settings screen: sound, music, volume, graphics quality, language, reset.
import { setText } from './dom.js';

export function createSettings({ els, t, onChange, onReset }) {
  function setToggle(btn, on) {
    if (!btn) return;
    btn.classList.toggle('on', !!on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    const txt = btn.querySelector('.toggle-text');
    if (txt) txt.textContent = t(on ? 'common.on' : 'common.off');
  }

  function fillSelect(select, options, value) {
    if (!select) return;
    select.textContent = '';
    for (const [val, label] of options) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      select.appendChild(opt);
    }
    select.value = value;
  }

  function render(save) {
    const s = save.settings;
    setToggle(els.soundToggle, s.sound);
    setToggle(els.musicToggle, s.music);
    if (els.volume) els.volume.value = String(Math.round(s.volume * 100));
    if (els.musicVolume) els.musicVolume.value = String(Math.round((s.musicVolume ?? 0.55) * 100));
    fillSelect(els.quality, [
      ['auto', t('settings.qualityAuto')],
      ['low', t('settings.qualityLow')],
      ['medium', t('settings.qualityMedium')],
      ['high', t('settings.qualityHigh')],
    ], s.quality);
    fillSelect(els.lang, [
      ['auto', t('settings.langAuto')],
      ['ru', t('settings.langRu')],
      ['en', t('settings.langEn')],
    ], s.lang);
  }

  if (els.soundToggle) {
    els.soundToggle.addEventListener('click', () => {
      const next = !els.soundToggle.classList.contains('on');
      onChange('sound', next);
    });
  }
  if (els.musicToggle) {
    els.musicToggle.addEventListener('click', () => {
      const next = !els.musicToggle.classList.contains('on');
      onChange('music', next);
    });
  }
  if (els.volume) {
    els.volume.addEventListener('input', () => {
      onChange('volume', Math.max(0, Math.min(100, Number(els.volume.value) || 0)) / 100);
    });
  }
  if (els.musicVolume) {
    els.musicVolume.addEventListener('input', () => {
      onChange('musicVolume', Math.max(0, Math.min(100, Number(els.musicVolume.value) || 0)) / 100);
    });
  }
  if (els.quality) {
    els.quality.addEventListener('change', () => onChange('quality', els.quality.value));
  }
  if (els.lang) {
    els.lang.addEventListener('change', () => onChange('lang', els.lang.value));
  }
  if (els.resetBtn) {
    els.resetBtn.addEventListener('click', () => onReset && onReset());
  }

  return { render };
}
