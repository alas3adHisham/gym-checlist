import {
  NOTE_FIELDS, setId, parseWeight, parseWhole, makeBackup, parseBackup, isSelection,
  extendProgram, isWeekCount
} from './logic.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const REPS_NOTE = {
  pallof: 'Ten total reps per set, five per side.',
  brace: 'Each rep is a three-second hold.'
};
const NOTE_LABELS = {
  settings: 'Machine settings',
  comfort: 'What felt comfortable',
  soreness: 'Soreness or setup questions'
};

let source;   // program.json exactly as supplied
let program;  // the supplied weeks, repeated for every added block
let selection = { week: 1, day: 1 };
let rows = [];   // the set rows on screen
let cards = [];  // the exercise cards on screen

/** Small DOM builder. Text always goes in as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node && !key.startsWith('aria-')) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

const getWeek = number => program.weeks.find(w => w.week === number);
const getDay = () => getWeek(selection.week).days.find(d => d.day === selection.day);
const setIds = (week, day) => day.moves.flatMap(move =>
  Array.from({ length: program.targetSets }, (_, i) => setId(week, day.day, move.id, i + 1)));
const countDone = ids => ids.filter(id => store.confirmed('sets', id)?.done).length;
const now = () => new Date().toISOString();

/* ---------- Added weeks ---------- */

/** Applies the stored number of weeks. Returns true if it changed. */
function applyWeeks() {
  const stored = store.current('meta', 'program')?.weeks;
  const count = isWeekCount(stored, source) ? stored : source.weeks.length;
  if (program?.weeks.length === count) return false;
  program = extendProgram(source, count);
  if (!isSelection(selection, program)) selection = { week: 1, day: 1 };
  return true;
}

function addWeeks(count) {
  store.save('meta', 'program', { id: 'program' }, { weeks: count });
  applyWeeks();
  renderNav();
  renderDay();
  $('dayTitle').focus({ preventScroll: true });
}

/* ---------- Navigation ---------- */

function renderNav() {
  $('weekSelect').replaceChildren(...program.weeks.map(w =>
    el('option', { value: w.week }, `Week ${w.week} • ${w.priority}`)));
  $('days').replaceChildren(...getWeek(1).days.map(d => {
    const button = el('button', { type: 'button', className: 'day' },
      el('span', {}, d.name.slice(0, 3)), el('small'));
    button.addEventListener('click', () => select(selection.week, d.day));
    return button;
  }));
}

function updateNav() {
  $('weekSelect').value = selection.week;
  getWeek(selection.week).days.forEach((d, i) => {
    const button = $('days').children[i];
    const ids = setIds(selection.week, d);
    const complete = ids.length > 0 && countDone(ids) === ids.length;
    const label = complete ? 'Done' : { focus: 'Focus', light: 'Light', rest: 'Rest' }[d.type];
    button.lastChild.textContent = label;
    button.classList.toggle('complete', complete);
    button.setAttribute('aria-pressed', d.day === selection.day);
    button.setAttribute('aria-label', `${d.name}, ${label}`);
  });
}

function select(week, day) {
  if (week === selection.week && day === selection.day) return;
  selection = { week, day };
  store.save('meta', 'selection', { id: 'selection' }, selection);
  renderDay();
}

/* ---------- Day screen ---------- */

function renderDay() {
  const week = getWeek(selection.week);
  const day = getDay();
  rows = [];
  cards = [];
  $('where').textContent = `Week ${week.week} ${day.name.slice(0, 3)}`;
  const parts = day.type === 'rest' ? restDay(week) : workout(week, day);
  $('main').replaceChildren(...parts, dayEnd(week, day));
  sync();
}

