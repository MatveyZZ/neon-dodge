// NEON DODGE — interactive tutorial overlay (3 short steps, skippable).
import { setText, setHidden } from './dom.js';

export function createTutorial({ els, t, isCoarse, onSkip, onNext }) {
  let step = 1;

  function render() {
    const mobile = isCoarse();
    setText(els.stepLabel, `${step}/3`);
    if (step === 1) {
      setText(els.title, t('tutorial.step1Title'));
      setText(els.text, mobile ? t('tutorial.step1Mobile') : t('tutorial.step1Text'));
      setText(els.progress, '');
      setHidden(els.nextBtn, true);
    } else if (step === 2) {
      setText(els.title, t('tutorial.step2Title'));
      setText(els.text, t('tutorial.step2Text'));
      setText(els.progress, '');
      setHidden(els.nextBtn, true);
    } else {
      setText(els.title, t('tutorial.step3Title'));
      setText(els.text, t('tutorial.step3Text'));
      setText(els.progress, '');
      setHidden(els.nextBtn, false);
      setText(els.nextLabel, t('tutorial.start'));
    }
  }

  function setStep(next) {
    step = next;
    render();
  }

  function setProgress(orbs) {
    if (step === 1) setText(els.progress, t('tutorial.orbs', { n: Math.min(2, orbs) }));
  }

  function showHitHint() {
    if (step === 2) setText(els.progress, t('tutorial.dodgeHint'));
  }

  function show() {
    els.overlay.classList.remove('hidden');
  }

  function hide() {
    els.overlay.classList.add('hidden');
  }

  function refresh() {
    render();
  }

  if (els.skipBtn) els.skipBtn.addEventListener('click', () => onSkip && onSkip());
  if (els.nextBtn) els.nextBtn.addEventListener('click', () => onNext && onNext());

  return { setStep, setProgress, showHitHint, show, hide, refresh, getStep: () => step };
}
