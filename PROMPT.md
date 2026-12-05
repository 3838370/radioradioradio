# radioradioradio: running it, how it's built, and growing the pattern bank

The radio never plays AI audio. It plays **grids**. The `patterns/` files hold the bank of
AI-written layers, each a grid made from its phrases, and the composer picks, recomposes,
mutates and chains them while the genre
drifts slowly (8–20 minutes each) through four IDM genres, each at its own tempo:
- **acid** (~132 BPM): Aphex Twin's acid and braindance (*Analord*, *Richard D. James Album*). Raw 303, 808/909, odd-interval motifs.
- **dub** (~120 BPM): dub techno and Gas. Chord stabs into long delays, a muffled kick.
- **space** (~84 BPM): drifting space ambient (*Aethereon*) and FSOL collage.
- **idm** (~118 BPM; called ae before, old saves and patterns map to it): Autechre (*AE_LIVE 2016–2018*). Generated, shifting rhythms, harsh FM, lines with no tonic.

The order is drawn at random, leaning on each genre's `tends` (`src/music/Genres.js`) (acid into idm, idm into acid or space, space into dub...). The genres of earlier versions (fog, deep, atmos, rave, industrial) map to these, both in saved choices and in your saved patterns' flavours; SAW, DRILL, BOC, MINIMAL and DARK were taken out (their patterns that also served these four moved into their folders).

On top of the genre, an **arc** moves through sections, following a **set plan**: a set of 20-40 minutes (PARAMS **set**, 30 by default) whose energy starts low, rises in waves to a peak about two thirds in, holds a little and comes down; then the next set. The next section is drawn by how close its level is to the plan then (and whether the plan rises or falls), by the genre, and from gradual passages only (never from a peak or tension straight to sparse; a genre hand-over from a busy section goes through release). Sections last at least 16 bars. The composer's energy is half the plan, half the genre and section; the layer count and the grids' pace follow it. `radio.simulate()` draws it (.svg). Tension comes two ways, fast or slow:

| Section | Layers | Tempo | Character |
|---|---|---|---|
| sparse | 1–2 | ×0.85 | no drums, long delays and vibrato |
| drift | 2–4 | ×0.92 | slow and wet |
| build | 3–4 | ×1.00 | the rhythm comes back |
| tension | 4–5 | ×1.04 | drier and brighter |
| **surge** | 5–6 | ×1.10 | fast tension: drums and bass first, dry and bright |
| peak | 6 | ×1.12 | everything in |
| **dread** | 4–6 | ×0.84 | slow tension: heavy, bass and drums first, closed filter, grit |
| **suspense** | 1–3 | ×0.86 | slow, empty tension: no drums or perc, filter opening, resonance rising |
| release | 2–4 | ×0.95 | thinning out |
| collapse | 2–3 | ×0.84 | after a peak: dark, wet, wobbly |

- With density on **auto**, the section gives the range of layers and the genre's energy picks within it.
- Each genre prefers some sections and avoids others, and caps the layers:
  - acid → build, tension and surge;
  - idm → surge, suspense, collapse and dread;
  - dub → drift, build and dread;
  - space → sparse, suspense and drift (at most 4 layers);
  - acid and idm → up to 6 layers.
- Over hours, auto spends about a quarter of the time on 1–2 layers, 45% on 3–4 and 30% on 5–6, and over 40% in tense sections.

**Steering by hand.** When density or tempo is on manual, the radio reads what you're doing and holds the arc in the matching section. The HUD shows it with **MANUAL** next to the section name.
- **Layers** are read together with the tempo, if that's on manual too (against the genre's tempo):

  | | slower | normal | faster |
  |---|---|---|---|
  | 1–2 layers | suspense (sparse going down) | sparse / drift | build |
  | 3–4 layers | dread going down, else drift | drift / build | tension |
  | 5–6 layers | **dread** | tension / peak | **surge** (peak with 6) |

  Going down at a normal tempo gives release, or collapse after a peak or surge.
- **Tempo** alone (layers on auto): much slower is sparse, slower is drift, faster is tension and much faster is surge.