function workout(week, day) {
  const focus = day.type === 'focus';
  const effort = focus
    ? `Only the first two exercises get extra effort. Leave two or three good reps on those sets.${week.week === 1 ? ' Start easier in week one.' : ''} Keep the rest light.`
    : 'Leave at least five more good reps possible on every set.';
  const [min, max] = program.restSeconds;
  return [
    el('section', { className: 'intro' },
      el('h2', { id: 'dayTitle', tabIndex: -1 }, `${day.name} • Routine ${day.routine}`),
      el('p', {}, el('strong', {}, focus ? `Focus: ${week.priority}. ` : 'Light day. '), effort),
      el('p', { className: 'muted' }, `Rest ${min}–${max} seconds between sets, longer when needed.`)),
    ...day.moves.map(move => exerciseCard(week.week, day.day, move))
  ];
}

function exerciseCard(week, day, move) {
  const exercise = program.exercises[move.id];
  const focus = move.effort === 'focus';
  const image = el('button', { type: 'button', className: 'picture', 'aria-label': `Enlarge illustration: ${exercise.name}` },
    el('img', { src: exercise.image, alt: '', width: 450, height: 190 }));
  image.addEventListener('click', () => openImage(exercise));
  const complete = el('span', { className: 'tag done-tag', hidden: true }, '✓ Complete');
  const ids = [];
  const setRows = [];
  for (let set = 1; set <= program.targetSets; set++) {
    const id = setId(week, day, move.id, set);
    ids.push(id);
    setRows.push(setRow(id, { week, day, exercise: move.id, set }, exercise));
  }
  const node = el('article', { className: 'card', 'aria-label': exercise.name },
    el('h3', {}, exercise.name),
    el('p', { className: 'tags' },
      el('span', { className: 'area' }, exercise.area),
      el('span', { className: focus ? 'tag focus-tag' : 'tag' }, focus ? 'Focus' : 'Light'),
      complete),
    el('p', {}, exercise.cue),
    image,
    ...(REPS_NOTE[move.id] ? [el('p', { className: 'muted' }, REPS_NOTE[move.id])] : []),
    ...setRows);
  cards.push({ node, complete, ids });
  return node;
}

const blankSet = (id, slot, unit) => ({ id, ...slot, weight: null, unit, reps: null, done: false, editedAt: null });

