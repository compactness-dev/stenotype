#!/usr/bin/env node
// Test harness for stenotype state machine
// Simulates timed keydown/keyup events including keyboard matrix ghosting

// ---- Extract core logic from index.html ----

const WORDS = require('fs').readFileSync(__dirname + '/words_freq.txt', 'utf8').trim().split('\n');

const anagramMap = new Map();
for (let i = 0; i < WORDS.length; i++) {
  const w = WORDS[i];
  const key = w.split('').sort().join('');
  if (!anagramMap.has(key)) anagramMap.set(key, []);
  if (!anagramMap.get(key).some(e => e.word === w)) {
    anagramMap.get(key).push({ word: w, freq: WORDS.length - i });
  }
}

function lookup(letters) {
  const key = letters.slice().sort().join('');
  const entries = anagramMap.get(key);
  if (!entries) return [];
  return entries.map(e => e.word);
}

// ---- Keyboard matrix model (typical laptop QWERTY) ----
// Keys sharing a matrix row/column. This is an approximation of a common layout.
// Ghosting occurs when 3 pressed keys form 3 corners of a rectangle.

const MATRIX = {
  // row, col assignments (approximate for a typical laptop)
  q: [0,0], w: [0,1], e: [0,2], r: [0,3], t: [0,4], y: [0,5], u: [0,6], i: [0,7], o: [0,8], p: [0,9],
  a: [1,0], s: [1,1], d: [1,2], f: [1,3], g: [1,4], h: [1,5], j: [1,6], k: [1,7], l: [1,8],
  z: [2,0], x: [2,1], c: [2,2], v: [2,3], b: [2,4], n: [2,5], m: [2,6],
};

// Returns true if adding newKey to existing held keys creates a ghosting rectangle
function wouldGhostNewKey(heldKeys, newKey) {
  if (!MATRIX[newKey]) return false;
  const allKeys = [...heldKeys, newKey].filter(k => MATRIX[k]);
  if (allKeys.length < 3) return false;
  // Check if newKey participates in any rectangle with held keys
  const held = [...heldKeys].filter(k => MATRIX[k]);
  for (let i = 0; i < held.length; i++) {
    for (let j = i+1; j < held.length; j++) {
      const positions = [MATRIX[held[i]], MATRIX[held[j]], MATRIX[newKey]];
      const rows = new Set(positions.map(p => p[0]));
      const cols = new Set(positions.map(p => p[1]));
      if (rows.size === 2 && cols.size === 2) return true;
    }
  }
  return false;
}

// ---- State machine (mirrors index.html logic) ----

class StenotypeEngine {
  constructor(chordWindow = 150) {
    this.chordWindow = chordWindow;
    this.heldSet = new Set();
    this.chordKeys = [];
    this.chordOrigCase = [];
    this.phase = 'idle';
    this.candidates = [];
    this.chosenIndex = 0;
    this.outputWords = [];
    this.typingBuffer = '';
    this.sawOverlap = false;
    this.sustainedOverlap = false;
    this.overlapStart = -1;
    this.OVERLAP_THRESHOLD = 80;
    this.lockedChoices = new Map();
    this.lastPickKey = '';
    this.lastPickWord = '';
    this.pendingTimers = [];
    this.time = 0;
    this.log = [];
  }

  _clearTimers() {
    this.pendingTimers = [];
  }

  _addTimer(delay, fn) {
    this.pendingTimers.push({ fireAt: this.time + delay, fn });
  }

  _fireTimers() {
    const ready = this.pendingTimers.filter(t => t.fireAt <= this.time);
    this.pendingTimers = this.pendingTimers.filter(t => t.fireAt > this.time);
    // Sort by fireAt so earlier timers fire first
    ready.sort((a, b) => a.fireAt - b.fireAt);
    for (const t of ready) t.fn();
  }

  advanceTime(ms) {
    const target = this.time + ms;
    // Step through timers in order so nested timers get correct timestamps
    while (this.time < target) {
      const next = this.pendingTimers
        .filter(t => t.fireAt <= target)
        .sort((a, b) => a.fireAt - b.fireAt)[0];
      if (next && next.fireAt <= target) {
        this.time = next.fireAt;
        this.pendingTimers = this.pendingTimers.filter(t => t !== next);
        next.fn();
      } else {
        this.time = target;
      }
    }
  }