When you tick auto again, the arc carries on from that section and keeps your **register**:
- The next sections are drawn close to it in level and tempo, staying in the same one included.
- The tempo stays near yours.
- The next genre leans towards genres of similar intensity and tempo (slow and sparse → space, dub; full and fast → acid, idm).

The pull fades out evenly over **5 minutes**, whatever the tempo: half after 2½ minutes, gone at 5. After that the radio wanders freely again.


## Running it
- Start the local server in this folder, `serve.py`: it turns browser caching off so code
  changes always show up on reload, serves `.js` as JavaScript, and lets the Instrumentos panel
  save sounds to their files:
  ```bash
  python serve.py
  ```
  Then open http://localhost:8765 and click **▶ Tune in**. With `python -m http.server` the browser may keep old copies of the files (use Ctrl+Shift+R), and on Windows it may serve `.js` as plain text, which the browser refuses for modules.
- `test.html` on the same server runs the checks. (Outside the repository, the project's helper `Scripts/testar.py` runs them in a headless Chrome; `python Scripts/testar.py --radio 60` plays the radio silently for a minute and reports the log and any errors.)
- **URL flags:** `?fast=1` (each genre lasts about 1 minute and the pace is divided by 8), `?seed=123` (repeatable choices).
- **Controls:**
  - **Pace:** how often something changes (every 4–64 bars).
  - **Lock** (right, next to the panel button; the `freeze` setting in code): see below.
    - On **auto** (the default) the composer alternates periods of short and long paces, each lasting 32–96 bars or until the section changes. Busy sections (build, tension, surge, peak) lean to 4–16 bars, calm ones to 32–64, and dread sits in between. The slider and its label (`auto: every 16 bars`) show the pace in use.
    - Moving the slider turns auto off and holds your pace until you tick auto again.
    - Lock holds the code: no swaps, resets, mutations or auto fx rewrites. The HUD says `CODE LOCKED`.
    - A manual density still adds or drops layers while locked; on auto, the count stays as it is.
  - **Variation:** how big each change is.
  - **Density:** the number of layers, 1–6 (one per role).
    - On **auto** the slider sits on the number of layers playing; the arc chooses (up to 4–6, depending on the genre). While the count is moving, the label shows where it's heading, e.g. `auto 2 → 5`. Muted layers are counted apart, e.g. `auto 4 (1 M)`.
    - Moving the slider turns auto off and holds exactly that many layers.
    - Layers enter or leave two at a time, every 2 bars, until the count is reached.
  - **Tempo:** set it yourself, or tick **auto** to follow the genre. Moving the slider turns auto off.
  - **Steps:** the loops' cycle in 16th steps. Choose **auto** (whatever the patterns bring), a straight count (**4, 8, 16, 32**, the pattern's longest short loop) or an odd IDM one (**7, 11, 12, 14, 17, 18, 20, 22, 24, 28**).
    - The radio then picks only patterns that have that cycle, from any genre, and swaps the free layers that don't. Long loops (pads, drones) fit any count.
    - The odd counts have only a few patterns, mostly drums, perc and lead; roles with none fall back to the usual choice.
  - **Key and mode:** pick them, or leave them on auto.
  - **Volume.**
- **[PARAMS]** (top right) opens a second row with what the radio decides by itself, built from `Settings.SCHEMA`:
  - **variation:** how often it swaps patterns, plays new versions, swaps timbres, drops layers out, scatters collage, changes progression (×, 1 = as designed);
  - **feel:** detune (0 = in tune; 0.5 by default);
  - **harmony:** chance to modulate, and whether key changes wait for a calm moment;
  - **transitions:** calm hand-over between genres, how long each genre lasts (min/max minutes), fade in/out bars, tempo glide bars, section length;
  - **genre** (the one playing, or one you pick): tempo, energy, max layers, tape wow, modes and bars per chord.
  - **↺** resets one; **export / import** a .json; **reset all**. Saved in the browser with the rest.
- **Styles:** click a style's name in the top bar (DEEP, SPACE, RAVE…) to turn it on or off.
  - Struck-through styles never play, and at least one stays on. The choice is saved.
  - Turning off the style playing now moves to another one at once.