function setRow(id, slot, exercise) {
  const name = `${exercise.name}, set ${slot.set}`;
  const machine = exercise.log === 'machine';
  const defaultUnit = { machine: 'kg', kgEach: 'kgEach', bodyweight: null }[exercise.log];
  const base = blankSet(id, slot, defaultUnit);
  const view = () => store.current('sets', id) || base;
  const change = patch => {
    const before = view();
    if (Object.keys(patch).every(k => patch[k] === before[k])) return;
    store.save('sets', id, base, { ...patch, editedAt: now() });
  };

  const field = (label, control, className) =>
    el('label', { className: `field ${className}` }, el('span', {}, label), control);
  const numberInput = (key, inputMode, label, placeholder) => el('input', {
    type: 'text', inputMode, autocomplete: 'off', enterKeyHint: 'done', placeholder,
    'aria-label': `${name}, ${label}`, 'aria-describedby': `${id}-${key}-error`
  });
  const errorLine = key => el('p', { id: `${id}-${key}-error`, className: 'error', hidden: true });

  // Validates on every keystroke. Invalid text stays visible and the last valid value stays saved.
  function connect(input, error, parse, toPatch, toText) {
    let invalid = false;
    const check = leaving => {
      const result = parse(input.value);
      invalid = Boolean(result.error);
      const show = invalid && (leaving || !result.partial);
      error.hidden = !show;
      error.textContent = show ? `${result.error} Last saved: ${toText(view()) || 'empty'}.` : '';
      input.setAttribute('aria-invalid', show);
      if (!invalid) change(toPatch(result.value));
    };
    input.addEventListener('input', () => check(false));
    input.addEventListener('blur', () => { check(true); refresh(); });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
    const refresh = () => {
      if (!invalid && document.activeElement !== input) input.value = toText(view(), true);
    };
    return { check, refresh, isInvalid: () => invalid };
  }

  const controls = [];
  const errors = [];
  const refreshers = [];

  if (exercise.log !== 'bodyweight') {
    const weight = numberInput('weight', 'decimal', machine ? 'weight' : 'kg each, weight of one dumbbell', '');
    const weightError = errorLine('weight');
    let unitSelect;
    const unit = () => unitSelect ? unitSelect.value : defaultUnit;
    const weightText = (r, bare) => r.weight === null ? ''
      : bare ? String(r.weight)
      : { kg: `${r.weight} kg`, kgEach: `${r.weight} kg each`, pin: `pin ${r.weight}` }[r.unit];
    const link = connect(weight, weightError, text => parseWeight(text, unit()),
      value => ({ weight: value, unit: unit() }), weightText);
    const weightLabel = field(machine ? 'Weight' : 'kg each', weight, 'weight');
    controls.push(weightLabel);
    if (machine) {
      unitSelect = el('select', { 'aria-label': `${name}, weight unit` },
        el('option', { value: 'kg' }, 'kg'), el('option', { value: 'pin' }, 'Pin'));
      const labelUnit = () => {
        const pin = unit() === 'pin';
        weightLabel.firstChild.textContent = pin ? 'Pin no.' : 'Weight';
        weight.setAttribute('aria-label', `${name}, ${pin ? 'pin number' : 'weight in kg'}`);
      };
      // The typed number is kept as is. It is never converted between kg and pin.
      unitSelect.addEventListener('change', () => { labelUnit(); link.check(true); });
      controls.push(field('Unit', unitSelect, 'unit'));
      refreshers.push(() => {
        if (!link.isInvalid() && document.activeElement !== unitSelect && document.activeElement !== weight) {
          unitSelect.value = view().unit;
        }
        labelUnit();
      });
    }
    errors.push(weightError);
    refreshers.push(link.refresh);
  }

  const reps = numberInput('reps', 'numeric', 'actual reps', `of ${program.targetReps}`);
  const repsError = errorLine('reps');
  const repsLink = connect(reps, repsError, text => parseWhole(text, 'Reps'),
    value => ({ reps: value }), (r, bare) => r.reps === null ? '' : bare ? String(r.reps) : `${r.reps} reps`);
  controls.push(field('Reps', reps, 'reps'));
  errors.push(repsError);
  refreshers.push(repsLink.refresh);

  const done = el('input', { type: 'checkbox', 'aria-label': `${name}, done` });
  const doneText = el('span');
  done.addEventListener('change', () => { change({ done: done.checked }); refresh(); });
  controls.push(el('label', { className: 'field check' }, doneText, done));

  const node = el('div', { className: 'set', role: 'group', 'aria-label': name },
    el('p', { className: 'set-head' }, el('strong', {}, `Set ${slot.set}`), ` Target ${program.targetReps} reps`),
    el('div', { className: 'controls' }, ...controls), ...errors);

  function refresh() {
    refreshers.forEach(fn => fn());
    done.checked = view().done;
    doneText.textContent = done.checked ? 'Done' : 'To do';
    node.classList.toggle('complete', done.checked);
  }
  rows.push(refresh);
  return node;
}

function restDay(week) {
  const count = el('p', { className: 'week-count' });
  const ids = week.days.flatMap(d => setIds(week.week, d));
  rows.push(() => { count.textContent = `${countDone(ids)} of ${ids.length} sets done this week`; });
  const base = { week: week.week, ...Object.fromEntries(NOTE_FIELDS.map(k => [k, ''])), editedAt: null };
  const fields = NOTE_FIELDS.map(key => {
    const area = el('textarea', { rows: 3 });
    area.addEventListener('input', () =>
      store.save('notes', week.week, base, { [key]: area.value, editedAt: now() }));
    rows.push(() => {
      if (document.activeElement !== area) area.value = store.current('notes', week.week)?.[key] ?? '';
    });
    return el('label', { className: 'note' }, el('span', {}, NOTE_LABELS[key]), area);
  });
  return [
    el('section', { className: 'intro' },
      el('h2', { id: 'dayTitle', tabIndex: -1 }, 'Rest day'), count),
    el('section', { className: 'card', 'aria-label': `Week ${week.week} notes` },
      el('h3', {}, `Week ${week.week} notes`), el('p', { className: 'muted' }, 'Optional.'), ...fields)
  ];
}