  confirmWord() {
    if (this.candidates.length > 0) {
      const word = this.candidates[this.chosenIndex];
      this.outputWords.push(word);
      this.log.push(`CONFIRM: "${word}" from [${this.chordKeys.join(',')}]`);
    }
    this.resetChord();
  }

  commitTyping() {
    if (this.typingBuffer) {
      this.outputWords.push(this.typingBuffer);
      this.log.push(`TYPED: "${this.typingBuffer}"`);
      this.typingBuffer = '';
    }
    this.phase = 'idle';
  }

  resetChord() {
    this.chordKeys = [];
    this.chordOrigCase = [];
    this.candidates = [];
    this.chosenIndex = 0;
    this.sawOverlap = false;
    this.sustainedOverlap = false;
    this.overlapStart = -1;
    this.phase = 'idle';
  }

  _fallbackToTyping(origCase) {
    for (const ch of origCase) this.typingBuffer += ch;
    this.resetChord();
    this.phase = 'typing';
    this._clearTimers();
    this._addTimer(800, () => {
      if (this.typingBuffer) this.commitTyping();
    });
  }

  resolveChord() {
    const letters = this.chordKeys.slice();
    const origCase = this.chordOrigCase.slice();

    // No overlap or brief rollover → typing
    if (letters.length < 2 || !this.sawOverlap || !this.sustainedOverlap) {
      this._fallbackToTyping(origCase);
      return;
    }

    // Chord detected — try lookup
    this.candidates = lookup(letters);

    // No match on a real chord → dismiss (don't pollute typing buffer)
    if (this.candidates.length === 0) {
      this.log.push(`NO MATCH, DISMISSED: [${letters.join(',')}]`);
      this.resetChord();
      return;
    }

    // Real chord match — clear pending typing buffer
    if (this.typingBuffer) {
      this.outputWords.push(this.typingBuffer);
      this.log.push(`TYPED: "${this.typingBuffer}"`);
      this.typingBuffer = '';
    }

    this.chosenIndex = 0;

    const sortedKey = letters.slice().sort().join('');
    const locked = this.lockedChoices.get(sortedKey);
    if (locked && this.candidates.includes(locked)) {
      this.chosenIndex = this.candidates.indexOf(locked);
      this.phase = 'choosing';
      this.confirmWord();
      return;
    }

    // If user picked from this group before, pre-select that choice (but still show options)
    if (this.candidates.length > 1 && sortedKey === this.lastPickKey && this.candidates.includes(this.lastPickWord)) {
      this.chosenIndex = this.candidates.indexOf(this.lastPickWord);
    }

    if (this.candidates.length === 1) {
      this.phase = 'choosing';
      this.confirmWord();
    } else {
      this.phase = 'choosing';
      this.log.push(`MULTI: [${this.candidates.join(', ')}] from [${letters.join(',')}]`);
    }
  }

  checkResolve() {
    if (this.heldSet.size === 0 && this.chordKeys.length > 0 && this.phase === 'collecting') {
      this._addTimer(60, () => {
        if (this.heldSet.size === 0 && this.phase === 'collecting') {
          this.resolveChord();
        }
      });
    }
  }

