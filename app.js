import { printSiteswap } from './suggest.js';
import { suggestUnified, fromLegacySiteswap, parseMixed, isValidMhn } from './mhn.js';
import { randomSiteswap } from './random_siteswap.js';
import { decomposeMhnOrbits } from './orbits.js';
import {
  startAnimation,
  setMhn,
  recolorByOrbit,
  recolorRandomly,
  setPace,
  getOrbitColors,
} from './anim.js';
import { createAutocomplete } from './autocomplete.js';
import { buildOrbitGraphModelFromMhn, renderOrbitGraph } from './orbits_graph.js';
import { computeGroundTransitions } from './transitions.js';
import { createPatternStore } from './storage.js';

const MAX_EXTRA_STEPS = 10;

let suggestbox;
let store;
let copyResetTimer = null;

let currentPattern = '';
let currentMhn = null;
let currentDecomposed = null;
let currentSuggestionMode = '';
let lastPrefix = '';
let lastAddedBeats = 0;
let hasInputError = false;
let extraSuffixSteps = 0;

async function copyToClipboard() {
  if (hasInputError || !currentPattern) {
    return;
  }
  const text = currentPattern;
  let copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    } else {
      copied = fallbackCopy(text);
    }
  } catch {
    copied = fallbackCopy(text);
  }

  const button = document.getElementById('copy');
  button.textContent = copied ? 'Copied!' : 'Copy failed';
  if (copyResetTimer !== null) {
    clearTimeout(copyResetTimer);
  }
  copyResetTimer = setTimeout(() => {
    button.textContent = 'Copy';
    copyResetTimer = null;
  }, 1500);
}

function fallbackCopy(text) {
  const el = document.createElement('textarea');
  el.value = text;
  el.setAttribute('readonly', '');
  el.style.position = 'absolute';
  el.style.left = '-9999px';
  document.body.appendChild(el);
  const sel = document.getSelection();
  const prevRange = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
  el.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(el);
  if (sel) {
    sel.removeAllRanges();
    if (prevRange) {
      sel.addRange(prevRange);
    }
  }
  return ok;
}

function showError(message) {
  const errorBox = document.getElementById('error');
  const errorText = document.getElementById('error-text');
  errorText.textContent = message;
  errorBox.classList.remove('is-empty');
}

function hideError() {
  const errorBox = document.getElementById('error');
  const errorText = document.getElementById('error-text');
  errorText.textContent = '';
  errorBox.classList.add('is-empty');
}

function updateCompletionBar(prefix, fullPattern, stale = false) {
  const bar = document.getElementById('completion-bar');
  const prefixEl = document.getElementById('completion-prefix');
  const suffixEl = document.getElementById('completion-suffix');
  const badge = document.getElementById('completion-badge');
  if (!bar) {
    return;
  }

  if (stale || !fullPattern) {
    prefixEl.textContent = prefix || '';
    suffixEl.textContent = '';
    badge.hidden = true;
    bar.disabled = true;
    return;
  }

  const hasSuffix = fullPattern.length > prefix.length && fullPattern.startsWith(prefix);
  if (hasSuffix) {
    prefixEl.textContent = prefix;
    suffixEl.textContent = fullPattern.slice(prefix.length);
    badge.textContent = prefix ? 'Accept' : 'Use';
    badge.hidden = false;
    bar.disabled = false;
  } else {
    prefixEl.textContent = fullPattern;
    suffixEl.textContent = '';
    badge.hidden = true;
    bar.disabled = true;
  }
}

function setStaleState(stale) {
  hasInputError = stale;
  document.getElementById('copy').disabled = stale || !currentPattern;
  updateStarButton();

  const staleTargets = [
    document.querySelector('.animator-column'),
    document.getElementById('orbits-graph'),
    document.getElementById('transitions-section'),
  ];
  for (const el of staleTargets) {
    if (el) {
      el.classList.toggle('is-stale', stale);
    }
  }
}