function dayEnd(week, day) {
  const end = el('section', { className: 'day-end' });
  if (day.moves.length) {
    const banner = el('p', { className: 'workout-complete', hidden: true }, '✓ Workout complete');
    const ids = setIds(week.week, day);
    rows.push(() => { banner.hidden = countDone(ids) !== ids.length; });
    end.append(banner);
  }
  const next = week.days.find(d => d.day === day.day + 1);
  const nextWeek = getWeek(week.week + 1);
  if (next || nextWeek) {
    const [w, d] = next ? [week, next] : [nextWeek, nextWeek.days[0]];
    const button = el('button', { type: 'button', className: 'button primary next' },
      `Next day: ${next ? '' : `Week ${w.week} `}${d.name}`);
    button.addEventListener('click', () => {
      select(w.week, d.day);
      window.scrollTo(0, 0);
      $('dayTitle').focus({ preventScroll: true });
    });
    end.append(button);
  } else {
    end.append(el('p', {}, 'This is the last day of the program. Every day stays open for review.'));
    const count = program.weeks.length + source.weeks.length;
    if (isWeekCount(count, source)) {
      const button = el('button', { type: 'button', className: 'button primary add-weeks' },
        `Add weeks ${program.weeks.length + 1}–${count}`);
      button.addEventListener('click', () => addWeeks(count));
      end.append(el('p', { className: 'muted' },
        `Repeats the same ${source.weeks.length} weeks with a blank log. Your earlier weeks stay as they are.`), button);
    }
  }
  return end;
}

/** Updates the current screen in place, so typing, focus and scroll position survive every save. */
function sync() {
  rows.forEach(refresh => refresh());
  for (const card of cards) {
    const complete = countDone(card.ids) === card.ids.length;
    card.complete.hidden = !complete;
    card.node.classList.toggle('complete', complete);
  }
  const ids = setIds(selection.week, getDay());
  const done = countDone(ids);
  const text = !ids.length ? 'Rest day' : `${done} of ${ids.length} sets done`;
  if ($('counter').textContent !== text) $('counter').textContent = text;
  $('progress').hidden = !ids.length;
  $('progress').max = ids.length || 1;
  $('progress').value = done;
  updateNav();
}

/* ---------- Illustration ---------- */

function openImage(exercise) {
  $('imageTitle').textContent = exercise.name;
  $('imageLarge').src = exercise.image;
  $('imageLarge').alt = `${exercise.name}: start position on the left, finish on the right`;
  $('imageDialog').showModal();
  $('imageScroll').scrollLeft = 0;
}

function closeOnBackdrop(dialog) {
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
}

/* ---------- Backup ---------- */