  keydown(rawKey) {
    const lower = rawKey.toLowerCase();

    // Choosing phase
    if (this.phase === 'choosing') {
      if (rawKey >= '1' && rawKey <= '9') {
        const idx = parseInt(rawKey) - 1;
        if (idx < this.candidates.length) {
          const sortedKey = this.chordKeys.slice().sort().join('');
          // Lock if same group + same word picked twice in a row
          if (sortedKey === this.lastPickKey && this.candidates[idx] === this.lastPickWord) {
            this.lockedChoices.set(sortedKey, this.candidates[idx]);
          }
          this.lastPickKey = sortedKey;
          this.lastPickWord = this.candidates[idx];
          this.chosenIndex = idx;
          this.confirmWord();
        }
        return;
      }
      if (rawKey === ' ' || rawKey === 'Enter') {
        this.confirmWord();
        return;
      }
      if (lower.length === 1 && lower >= 'a' && lower <= 'z') {
        this.confirmWord();
        // fall through
      }
    }

    if (rawKey === ' ') {
      if (this.typingBuffer || this.phase === 'typing') {
        this.commitTyping();
      }
      return;
    }

    if (".,!?;:'".includes(rawKey)) {
      if (this.phase === 'choosing') {
        this.confirmWord();
      }
      if (this.typingBuffer) {
        this.typingBuffer += rawKey;
      } else if (this.outputWords.length > 0) {
        this.outputWords[this.outputWords.length - 1] += rawKey;
      }
      return;
    }

    if (rawKey === 'Backspace') {
      if (this.phase === 'collecting' && this.chordKeys.length > 0) {
        this.chordKeys.pop();
        this.chordOrigCase.pop();
      } else if (this.typingBuffer) {
        this.typingBuffer = this.typingBuffer.slice(0, -1);
        if (!this.typingBuffer) this.phase = 'idle';
      } else if (this.outputWords.length > 0) {
        this.outputWords.pop();
      }
      return;
    }

    if (lower.length !== 1 || lower < 'a' || lower > 'z') return;

    if (this.heldSet.has(lower)) return;

    // Cancel typing auto-commit
    this.pendingTimers = this.pendingTimers.filter(t => t.fireAt > this.time);

    if (this.heldSet.size > 0) {
      if (!this.sawOverlap) {
        this.sawOverlap = true;
        this.overlapStart = this.time;
      }
    }

    // Check ghosting
    if (wouldGhostNewKey(this.heldSet, lower)) {
      this.log.push(`GHOSTED: ${lower} (rectangle with [${[...this.heldSet].join(',')}])`);
      return;
    }

    this.heldSet.add(lower);

    if (this.phase === 'typing' && this.sawOverlap) {
      this.commitTyping();
    }

    this.phase = 'collecting';
    this.chordKeys.push(lower);
    this.chordOrigCase.push(rawKey);

    this._clearTimers();
    this._addTimer(this.chordWindow, () => {
      this.checkResolve();
    });
  }

  keyup(rawKey) {
    this.heldSet.delete(rawKey.toLowerCase());

    // Check if overlap ended and was sustained
    if (this.sawOverlap && this.heldSet.size <= 1 && this.overlapStart >= 0) {
      const duration = this.time - this.overlapStart;
      if (duration >= this.OVERLAP_THRESHOLD) this.sustainedOverlap = true;
      this.overlapStart = -1;
    }

    if (this.phase === 'collecting') {
      this.checkResolve();
    }
  }

  getOutput() {
    const parts = [...this.outputWords];
    if (this.typingBuffer) parts.push(`[${this.typingBuffer}]`);
    return parts.join(' ');
  }
}

// ---- Test runner ----

function runTest(name, events, expected, opts = {}) {
  const engine = new StenotypeEngine(opts.chordWindow || 150);

  for (const ev of events) {
    if (ev.type === 'wait') {
      engine.advanceTime(ev.ms);
    } else if (ev.type === 'down') {
      engine.keydown(ev.key);
    } else if (ev.type === 'up') {
      engine.keyup(ev.key);
    }
  }
  // Flush all pending timers
  engine.advanceTime(2000);

  const output = engine.getOutput();
  const pass = output === expected;
  console.log(`${pass ? 'PASS' : 'FAIL'}: ${name}`);
  if (!pass) {
    console.log(`  expected: "${expected}"`);
    console.log(`  got:      "${output}"`);
  }
  if (engine.log.length > 0) {
    for (const l of engine.log) console.log(`  ${l}`);
  }
  return pass;
}

// Helper: chord — press all keys ~simultaneously, hold, then release
function chord(keys, holdMs = 120) {
  const events = [];
  // Press all within ~10ms
  for (let i = 0; i < keys.length; i++) {
    events.push({ type: 'down', key: keys[i] });
    if (i < keys.length - 1) events.push({ type: 'wait', ms: 5 });
  }
  events.push({ type: 'wait', ms: holdMs });
  // Release all
  for (const k of keys) {
    events.push({ type: 'up', key: k });
  }
  events.push({ type: 'wait', ms: 250 }); // settle
  return events;
}