- **[↻ REFRESH]** (top right, or the **R** key): swaps every playing layer for new patterns from the next phrase. Locked layers stay.
- **Views:** the **⇄** button (bottom right of the stage, or the **V** key) cycles grid → cards → full code → sequencer → grid (the radio opens on the grid). All four show the same code. The XY pad and the EQ at the foot work in every view.
  - **Full code:** every playing layer's code as one program, live; with Freeze on it doesn't change (Freeze also stops auto from rewriting the fx lines). Scroll with the wheel; **[COPY]** copies it all.
  - **Sequencer:** one block per layer and one row per sound (`folder:n` samples, synth names with `~`). Each row shows the cycle of the loop that plays it, in 16th steps: 16 for a bar, or 12, 20, 22… for IDM loops of other lengths (loops longer than 32 steps show the bar being heard). Its length is written at the row's end. Cells are wide, low bars that light white as the playhead passes a hit. The HUD shows the lengths playing next to the BPM, e.g. `16 STEPS` or `12 · 16 STEPS` for a polyrhythm. A sound switched off is written into the layer's code and locks the layer:
    - **[●]/[○]** turns a sound on or off, through a `mute('key', …)` line in the code's head.
    - The cells only show what the grids play; a grid's cells are edited in the **grid** view.
    - Clicking a sound's **name** plays it; **[M] [L]** mute and lock the layer.
- **EQ** (bottom, left of the spectrum): four points (LOW, LO-MID, HI-MID, HIGH) that sit on the curve.
  - Drag one: sideways for frequency, up and down for level.
  - **[RESET]** or a double-click sets it flat.