function exportBackup() {
  const { week, day } = selection;
  const data = makeBackup(program.weeks.length, store.all('sets'), store.all('notes'), { week, day });
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = el('a', { href: url, download: `gym-checklist-backup-${data.exportedAt.slice(0, 10)}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  $('dataMessage').textContent = 'Backup file created. Check your downloads.';
}

let pendingRestore = null;

async function chooseBackup() {
  const file = $('restoreFile').files[0];
  $('restoreFile').value = '';
  if (!file) return;
  $('dataMessage').textContent = '';
  try {
    pendingRestore = parseBackup(await file.text(), source);
  } catch (error) {
    $('dataMessage').textContent = `Nothing was changed. ${error.message}`;
    return;
  }
  const { weeks, sets, notes, exportedAt } = pendingRestore;
  $('restoreSummary').textContent = `Backup from ${new Date(exportedAt).toLocaleString()}: ` +
    `${weeks}-week program, ${sets.length} logged sets, ${sets.filter(s => s.done).length} done, notes for ${notes.length} weeks.`;
  $('restoreDialog').showModal();
}

async function confirmRestore() {
  const data = pendingRestore;
  $('restoreDialog').close('replace');
  if (!data) return;
  try {
    await store.replaceAll(data.sets, data.notes, [
      { id: 'program', weeks: data.weeks }, { id: 'selection', ...data.selection }
    ]);
    selection = { week: data.selection.week, day: data.selection.day };
    if (applyWeeks()) renderNav();
    renderDay();
    $('dataMessage').textContent = 'Backup restored.';
  } catch (error) {
    console.error('Restore failed', error);
    $('dataMessage').textContent = 'Couldn’t save on this device. Your previous log was not changed.';
  }
}

/* ---------- Startup ---------- */

let askedToPersist = false;

store.setListener(({ failed, logged }) => {
  $('saveError').hidden = !failed;
  if (failed) $('saveState').textContent = 'Not saved';
  else if (logged) $('saveState').textContent = 'Saved';
  else if ($('saveState').textContent === 'Not saved') $('saveState').textContent = '';
  if (logged && !askedToPersist) {
    askedToPersist = true;
    navigator.storage?.persist?.().catch(() => {});
  }
  sync();
});

function bindControls() {
  $('guideButton').addEventListener('click', () => {
    const open = $('guide').hidden;
    $('guide').hidden = !open;
    $('guideButton').setAttribute('aria-expanded', open);
  });
  $('weekSelect').addEventListener('change', e => select(Number(e.target.value), selection.day));
  $('retryButton').addEventListener('click', store.retry);
  $('imageClose').addEventListener('click', () => $('imageDialog').close());
  closeOnBackdrop($('imageDialog'));
  $('exportButton').addEventListener('click', exportBackup);
  $('restoreButton').addEventListener('click', () => $('restoreFile').click());
  $('restoreFile').addEventListener('change', chooseBackup);
  $('restoreCancel').addEventListener('click', () => $('restoreDialog').close());
  $('restoreConfirm').addEventListener('click', confirmRestore);
  $('restoreDialog').addEventListener('close', () => {
    if ($('restoreDialog').returnValue !== 'replace') $('dataMessage').textContent = 'Restore cancelled. Nothing was changed.';
    $('restoreDialog').returnValue = '';
    pendingRestore = null;
  });
  // Pick up changes made in another window of the app.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    store.refresh().then(() => {
      if (applyWeeks()) { renderNav(); renderDay(); } else sync();
    }, () => {});
  });
}

async function registerWorker() {
  if (!('serviceWorker' in navigator)) {
    $('offlineState').textContent = 'Offline copy: not available. Open the app over HTTPS.';
    return;
  }
  try {
    await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    $('offlineState').textContent = 'Offline copy: ready';
  } catch (error) {
    console.error('Offline setup failed', error);
    $('offlineState').textContent = 'Offline copy: not ready. Reopen the app while online.';
  }
}

async function start() {
  try {
    const response = await fetch('program.json');
    if (!response.ok) throw new Error(`program.json: ${response.status}`);
    source = await response.json();
  } catch (error) {
    console.error(error);
    $('main').textContent = 'The workout program could not be loaded. Connect once and reopen the app.';
    return;
  }
  let opened = true;
  try { await store.refresh(); } catch (error) { console.error(error); opened = false; }
  applyWeeks();
  const last = store.confirmed('meta', 'selection');
  if (isSelection(last, program)) selection = { week: last.week, day: last.day };
  bindControls();
  renderNav();
  renderDay();
  $('saveError').hidden = opened;
}

start();
registerWorker();