// Helper: type sequentially (one key at a time, no overlap)
function typeSeq(str, gapMs = 80) {
  const events = [];
  for (let i = 0; i < str.length; i++) {
    events.push({ type: 'down', key: str[i] });
    events.push({ type: 'wait', ms: 30 });
    events.push({ type: 'up', key: str[i] });
    if (i < str.length - 1) events.push({ type: 'wait', ms: gapMs });
  }
  return events;
}

// Helper: pause
function wait(ms) { return [{ type: 'wait', ms }]; }

// ---- TEST CASES ----

let passed = 0, failed = 0;

function t(name, events, expected, opts) {
  if (runTest(name, events, expected, opts)) passed++; else failed++;
}

// 1. Basic chord — single match
t('chord "the"',
  chord(['t','h','e']),
  'the');

// 2. Basic chord — single match
t('chord "dog"',
  chord(['d','o','g']),
  'dog');

// 3. Sequential typing
t('type "osmosis"',
  [...typeSeq('osmosis'), ...wait(1000)],
  'osmosis');

// 4. Chord then period
t('chord "the" then period',
  [...chord(['t','h','e']), ...typeSeq('.')],
  'the.');

// 5. Multi-word: chord + chord
t('"the" + "dog"',
  [...chord(['t','h','e']), ...chord(['d','o','g'])],
  'the dog');

// 6. Mixed: chord + type + chord
t('chord "the" + type "quick" + chord "dog"',
  [...chord(['t','h','e']), ...wait(200), ...typeSeq('quick'), ...wait(1000), ...chord(['d','o','g'])],
  'the quick dog');

// 7. Multi-match chord (s+o → so/os)
t('chord "so" shows multi-match (pick 1)',
  [...chord(['s','o']), ...wait(100), { type: 'down', key: '1' }, { type: 'up', key: '1' }, ...wait(200)],
  'so');

// 8. Multi-match chord (s+o → so/os, pick 2)
t('chord "so" pick os',
  [...chord(['s','o']), ...wait(100), { type: 'down', key: '2' }, { type: 'up', key: '2' }, ...wait(200)],
  'os');

// 9. Sentence: "I hope so."
t('"I hope so." mixed',
  [
    ...typeSeq('I'), ...wait(1000),            // type I (capital), auto-commit
    ...chord(['h','o','p','e']),               // chord hope
    ...chord(['s','o']), ...wait(100),         // chord so → multi
    { type: 'down', key: '1' }, { type: 'up', key: '1' }, ...wait(200), // pick "so"
    ...typeSeq('.'),                           // period
  ],
  'I hope so.');

// 10. Ghosting test: "for" (f+o+r) ghosts — f[1,3] o[0,8] r[0,3] = rectangle
// r is pressed last, f and r share col3, o and r share row0 → r ghosted
t('ghosting: "for" (f+o+r rectangle)',
  chord(['f','o','r']),
  'of');  // only f+o register → "of"

// 11. No ghosting: "the" (t+h+e) — t[0,4] h[1,5] e[0,2] → 2 rows, 3 cols = safe
t('no ghosting: "the"',
  chord(['t','h','e']),
  'the');

// 17. Ghosting: "was" (w+a+s) — w[0,1] a[1,0] s[1,1] = rectangle → s ghosted
t('ghosting: "was" (w+a+s rectangle)',
  chord(['w','a','s']),
  'wa');  // only w+a register → sorted "aw" matches "wa"

// 18. Safe: "dog" — d[1,2] o[0,8] g[1,4] → 2 rows, 3 cols = safe
t('no ghosting: "dog"',
  chord(['d','o','g']),
  'dog');

// 12. Punctuation after multi-match confirms top pick
t('period confirms multi-match default',
  [...chord(['s','o']), ...wait(100), ...typeSeq('.')],
  'so.');

// 13. Backspace deletes last word
t('backspace deletes last word',
  [
    ...chord(['t','h','e']), ...wait(200),
    { type: 'down', key: 'Backspace' }, { type: 'up', key: 'Backspace' }, ...wait(200),
  ],
  '');

