import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { indexSets, parseWeight, parseWhole, parseBackup, makeBackup, setId, extendProgram, isWeekCount } from '../logic.js';

const root = new URL('../', import.meta.url);
const program = JSON.parse(readFileSync(new URL('program.json', root)));
const ids = (w, d) => program.weeks[w - 1].days[d - 1].moves.map(m => m.id);

test('program counts', () => {
  const days = program.weeks.flatMap(w => w.days);
  assert.equal(days.length, 42);
  assert.equal(days.filter(d => d.moves.length).length, 36);
  assert.equal(days.filter(d => d.type === 'rest' && !d.moves.length).length, 6);
  assert.equal(indexSets(program).size, 468);
  for (const w of program.weeks) assert.equal([...indexSets({ ...program, weeks: [w] })].length, 78);
});

test('whole schedule matches the brief appendix', () => {
  const base = { A: ['incline', 'lowrow', 'raise', 'curl', 'down', 'crunch'], B: ['decline', 'pulldown', 'shoulder', 'hammer', 'rope', 'pallof'], C: ['chest', 'supported', 'fly', 'cablecurl', 'wall', 'brace'] };
  const pairs = [
    ['incline chest', 'chest decline', 'decline incline'], ['lowrow pulldown', 'supported lowrow', 'pulldown supported'],
    ['raise shoulder', 'fly raise', 'shoulder fly'], ['curl hammer', 'cablecurl curl', 'hammer cablecurl'],
    ['down rope', 'wall down', 'rope wall'], ['crunch pallof', 'brace crunch', 'pallof brace']
  ];
  pairs.forEach((week, w) => {
    ['A', 'B', 'C', 'A', 'B', 'C'].forEach((routine, d) => {
      const focus = d % 2 === 0;
      const expected = focus ? [...week[d / 2].split(' '), ...base[routine].filter((_, i) => i !== w)] : base[routine];
      assert.deepEqual(ids(w + 1, d + 1), expected);
      const day = program.weeks[w].days[d];
      assert.equal(day.routine, routine);
      day.moves.forEach((m, i) => assert.equal(m.effort, focus && i < 2 ? 'focus' : 'light'));
    });
  });
});

test('every picture exists and is in the offline list', () => {
  const images = Object.values(program.exercises).map(e => e.image).sort();
  assert.equal(new Set(images).size, 18);
  assert.deepEqual(readdirSync(new URL('exercises', root)).map(f => `exercises/${f}`).sort(), images);
  const sw = readFileSync(new URL('sw.js', root), 'utf8');
  for (const id of Object.keys(program.exercises)) assert.ok(sw.includes(`'${id}'`), id);
});

test('added weeks repeat the program with their own sets', () => {
  const longer = extendProgram(program, 12);
  const index = indexSets(longer);
  assert.equal(index.size, 936);
  for (const id of indexSets(program).keys()) assert.ok(index.has(id));
  for (let i = 0; i < 6; i++) {
    assert.equal(longer.weeks[i + 6].week, i + 7);
    assert.deepEqual({ ...longer.weeks[i + 6], week: i + 1 }, program.weeks[i]);
  }
  assert.ok(isWeekCount(6, program) && isWeekCount(18, program));
  for (const n of [0, 7, '12', undefined, 606]) assert.equal(isWeekCount(n, program), false);
});

test('older version 1 backups still restore, and week 7 needs a 12-week backup', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const entry = week => ({ id: setId(week, 1, 'incline', 1), week, day: 1, exercise: 'incline', set: 1, weight: 5, unit: 'kg', reps: null, done: true, editedAt: at });
  const { weeks, ...old } = { ...makeBackup(6, [entry(1)], [], { week: 1, day: 1 }), version: 1 };
  assert.equal(parseBackup(JSON.stringify(old), program).weeks, 6);
  assert.throws(() => parseBackup(JSON.stringify(makeBackup(6, [entry(7)], [], { week: 1, day: 1 })), program));
  assert.ok(parseBackup(JSON.stringify(makeBackup(12, [entry(7)], [], { week: 12, day: 7 })), program));
});

test('numbers', () => {
  const kg = t => parseWeight(t, 'kg');
  for (const [t, v] of [['', null], ['0', 0], ['0.5', 0.5], ['1,25', 1.25], ['12.5', 12.5], ['12.', 12], [',5', 0.5], ['١٢٫٥', 12.5]]) assert.equal(kg(t).value, v, t);
  for (const t of ['-1', 'abc', '1.2.3', '1e3', '.', '10000', '1.2345']) assert.ok(kg(t).error, t);
  assert.equal(parseWhole('8', 'Reps').value, 8);
  for (const t of ['8.5', '-1', '8,0', 'x']) assert.ok(parseWhole(t, 'Reps').error, t);
  assert.ok(parseWeight('5.5', 'pin').error);
});

test('backup validation', () => {
  const at = '2026-01-01T00:00:00.000Z';
  const set = { id: setId(1, 1, 'incline', 1), week: 1, day: 1, exercise: 'incline', set: 1, weight: 12.5, unit: 'kg', reps: 10, done: true, editedAt: at };
  const note = { week: 1, settings: 'a', comfort: '', soreness: '', editedAt: at };
  const good = () => structuredClone(makeBackup(6, [set], [note], { week: 1, day: 1 }));
  assert.ok(parseBackup(JSON.stringify(good()), program));
  const bad = {
    json: null, format: b => { b.format = 'x'; }, version: b => { b.version = 3; }, weeks: b => { b.weeks = 7; }, weeksText: b => { b.weeks = '6'; }, program: b => { b.programId = 'x'; },
    extra: b => { b.other = 1; }, id: b => { b.sets[0].id = 'x'; }, mismatch: b => { b.sets[0].week = 2; },
    unit: b => { b.sets[0].unit = 'kgEach'; }, negative: b => { b.sets[0].weight = -1; }, text: b => { b.sets[0].weight = '12'; },
    pin: b => { b.sets[0].unit = 'pin'; }, reps: b => { b.sets[0].reps = 1.5; }, done: b => { b.sets[0].done = 1; },
    time: b => { b.sets[0].editedAt = 'now'; }, duplicate: b => { b.sets.push(b.sets[0]); }, note: b => { b.notes[0].week = 7; },
    noteDuplicate: b => { b.notes.push(b.notes[0]); }, noteText: b => { b.notes[0].comfort = null; }, selection: b => { b.selection.day = 8; }
  };
  for (const [name, change] of Object.entries(bad)) {
    const b = good();
    change?.(b);
    assert.throws(() => parseBackup(change ? JSON.stringify(b) : '{', program), undefined, name);
  }
});