function updateStarButton() {
  const btn = document.getElementById('star');
  const starred = store.isStarred(currentPattern);
  btn.setAttribute('aria-pressed', String(starred));
  btn.textContent = starred ? '\u2605 Starred' : '\u2606 Star';
  btn.disabled = hasInputError || !currentPattern;
}

function updateStepperUI(hasPrefix, addedBeats = 0, hasError = false, lockedByStar = false) {
  const shorterBtn = document.getElementById('suffix-shorter');
  const longerBtn = document.getElementById('suffix-longer');
  const label = document.getElementById('suffix-label');

  if (!hasPrefix) {
    shorterBtn.disabled = true;
    longerBtn.disabled = true;
    label.textContent = 'Random';
    label.title = 'Enter a prefix to adjust suffix length';
    return;
  }

  shorterBtn.disabled = extraSuffixSteps <= 0;
  longerBtn.disabled = hasError || lockedByStar || extraSuffixSteps >= MAX_EXTRA_STEPS;
  label.textContent = extraSuffixSteps === 0 ? 'Shortest' : `+${extraSuffixSteps} step${extraSuffixSteps === 1 ? '' : 's'}`;
  label.title = hasError ? '' : (lockedByStar ? "Pattern ends with '*'" : `Added ${addedBeats} beat${addedBeats === 1 ? '' : 's'}`);
}

function syncUrlState(prefix, modeKey, fullPattern) {
  try {
    const url = new URL(window.location.href);
    if (prefix) {
      url.searchParams.set('prefix', prefix);
      if (modeKey === 'vanilla') {
        url.searchParams.set('mode', 'vanilla');
      } else {
        url.searchParams.delete('mode');
      }
      if (fullPattern && fullPattern !== prefix) {
        url.searchParams.set('pattern', fullPattern);
      } else {
        url.searchParams.delete('pattern');
      }
    } else {
      url.searchParams.delete('prefix');
      url.searchParams.delete('mode');
      url.searchParams.delete('pattern');
    }
    const next = url.pathname + url.search + url.hash;
    const cur = window.location.pathname + window.location.search + window.location.hash;
    if (next !== cur) {
      window.history.replaceState(null, '', next);
    }
  } catch {
    // Ignore history errors in restricted origins (e.g. sandboxed iframes).
  }
}

function renderCurrentOrbitGraph() {
  const container = document.getElementById('orbits-graph');
  if (!currentMhn) {
    container.replaceChildren();
    return;
  }
  const model = buildOrbitGraphModelFromMhn(currentMhn, getOrbitColors(), currentDecomposed);
  renderOrbitGraph(container, model);
}

function renderCurrentTransitions() {
  const container = document.getElementById('transitions-body');
  if (!container) {
    return;
  }
  if (!currentMhn) {
    container.replaceChildren();
    return;
  }

  const info = computeGroundTransitions(currentMhn);
  container.replaceChildren();

  if (info.balls === 0) {
    const note = document.createElement('p');
    note.className = 'muted-note';
    note.textContent = '0 balls (no transitions).';
    container.appendChild(note);
    return;
  }

  if (info.isGroundState) {
    const note = document.createElement('p');
    note.className = 'muted-note';
    note.append('Ground state (');
    const code = document.createElement('code');
    code.className = 'transition-code';
    code.textContent = info.baseLabel;
    note.append(code, ')');
    container.appendChild(note);
    return;
  }

  const list = document.createElement('div');
  list.className = 'transitions-list';

  const makeRow = (labelText, value) => {
    const row = document.createElement('div');
    row.className = 'transition-row';
    const label = document.createElement('span');
    label.className = 'transition-label';
    label.textContent = labelText;
    row.appendChild(label);

    if (value !== null) {
      const code = document.createElement('code');
      code.className = 'transition-code';
      code.textContent = value;
      row.appendChild(code);
    } else {
      const none = document.createElement('span');
      none.className = 'muted-note';
      none.textContent = 'requires throws > z';
      row.appendChild(none);
    }
    return row;
  };

  list.appendChild(makeRow(`From ${info.baseLabel}:`, info.entry));
  list.appendChild(makeRow(`To ${info.baseLabel}:`, info.exit));
  container.appendChild(list);
}