// 14. Lock preference: pick "so" twice, third time auto-confirms
t('lock after 2 picks',
  [
    // First: chord s+o, pick 1
    ...chord(['s','o']), ...wait(100),
    { type: 'down', key: '1' }, { type: 'up', key: '1' }, ...wait(300),
    // Second: chord s+o, pick 1 again → should lock
    ...chord(['s','o']), ...wait(100),
    { type: 'down', key: '1' }, { type: 'up', key: '1' }, ...wait(300),
    // Third: chord s+o → should auto-confirm "so"
    ...chord(['s','o']), ...wait(300),
  ],
  'so so so');

// 15. Type then chord without gap
t('type "hello" then chord "the"',
  [...typeSeq('hello'), ...wait(1000), ...chord(['t','h','e'])],
  'hello the');

// 16. Double letter: "book" = b+o+k, release o, press o again
t('double letter "book"',
  [
    { type: 'down', key: 'b' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'o' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'k' },
    { type: 'wait', ms: 30 },
    { type: 'up', key: 'o' },
    { type: 'wait', ms: 30 },
    { type: 'down', key: 'o' },  // second o
    { type: 'wait', ms: 50 },
    { type: 'up', key: 'b' },
    { type: 'up', key: 'k' },
    { type: 'up', key: 'o' },
    ...wait(300),
  ],
  'book');

// 19. "I" alone — capital letter typed
t('single letter "I" (shift)',
  [...typeSeq('I'), ...wait(1000)],
  'I');

// 20. "don't" — type with apostrophe
t("type \"don't\"",
  [...typeSeq("don't"), ...wait(1000)],
  "don't");

// 21. "I don't" — full phrase
t('"I don\'t" full phrase',
  [
    ...typeSeq('I'), ...wait(1000),
    ...typeSeq("don't"), ...wait(1000),
  ],
  "I don't");

// 22. Apostrophe mid-typing
t("apostrophe mid-typing: it's",
  [...typeSeq("it's"), ...wait(1000)],
  "it's");

// 23. Mixed case in chord → still resolves lowercase word
t('chord with shift (Shift+T, h, e) → "the"',
  chord(['T','h','e']),
  'the');

// 24. Fast typing with rollover — brief overlap should NOT trigger chord
// Simulates typing "the" fast where each key overlaps the next by 30ms (< 80ms threshold)
t('fast typing "the" with rollover (no chord)',
  [
    { type: 'down', key: 't' },
    { type: 'wait', ms: 60 },
    { type: 'down', key: 'h' },   // overlap with t for 30ms
    { type: 'wait', ms: 30 },
    { type: 'up', key: 't' },     // t released after 30ms overlap
    { type: 'wait', ms: 40 },
    { type: 'down', key: 'e' },   // overlap with h for 30ms
    { type: 'wait', ms: 30 },
    { type: 'up', key: 'h' },
    { type: 'wait', ms: 50 },
    { type: 'up', key: 'e' },
    ...wait(1000),
  ],
  'the');  // should be typed, not chorded

// 25. Deliberate chord "the" — keys held together for 100ms+ (> 80ms threshold)
t('deliberate chord "the" (sustained overlap)',
  [
    { type: 'down', key: 't' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'h' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'e' },
    { type: 'wait', ms: 100 },     // held together for 100ms
    { type: 'up', key: 't' },
    { type: 'up', key: 'h' },
    { type: 'up', key: 'e' },
    ...wait(300),
  ],
  'the');  // should be chorded to "the"

// 26. No-match sustained chord is dismissed (not typed)
t('no-match sustained chord dismissed',
  [
    { type: 'down', key: 'q' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'j' },
    { type: 'wait', ms: 5 },
    { type: 'down', key: 'z' },
    { type: 'wait', ms: 100 },
    { type: 'up', key: 'q' },
    { type: 'up', key: 'j' },
    { type: 'up', key: 'z' },
    ...wait(1000),
  ],
  '');  // sustained chord with no match → dismissed entirely

console.log(`\n${passed} passed, ${failed} failed out of ${passed+failed}`);
process.exit(failed > 0 ? 1 : 0);