- **Card buttons** (bottom-right corner of each card): **≈** opens the sound panel, **M** mutes the layer, **L** locks it (the composer won't touch it), and **↻** swaps it for a different pattern.
- **Drag numbers:** drag any number in a card's code up or down to hear it change at once. Big numbers (filters) move exponentially; small ones step.
- **Sound panel (≈):** four tabs.
  - **Camada:** volume, filter, resonance, reverb, delay, wobble and crush for one layer. The sliders rewrite its `fx({...})` line, and there are links to the instruments and samples it uses.
  - **Instrumentos:** every sound, organised as its files are: pick the instrument (bateria, percussão, baixo, teclas, melodia, textura), then a sound in its groups (bombos, tarolas, hihats…). Every field the sound engine reads is a control (built from `SoundFields`); sounds made of parts (the drums rebuilt in code) edit one part at a time, with **▶ original** and **▶ A/B** against the sample they rebuild. Edits are heard at once, show in the sound's code and are marked "por guardar" until **guardar** writes them to the sound's file (through the local server `serve.py`; online they can't be saved). **guardar como** makes a new file in the same folder, **desfazer** goes back to the file, **apagar** deletes it.
  - **Samples:** browse the Dirt-Samples folders and your own sounds. Shape them with pitch/rate, start, length and reverse, then listen and copy the sound for a grid (`{ s: 'folder', n, ... }`).
  - **Guardar:** your saved patterns and sounds, the sounds with changes not yet saved to their files, plus .json export/import.
- **XY pad** (bottom right): X is the master filter, Y the space (reverb/delay). Double-click resets.
- **Your own sounds:** drag .wav / .mp3 / .ogg files onto the window. In a grid they are `{ s: 'my', n }`.
- **Saving:** every edit is saved in this browser. Edited layers become `user_…` patterns that the composer also picks.
- **Live coding:** click anything else on a card to edit its code. The editor opens across the full width, and the layer is held while it is open.
  - **Click outside the editor** to run your code from the next bar and close it.
  - **Ctrl+Enter** runs the code and keeps you editing.
  - **Esc** closes without running, and **Tab** indents.  - Code with an error is refused and the old code keeps playing.
  - An edited layer is locked and marked `[edited]`. Unlock it (L) to let the composer mutate it again, using your code as its new starting point.
- **The card shows everything that makes the sound:**
  - one `inst('name', {...})` line for each sound the layer plays (edit it there and the sound changes, in the Instrumentos tab too, "por guardar")
  - a full `fx({...})` line, which the automation rewrites as it moves and the Camada sliders also write to
  - a highlighted comment for the effect pads active right now, e.g. `// + REVERB WASH (rev +0.45)`
  - The composer only mutates the code below these lines.
- **Effect pads** (bottom bar): DELAY THROW, DUB ECHO, WARP, REVERB WASH, FILTER, STUTTER, VIBRATO and REVERSE.
  - **Left click** holds a pad (on while pressed); **right click** latches it (on/off).
  - Keys **1–8** hold; **Shift+1–8** latch.
  - Dashed pads were fired by the radio itself.
- **Delay bar:**
  - **time** in note values; with **auto**, the radio changes it now and then, and the **glide** bends the echoes' pitch, Aphex-style
  - **feedback**
  - **fx auto:** how often the radio plays the pads by itself
- **Keys:** **N** changes something now, **T** skips the genre forward, **S** skips the section, **M** mutes everything.

## Code map (ES modules: one class per file, each importing what it uses)
- `src/main.js` starts the radio; `src/all.js` re-exports everything (the tests use it).
- `src/core`: Emitter, Settings (every knob and PARAMS parameter, described once in `SCHEMA` and `GENRE_SCHEMA`), Store (localStorage `radioradioradio-v3`, read from `radio-ai-v3` once), Rng, Logger, MathUtil
- `src/audio`:
  - Clock and Scheduler (lookahead timing)
  - SampleLibrary (Dirt-Samples)
  - AudioEngine, Bus and Mixer (the per-layer chains and the clean mix: groups drums / bass / music, low cut, kick sidechain, limiter with a −1 dB ceiling, level meter; TapeMotion keeps the tape's wow, scaled per genre, and the vibrato and tape-stop pads; no hiss)
  - Reverb: an algorithmic Freeverb-style reverb. It replaced p5.Reverb, whose long convolution caused crackling.
  - FxRack: the 8 effect pads and the master delay
  - SynthVoice (its random drift and notes' detune scaled by PARAMS detune) and SampleVoice; SoundFields describes every field of a sound's recipe (the Instrumentos panel is built from it, and a test keeps it equal to what SynthVoice reads)
  - InstrumentLoader (reads `instrumentos/**/*.inst`, one file per sound; saves through the local server) and InstrumentLibrary (the sounds by name, changes "por guardar", which sound replaces which sample)
  - A sample with a sound that says `// substitui: folder:n` always plays that sound instead (AudioEngine.codedFor, with the sample's rate/cut/attack via codedNote and SoundFields.atRate); its file is never loaded. Samples without one (breaks, voices, field sounds) play their file. Each card carries the inst lines of the drums it plays.
- `src/lang`: the language itself. LiveCoder compiles, hot-swaps and rolls back code (and captures `fx()`, `params()` and `mute()`), LanguageApi is what code can call (`grid()` and the head lines) and plays the grids, Grid reads and walks them, plus CodeTools (the head lines: inst, params, fx, mute; a grid's cells), Layer, Loop and Iteration (a grid's turn) and Theory.
- `src/music`:
  - Genres: everything that makes each genre itself, in one table: tempo, intensity, where it tends to go, the sections it prefers and its layer cap, modes, progressions, chord length (`chordBars`), tape wow, role order, collage pool, and its **palette** (instruments per family) and **kits** (sample folders per family). The PARAMS row lays the listener's values over it.
  - GenreDrift: the slow journey between genres
  - Arc: the sections, fast and slow tension, the genres' section preferences
  - Harmony: key, mode, progression and chord length; a key change can wait for a calm moment
  - GridMaker and GridComposer: a pattern's grid composed again from its phrases each time it comes in (and every 16 bars); GridGen: the small changes a grid gets bar by bar (never stuck)
  - Families: synths and sample folders that can stand in for each other
  - Variation: new values for a layer's `params()` (a version, a timbre move); never touches the grid
  - Memory: what the session has heard (fatigue per pattern, versions heard)
  - PatternLoader (reads `patterns/**/*.rad`), PatternBank
  - Composer: decides every move. Count changes come first, then a misfit for the genre, then one move drawn by score from: swap, new version, timbre, reset, dropout (dub drop for 1–4 bars), reharmonise, collage phrase, tempo push or drag. Scores depend on the variation knob, the section (`Composer.INTENT`), the genre, the PARAMS weights and the layer's age. Before a section changes there's a break or a fill. It shares the work out to:
    - Layers: the layers playing and their life (enter, fade out, replace, params, mute, lock, edits)
    - Transitions: genre hand-overs (through a quiet section), key changes when calm, and how each layer comes in and goes out: a style over phrases of 4 bars, played on its Bus (transition lowpass/highpass and a throw send to the delay). In: filter opens, drums tops first with the kick on the "1", a plain fade, or at once (first layers, a beat right after a break = a composed drop). Out: filter closes, dub echo throw, the grid empties bar by bar (IDM), a rare reversed tape in collapse. Drums/bass swaps overlap with the new tops and swap the lows on the "1"; never two basslines
    - Steering: what the listener does by hand (manual layers and tempo pick a section)
    - FxAuto: effect pads, delay jumps, breaks and fills
- `src/ui`: ControlPanel and ParamsBar (HTML: the top bar and the PARAMS row), Input (mouse and keys), CardGrid, CodeCard, CodeHighlighter, Hud, LogView, Spectrum, Theme, and the side panels
- `src/App.js`: wires everything and runs p5 in instance mode
- `patterns/<genre>/<id>.rad`: the bank, one file per pattern, listed in `patterns/index.txt` (made by `Scripts\indexar_padroes.py`)

---

## The prompt (copy everything below this line)

You are writing layers for an endless IDM radio. Each layer is a **grid**: rows of cells that
cursors walk, Befunge-style, playing the sounds they land on. Write **N new patterns** with
role **ROLE** (`drums`, `perc`, `bass`, `keys`, `lead` or `texture`) for the genre **GENRE**
(one of `acid`, `dub`, `space`, `idm`; see the list at the top of this file). Nothing EDM: no
supersaws, hoovers, risers with drops, festival stabs or "yeah" shouts. Melodies should not
close like songs.

Write each pattern in 4-beat bars at its own genre's tempo.

### Output format
Return each pattern as a `.rad` file: a short header in comments, then the code. Name it
`<id>.rad` (it goes in `patterns/<genre>/`, and its path in `patterns/index.txt`).

```js
// role: bass
// genres: dub 1
// energy: 0.3-1
// frases: 8x a1 . . . . . a1 .
params({ acid_bass: 'sh_bass' })
fx({ lpf: 650, rev: 0.05 })
grid('grelha', [
  '@>a1 . . . . . a1 v',
  'v . . a1 . a1 . <',
  '>a1 . . . . . . v',
  'v a1 . . . a1 . <a3*',
], { a: { som: P.acid_bass, amp: 0.32, dur: 2, opts: { cutoff: 500 }, oitava: 0 } }, { passo: 1/2, ciclo: 8, tom: 'a', semente: 49876 })
```
- the file name (the id): prefixed with the genre (`acid_`, `dub_`, `space_`, `ae_`), snake_case, unique.
- `role`: `drums`, `perc`, `bass`, `keys`, `lead` or `texture`.
- `genres`: how well the layer fits each genre, 0..1. Use crossover weights so layers can bridge between genres.
- `energy`: the min-max range of intensity (0..1) where it fits.
- `frases`: **the phrases**, a cell per step (at the grid's `passo`): what the layer plays, bar after bar, with its variations. Each time the pattern comes in (and every 16 bars) the radio composes its grid again from them: the most heard phrase leads, the others become rows, joined by arrows. Cells are separated by spaces, `.` is a silent step, `+` joins sounds played together (`k+H`), `Nx` repeats a part, and ` | ` separates parts. At least 8 steps.
- `params({ ... })`: the instruments and sample folders the radio may swap. Name each instrument by its **family** and each sample folder by its **kit family** (see `src/music/Families.js`: `pad`, `bell`, `lead`, `sub`, `acid`... and `kick`, `snare`, `hat`, `rim`, `kit`, `perc`...), and use them in the grid's sounds as `P.pad`, `P.kick`. The radio swaps them for others of the family that the genre playing allows (Genres: `palette`, `kits`). Sounds with no family stay written in the grid.

### Language
A layer's code has only these lines, all at the top level; the grid is what plays.
- `grid('grelha', rows, sounds, opts)`: each turn its cursors walk `ciclo` steps (16 by default) of the grid and play what they land on; the next turn carries on from there. Rows are strings of cells separated by spaces (rows of 4 to 8 cells; the row's length is the layer's cycle: rows of 5, 6, 7 against 8 are polymeter).
  - **Cells:** `@` a cursor starts (with `> < ^ v` its direction; 4 at most; none: the top left, going right). `> < ^ v` turn it, always (as in Befunge). A composed grid is a musical crossword: every row is a sequence (variations of the code's phrases) and 1 to 3 columns are vertical sequences crossing them; the box is as big as its sequences (2×2 to 16×16, not always square; odd 5 7 11 13 in tension, 8 or 16 at the peak). The cursor loops its row until a turn on a crossing (a `?`, or `v` `^` into the column, `>` `<` out of it), drawn anew for every grid. `?` a direction by chance. `.` rest, `#` skip the next cell, `=` wait for the next bar, `~` hold the note one step more. `a`–`z` a sound of the list (`v` never is one), `A`–`Z` the same accented, `kh` two at once. `1`–`7` a degree for the `tom` sound, `b3` sound b on degree 3, `'` `,` an octave up/down. `*` a roll (twice in the step), `%` at the end: it plays half the time.
  - **Sounds:** a letter → `{ s: 'folder', n, amp, rate, pan, begin, cut, reverse }` (a sample; `cut` in beats, `begin` 0..1), or `{ som: 'instrument', amp, dur, oitava, acorde, opts: { cutoff, res, attack, release } }` (an instrument of the INSTRUMENTOS panel; `dur` in beats), or just `'instrument'`. Degrees follow the current chord and never leave the mode; drum instruments play at their own pitch.
  - **Options:** `passo` (beats per step: 1/4 a sixteenth, 1/2, 1, 4 for pads), `ciclo` (steps per turn), `tom` (the letter that plays bare degrees), `oitava`, `graus` ('acorde' or 'tom'), `fixo` (strong beats on chord tones), `acorde` (3 or 4: chord stabs), `dur`, `vol`, `swing` (0..0.5 of a step, the odd steps late), `semente` (the seed: chance walks the same way every time, in the probe, the sound and a pasted copy), `tipo` ('maestro': chords and sections bar by bar; 'efeitos': rows `linhas: ['filtro', 'reverb', 'pads', ...]` of 0-9 curves and pads 1-8).
  - While it plays, the radio changes a cell now and then: each layer on its own pace (every 4–8 bars in a build-up, 8–24 when calm; twice as long in dub), one layer at a time, in the section's direction (a build-up grows, a release thins out, tension moves things around), never leaving the grid stuck. Now and then a new arrangement of the phrases comes in a row a bar. So write a groove that can repeat for a while.
- `params({ name: 'value', ... })`: the instruments and folders the radio may swap, read in the sounds as `P.name`.
- `fx({ lpf, res, rev, delay, amp, wobble, crush })`: the layer's filter, reverb send (0..0.7), delay send (0..0.6), level, tape wobble (0..0.9, pitch drift) and bit-crush (0..0.6).
- `mute('folder:n', 'instrument')`: those sounds stay quiet (the sequencer writes this line).
- `inst('name', { osc: [...], attack, release, cutoff, ... })`: defines or changes a sound (the fields of `SoundFields`; `{ layers: [...] }` for a sound made of parts). A third argument `{ substitui: '808bd:5' }` makes it play instead of that sample (always). The radio writes these lines itself, so patterns don't need them. Every sound lives in its own file, `instrumentos/<instrument>/<group>/<name>.inst`.
- `setup({ bpm, key, mode, progression, chordBars })`: the tempo and harmony of a whole program. The full code starts with it; pasting the full code back ([COLAR]) applies it.
- The instruments (`som`):
  - **Pianos:** `piano`, `felt`, `grand`, `rhodes`, `broken_piano` (detuned, for dread), `toy_piano`
  - **Acid and FM:** `acid_303`, `acid_sq`, `acid_dirty`, `fm_sub`, `fm_metal`, `glitch_blip`, `clap_synth`, `stab`
  - **The city:** `voice_ah`, `voice_oo`, `traffic`, `metro_doors`, `metro_chime`, `alarm`, `door_slam`, `footstep`, `anvil`, `welder`, `steam`, `hum`
  - `strings`, `brass`, `choir`, `haze`, `epiano`, `keys`, `bell`, `glass`, `mono`, `pulse`, `sub`, `drone`, `pluck`, `acid`
  - **Basses:** `sub808`, `fm_bass`
  - **Leads:** `sync_lead`, `chip`, `metal_lead`, `screech`
  - **Dark:** `dark_pad`, `horror`, `noise_drone`, `choir_dark`
  - **Synth drums:** `kick_synth`, `snare_synth`, `hat_synth`, `tom_synth`, `clank`, `zap`
  - **Industrial and city:** `grind`, `machine`, `metro_rumble`, `metro_brake`, `rail`
  - **Aphex Twin:** `prepared_piano`, `prepared_mute`, `saw2_square`, `tb303_saw`, `tb303_square`, `braindance_bass`, `aphex_lead`
  - **Boards of Canada:** `boc_pad`, `boc_lead`, `boc_flute`, `boc_choir`
  - **Efdemin:** `efd_bell`, `efd_organ`, `efd_stab`, `efd_pad`
  - **Autechre:** `ae_fm_perc`, `ae_grain`, `ae_bass`, `ae_blip`
  - **Drill:** `drill_sub`
  - **FM, DX-style:** `dx_pad`, `dx_bell`, `dx_marimba`, `dx_brass`, `dx_bass`, `fm_glass`
  - **Analog:** `sh_lead`, `sh_bass`, `warm_pad`, `juno_pad`, `string_machine`, `pwm_pad`, `soft_saw`
  - **Dub techno:** `dub_chord`, `dub_stab_m7`, `dub_pad_wash`, `dub_sub`, `dub_rim`, and the beds `hiss_bed`, `vinyl_bed`, `hum_bed`
  - **Space:** `space_choir`, `space_drone_slow`, `shimmer_pad`, `glass_drone`, `cosmic_sweep`
  - **Tension:** `dread_sub`, `dread_pad`, `low_brass`, `riser_slow`, `tension_string`, `metal_scrape`
  - **Collage (FSOL):** `radio_tune`, `tape_warble`, `formant_voice`, `shortwave`
  - The drums rebuilt in code (`bombo_808bd_05`, `tarola_808sd_12`, `hihat_808_01`...) are in the INSTRUMENTOS panel, under bateria.

### Samples (Dirt-Samples folders; `n` picks a file)
- **Vintage drum machines:**
  - `dr2` (DR-110): 0 closed hat, 1 clap, 2 cymbal, 3 kick, 4 open hat, 5 snare
  - `drumtraks`: 0 cabasa, 1 claps, 4 closed hat, 5 open hat, 6 kick, 8 rim, 9 snare, 10 tambourine
  - `odx`: 0 kick, 1 snare, 2 shaker, 3 rim, 4 ride
  - `808bd` (25), `808sd` (25), `808` (n:1 closed hat)
- **Breaks:**
  - `amencutup`: 32 slices of the amen break (2 bars of 16ths). At 170 BPM, a slice a step with `rate: 1.25, cut: 0.25`.
  - `jungle`: 0 closed hat, 5 kick, 11 snare
- **Clean kit:** `bd` (24 kicks), `sn` (52 snares), `hh27` n:0 closed hat.
- **Pads:** `pad` (3 long pads).
- **Abstract:** `glitch` / `glitch2` (0 BD, 3 HH, 7 SN, 2 FX), `click`, `metal`, `tok`, `industrial`.
- **Atmosphere:** `space`, `wind`, `birds`, `outdoor` (field recordings), `speech` and `mouth` (voices).

### Taste rules (no slop)
1. **Calm and repetitive.** One idea per layer: a phrase and its variations. The radio does the changing (another arrangement each time, a cell or two a bar).
2. **Depth over detail:** low-pass most things, generous reverb, `wobble` on pads and leads.
3. **Keep levels sane:** kicks 0.6–0.9, hats 0.05–0.25, percussion 0.1–0.3, synths 0.15–0.5.
4. **Stay in harmony:** degrees only (`a1`, `a5'`), never note names.
5. **Leave space.** Silence is part of the groove: dots in the phrases.

Write the patterns now.