function renderStarredList() {
  const container = document.getElementById('starred-list');
  container.replaceChildren();
  const patterns = store.getStarred();
  if (patterns.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'muted-note';
    empty.textContent = 'Click Star to save patterns here.';
    container.appendChild(empty);
    return;
  }

  for (const pattern of patterns) {
    const wrap = document.createElement('span');
    wrap.className = 'pattern-chip-wrap';

    const loadBtn = document.createElement('button');
    loadBtn.type = 'button';
    loadBtn.className = 'pattern-chip';
    loadBtn.textContent = pattern;
    loadBtn.addEventListener('click', () => {
      extraSuffixSteps = 0;
      suggestbox.setText(pattern);
      updateSuggestion(pattern, { forceRefresh: true });
      suggestbox.focus();
    });
    wrap.appendChild(loadBtn);

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'pattern-chip-remove';
    rmBtn.setAttribute('aria-label', `Unstar ${pattern}`);
    rmBtn.textContent = '\u00d7';
    rmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      store.removeStar(pattern);
      updateStarButton();
      renderStarredList();
    });
    wrap.appendChild(rmBtn);

    container.appendChild(wrap);
  }
}

function applyPattern(prefix, fullPattern, mhn, modeKey, addedBeats) {
  const decomposed = decomposeMhnOrbits(mhn);
  currentPattern = fullPattern;
  currentMhn = mhn;
  currentDecomposed = decomposed;
  currentSuggestionMode = modeKey;
  lastPrefix = prefix;
  lastAddedBeats = addedBeats;

  suggestbox.setSuggestion(fullPattern);
  updateCompletionBar(prefix, fullPattern, false);
  hideError();
  setStaleState(false);
  updateStepperUI(Boolean(prefix), addedBeats, false, Boolean(mhn.switchRepeat));
  syncUrlState(prefix, modeKey, fullPattern);

  const colorByOrbit = document.getElementById('by_orbit').checked;
  setMhn(mhn, colorByOrbit, decomposed);
  renderCurrentOrbitGraph();
  renderCurrentTransitions();
}

function updateSuggestion(prefix, { forceRefresh = false, rollbackStepsTo = null } = {}) {
  const vanilla = document.getElementById('vanilla').checked;
  const modeKey = vanilla ? 'vanilla' : 'multiplex';

  // Keep the current completion stable while the user types forward into it.
  if (
    !forceRefresh &&
    prefix &&
    lastPrefix &&
    !hasInputError &&
    currentPattern &&
    currentMhn &&
    currentSuggestionMode === modeKey &&
    prefix.length >= lastPrefix.length &&
    currentPattern.startsWith(prefix)
  ) {
    lastPrefix = prefix;
    suggestbox.setSuggestion(currentPattern);
    updateCompletionBar(prefix, currentPattern, false);
    hideError();
    setStaleState(false);
    updateStepperUI(true, lastAddedBeats, false, Boolean(currentMhn.switchRepeat));
    syncUrlState(prefix, modeKey, currentPattern);
    return;
  }

  let suffix;
  let mhn;
  let addedBeats = 0;

  if (!prefix) {
    extraSuffixSteps = 0;
    const sync = Math.random() < 0.5;
    const siteswap = randomSiteswap(vanilla, sync);
    suffix = printSiteswap(siteswap, sync);
    mhn = fromLegacySiteswap(siteswap, sync);
  } else {
    const result = suggestUnified(prefix, !vanilla, extraSuffixSteps);
    if (result.error !== undefined) {
      if (rollbackStepsTo !== null) {
        extraSuffixSteps = rollbackStepsTo;
        showError(result.error);
        updateStepperUI(true, lastAddedBeats, true);
        return;
      }
      lastPrefix = '';
      suggestbox.setSuggestion('');
      updateCompletionBar(prefix, '', true);
      showError(result.error);
      setStaleState(true);
      updateStepperUI(true, 0, true);
      syncUrlState(prefix, modeKey, '');
      return;
    }
    suffix = result.suffix;
    mhn = result.mhn;
    addedBeats = result.addedBeats;
  }

  applyPattern(prefix, prefix + suffix, mhn, modeKey, addedBeats);
}

