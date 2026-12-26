// Pure rules: set IDs, number parsing and backup validation. No DOM or storage here.
// These IDs are part of every saved record. Never change them in a release.
export const PROGRAM_ID = 'upper-core-6w';
export const BACKUP_FORMAT = 'gym-checklist-backup';
export const BACKUP_VERSION = 2; // Version 1 had no `weeks` and always meant the first six.
const MAX_WEEKS = 600;
export const NOTE_FIELDS = ['settings', 'comfort', 'soreness'];

export const setId = (week, day, exercise, set) => `${PROGRAM_ID}/w${week}/d${day}/${exercise}/s${set}`;

export const unitsFor = log => ({ machine: ['kg', 'pin'], kgEach: ['kgEach'], bodyweight: [null] })[log];

/** The supplied weeks repeated in order: with six supplied, week 7 is week 1 again, with its own log. */
export function extendProgram(source, count) {
  const weeks = Array.from({ length: count }, (_, i) => ({ ...source.weeks[i % source.weeks.length], week: i + 1 }));
  return { ...source, weeks };
}

/** Weeks are only ever added as whole blocks of the supplied program. */
export const isWeekCount = (n, source) =>
  Number.isInteger(n) && n > 0 && n <= MAX_WEEKS && n % source.weeks.length === 0;

/** Every loggable set in the program, keyed by its stable ID. */
export function indexSets(program) {
  const index = new Map();
  for (const { week, days } of program.weeks) {
    for (const { day, moves } of days) {
      for (const move of moves) {
        for (let set = 1; set <= program.targetSets; set++) {
          index.set(setId(week, day, move.id, set), {
            week, day, exercise: move.id, set, log: program.exercises[move.id].log
          });
        }
      }
    }
  }
  return index;
}

const MAX = 9999;
const plainDigits = text => text.trim()
  .replace(/[٠-٩]/g, c => c.charCodeAt(0) - 0x660)
  .replace(/[۰-۹]/g, c => c.charCodeAt(0) - 0x6f0)
  .replace(/[,٫]/g, '.');

/** Returns { value } (null means empty), or { error }. `partial` marks a number still being typed. */
export function parseWhole(text, noun) {
  const t = plainDigits(text);
  if (t === '') return { value: null };
  if (!/^\d+$/.test(t)) return { error: `${noun} must be a whole number, 0 or more.` };
  if (Number(t) > MAX) return { error: `${noun} must be ${MAX} or less.` };
  return { value: Number(t) };
}

export function parseWeight(text, unit) {
  if (unit === 'pin') return parseWhole(text, 'Pin');
  const t = plainDigits(text);
  if (t === '') return { value: null };
  if (t === '.') return { error: 'Enter a weight in kg, such as 12.5.', partial: true };
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return { error: 'Enter a weight in kg, 0 or more, such as 12.5.' };
  if (/\.\d{4,}/.test(t)) return { error: 'Use up to 3 decimal places.' };
  if (Number(t) > MAX) return { error: `Weight must be ${MAX} kg or less.` };
  return { value: Number(t) };
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isWhole = v => Number.isInteger(v) && v >= 0 && v <= MAX;
const isKg = v => typeof v === 'number' && v >= 0 && v <= MAX && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;
const isTime = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v));

function need(ok, message) {
  if (!ok) throw new Error(message);
}

function needKeys(object, keys, what) {
  need(isObject(object), `${what} is not valid.`);
  const actual = Object.keys(object);
  need(actual.length === keys.length && keys.every(k => Object.hasOwn(object, k)), `${what} has missing or unknown fields.`);
}

export function makeBackup(weeks, sets, notes, selection) {
  return {
    format: BACKUP_FORMAT, version: BACKUP_VERSION, programId: PROGRAM_ID,
    exportedAt: new Date().toISOString(), weeks, sets, notes, selection
  };
}

/** Throws a readable error unless the whole file is valid. Changes nothing. `source` is the supplied program. */
export function parseBackup(text, source) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  need(isObject(data) && data.format === BACKUP_FORMAT, 'This is not a Gym Checklist backup.');
  need(data.version === 1 || data.version === BACKUP_VERSION, 'This backup version is not supported.');
  need(data.programId === PROGRAM_ID, 'This backup is for a different program.');
  if (data.version === 1) data = { weeks: source.weeks.length, ...data };
  needKeys(data, ['format', 'version', 'programId', 'exportedAt', 'weeks', 'sets', 'notes', 'selection'], 'The backup');
  need(isTime(data.exportedAt), 'The backup date is not valid.');
  need(isWeekCount(data.weeks, source), 'The number of weeks is not valid.');
  const program = extendProgram(source, data.weeks);
  need(Array.isArray(data.sets) && Array.isArray(data.notes), 'The backup lists are not valid.');

  const index = indexSets(program);
  const seen = new Set();
  data.sets.forEach((r, i) => {
    const what = `Set entry ${i + 1}`;
    needKeys(r, ['id', 'week', 'day', 'exercise', 'set', 'weight', 'unit', 'reps', 'done', 'editedAt'], what);
    const slot = index.get(r.id);
    need(slot, `${what} is not part of this program.`);
    need(['week', 'day', 'exercise', 'set'].every(k => r[k] === slot[k]), `${what} does not match its ID.`);
    need(!seen.has(r.id), `${what} is a duplicate.`);
    seen.add(r.id);
    need(unitsFor(slot.log).includes(r.unit), `${what} has the wrong unit.`);
    need(r.weight === null || (r.unit !== null && (r.unit === 'pin' ? isWhole : isKg)(r.weight)), `${what} has an invalid weight.`);
    need(r.reps === null || isWhole(r.reps), `${what} has invalid reps.`);
    need(typeof r.done === 'boolean', `${what} has an invalid done state.`);
    need(isTime(r.editedAt), `${what} has an invalid edit time.`);
  });

  const weeks = new Set();
  data.notes.forEach((n, i) => {
    const what = `Note ${i + 1}`;
    needKeys(n, ['week', ...NOTE_FIELDS, 'editedAt'], what);
    need(program.weeks.some(w => w.week === n.week), `${what} has an invalid week.`);
    need(!weeks.has(n.week), `${what} is a duplicate.`);
    weeks.add(n.week);
    need(NOTE_FIELDS.every(k => typeof n[k] === 'string'), `${what} has invalid text.`);
    need(isTime(n.editedAt), `${what} has an invalid edit time.`);
  });

  needKeys(data.selection, ['week', 'day'], 'The saved selection');
  need(isSelection(data.selection, program), 'The saved selection is not valid.');
  return data;
}

export const isSelection = (s, program) => isObject(s) &&
  program.weeks.some(w => w.week === s.week && w.days.some(d => d.day === s.day));
