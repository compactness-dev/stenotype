# Stenotype — Chorded Input Prototype

A single-page HTML application where users type short English words by pressing all their letters simultaneously (chorded input), and the system unscrambles them into real words. Long words can be typed normally, one key at a time.

## Core Concepts

### Chord Input
- User presses all letters of a short word at the same time (or in a quick arpeggio sweep)
- Keys can be pressed within a configurable time window (default 150ms)
- On release, the system sorts the letters, looks them up in an anagram map, and resolves to a word
- Single match: auto-confirmed. Multiple matches: user picks with number keys 1-9

### Arpeggio Input
- Instead of pressing all keys truly simultaneously, user can sweep/roll across keys while holding each one down
- As long as keys overlap in time for ≥80ms, it's treated as a chord
- This is much more ergonomic than simultaneous pressing

### Sequential Typing Mode
- For long words not in the dictionary, user types one key at a time (no overlap between keys)
- Brief key overlaps (<80ms, from fast rollover typing) are NOT treated as chords
- Typing buffer auto-commits after 800ms of inactivity
- Space commits the typing buffer immediately

### Overlap Detection (Chord vs Typing)
- `sawOverlap`: true if 2+ keys were held simultaneously at any point
- `overlapStart`: timestamp when overlap began
- `sustainedOverlap`: true if overlap lasted ≥80ms (the `OVERLAP_THRESHOLD`)
- Brief rollover (<80ms) → treated as sequential typing, not a chord
- No overlap at all → sequential typing

### No-Match Handling
- Sustained overlap + no dictionary match → **dismiss** (failed chord attempt, input discarded)
- Brief overlap + no match → **fall back to typing** (user was just typing fast)

## Anagram Resolution

### Word List
- ~2000 most frequent English words, 2-7 letters
- Source: Google 10k frequency-ranked list (no-swears variant), filtered to top 2000
- Stored in `words_freq.txt`, one word per line, ordered by frequency (most frequent first)
- In the HTML file, the word list is inlined in a template literal

### Anagram Map
- Key: letters of a word sorted alphabetically (e.g., "dog" → "dgo")
- Value: array of `{word, freq}` objects, frequency-ranked
- `lookup(letters)` returns candidate words for a set of letters

### Multi-Match Resolution
- When multiple words share the same sorted letters (anagrams), show numbered options
- User presses 1-9 to pick
- Space/Enter confirms the default (index 0, or pre-selected previous pick)
- Starting a new chord or typing a letter auto-confirms the current default

### Preference Locking
- `lastPickKey`: sorted letters of the last anagram group the user picked from
- `lastPickWord`: the word they picked
- When showing a multi-match, if the user previously picked from the same group, that choice is **pre-selected** (highlighted) but options are still shown
- If the user picks the **same word from the same group in two consecutive encounters** (via number key), the preference is **locked**
- Locked preferences auto-confirm without showing options

### Double Letters
- To enter a word with repeated letters (e.g., "book"), release the repeated key and press it again during the chord window
- The key must leave `heldSet` before being re-added

## Keyboard Ghosting

### Problem
- On typical keyboards, the key switches form an electrical matrix (rows × columns)
- When 3+ keys form a rectangle in this matrix (2 rows × 2 columns), the controller cannot distinguish which keys are actually pressed
- The firmware may report a phantom 4th key or drop one of the pressed keys

### Matrix Layout (Typical Laptop)
```
Row 0: Q  W  E  R  T  Y  U  I  O  P     (cols 0-9)
Row 1: A  S  D  F  G  H  J  K  L        (cols 0-8)
Row 2: Z  X  C  V  B  N  M              (cols 0-6)
```

### Detection
- Before adding a new key to the chord, check if it would form a rectangle with any two already-held keys
- Rectangle condition: among 3 keys, exactly 2 distinct rows AND 2 distinct columns
- If ghosting detected, the new key is silently dropped (not added to chord)