function initApp() {
  store = createPatternStore();

  suggestbox = createAutocomplete(document.getElementById('input'), {
    placeholder: 'Type a siteswap (Tab or Enter to accept)',
    onChange: (txt) => {
      extraSuffixSteps = 0;
      updateSuggestion(txt);
    },
  });
  suggestbox.focus();

  document.getElementById('completion-bar').addEventListener('click', () => {
    if (!hasInputError) {
      suggestbox.accept();
      suggestbox.focus();
    }
  });

  for (const radio of document.querySelectorAll('input[name="options"]')) {
    radio.addEventListener('change', () => {
      extraSuffixSteps = 0;
      updateSuggestion(suggestbox.getText(), { forceRefresh: true });
    });
  }

  for (const radio of document.querySelectorAll('input[name="colors"]')) {
    radio.addEventListener('change', () => {
      if (document.getElementById('by_orbit').checked) {
        recolorByOrbit();
      } else {
        recolorRandomly();
      }
      renderCurrentOrbitGraph();
    });
  }

  document.getElementById('randomize').addEventListener('click', () => {
    updateSuggestion(suggestbox.getText(), { forceRefresh: true });
  });

  document.getElementById('copy').addEventListener('click', copyToClipboard);

  document.getElementById('star').addEventListener('click', () => {
    if (hasInputError || !currentPattern) {
      return;
    }
    store.toggleStar(currentPattern);
    updateStarButton();
    renderStarredList();
  });

  document.getElementById('suffix-shorter').addEventListener('click', () => {
    if (extraSuffixSteps > 0) {
      extraSuffixSteps -= 1;
      updateSuggestion(suggestbox.getText(), { forceRefresh: true });
    }
  });

  document.getElementById('suffix-longer').addEventListener('click', () => {
    const prefix = suggestbox.getText();
    if (!prefix || extraSuffixSteps >= MAX_EXTRA_STEPS) {
      return;
    }
    const prevSteps = extraSuffixSteps;
    extraSuffixSteps += 1;
    updateSuggestion(prefix, { forceRefresh: true, rollbackStepsTo: prevSteps });
  });

  const speedSlider = document.getElementById('animation_speed');
  const speedValue = document.getElementById('speed-value');
  const syncSpeed = () => {
    const val = Number(speedSlider.value);
    speedValue.textContent = String(val);
    setPace(val / 160);
  };
  speedSlider.addEventListener('input', syncSpeed);
  syncSpeed();

  renderStarredList();

  const urlParams = new URLSearchParams(window.location.search);
  const urlMode = urlParams.get('mode');
  if (urlMode === 'vanilla') {
    document.getElementById('vanilla').checked = true;
  } else if (urlMode === 'multiplex') {
    document.getElementById('multiplex').checked = true;
  }

  const initialPrefix = urlParams.get('prefix') || '';
  const initialPattern = urlParams.get('pattern') || '';
  if (initialPrefix) {
    suggestbox.setText(initialPrefix);
  }

  const modeKey = document.getElementById('vanilla').checked ? 'vanilla' : 'multiplex';
  let loadedExactUrlPattern = false;
  if (initialPattern && initialPattern.startsWith(initialPrefix)) {
    const parsedUrl = parseMixed(initialPattern);
    if (parsedUrl.error === undefined && isValidMhn(parsedUrl)) {
      applyPattern(initialPrefix, initialPattern, parsedUrl, modeKey, 0);
      loadedExactUrlPattern = true;
    }
  }
  if (!loadedExactUrlPattern) {
    updateSuggestion(initialPrefix);
  }

  startAnimation(document.getElementById('canvas'));

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