### Examples
- `f[1,3] + o[0,8] + r[0,3]` → rectangle (rows {0,1}, cols {3,8}) → `r` ghosted, only `fo` registers
- `w[0,1] + a[1,0] + s[1,1]` → rectangle (rows {0,1}, cols {0,1}) → `s` ghosted
- `t[0,4] + h[1,5] + e[0,2]` → safe (rows {0,1}, cols {2,4,5} = 3 cols, no rectangle)

## State Machine

### Phases
1. **idle**: No input in progress
2. **collecting**: Keys are being pressed, building a chord
3. **choosing**: Chord resolved, showing candidates (waiting for number key pick)
4. **typing**: Sequential single-key input mode

### Transitions
```
idle → collecting       (letter key pressed)
collecting → choosing   (all keys released + 60ms settle, chord resolved)
collecting → typing     (no overlap / brief overlap → fallback)
choosing → idle         (word confirmed via number key, space, enter, or new chord)
typing → idle           (space commits, or 800ms inactivity auto-commits)
typing → collecting     (keys start overlapping → flush typing, begin chord)
```

### Key Timers
- **Chord window** (150ms default, configurable 50-400ms): after last keydown, schedule resolve check
- **Settle delay** (60ms): after all keys released, wait before resolving (debounce)
- **Auto-commit** (800ms): in typing mode, commit buffer after inactivity
- **Overlap threshold** (80ms): minimum overlap duration to count as intentional chord

## Punctuation and Special Keys
- Period, comma, exclamation, etc.: append to current typing buffer or last output word
- If in choosing phase, punctuation confirms the current pick first, then appends
- Apostrophe: works in typing mode for contractions ("don't", "it's")
- Backspace: in collecting phase removes last chord key; in typing removes last char; otherwise removes last output word
- Space: commits typing buffer; in choosing phase confirms current pick

## Case Handling
- Chord lookup always uses lowercase
- In typing mode (fallback), original case is preserved via `chordKeys.originalCase` array
- Capital "I" works: typed as Shift+I → preserved as "I" in output

## UI/Aesthetic
- Typewriter/literary aesthetic: cream paper background with faint ruled lines and grain texture
- Fonts: Playfair Display (title), Special Elite (keys/output), Courier Prime (body)
- Round mechanical key bubbles with 3D shadow effect
- Ink-on-paper color scheme: dark brown ink on off-white paper
- Key strike animation on keydown
- Candidate options shown with red number labels
- Chord history log at bottom showing matched/unmatched attempts

## File Structure
- `index.html` — Complete self-contained prototype (HTML + CSS + JS, word list inlined)
- `words_freq.txt` — Word list source file (one word per line, frequency-ordered)
- `test.js` — Node.js test harness with 26 tests simulating timed key events
- `find_ghosts.js` — Utility to identify which 3-letter words ghost on a typical keyboard matrix
- `SPEC.md` — This file

## Test Harness (test.js)

### Architecture
- `StenotypeEngine` class mirrors the browser state machine with simulated timers
- `advanceTime(ms)` steps through pending timers chronologically (not batched)
- `wouldGhostNewKey(heldKeys, newKey)` checks matrix rectangle ghosting

### Test Helpers
- `chord(keys, holdMs=120)`: press all keys ~simultaneously (5ms apart), hold, release
- `typeSeq(str, gapMs=80)`: press/release one key at a time with gaps
- `wait(ms)`: pause between actions

### Test Coverage (26 tests)
1. Basic single-match chords ("the", "dog")
2. Sequential typing ("osmosis")
3. Punctuation after chord
4. Multi-word sequences (chord + chord, chord + type + chord)
5. Multi-match picking (number keys 1-9)
6. Full sentence ("I hope so.")
7. Ghosting detection and safe chords
8. Punctuation confirms default multi-match pick
9. Backspace deletes last word
10. Preference locking (pick same option twice → lock → auto-confirm)
11. Double letter input ("book")
12. Capital letters ("I")
13. Apostrophes in typing ("don't", "it's")
14. Shift in chord mode (lowercase resolution)
15. Fast rollover typing vs deliberate chord (overlap threshold)
16. No-match sustained chord dismissed (not typed)
