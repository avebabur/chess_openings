// Your notes, in the left column under Your repertoire: what you wrote about
// the moves of this position (by POSITION, so any move order finds it), where
// the game on the page left your repertoire, and "Save to repertoire": the
// moves up to the board's position become a repertoire line and what is
// written on them in the study (comment, symbols, arrows and squares) is
// saved as notes. A move of yours marked ?, ?? or ?! is kept as a note but the
// line stops before it. Saved notes are copied into one Lichess study per
// opening by the app (backend/opening_studies.py).
//
// Lookups are src/notebook-core.js; the moves and what is written on them come
// from Lichess's controller (page-bridge.js notesPath).
(() => {
  const OX = globalThis.OX;
  const N = OX.notes;
  const R = OX.rep;
  const START = R.START;
  const MIN_GAME_PLIES = 6;
  const label = color => (color === 'white' ? 'White' : 'Black');
  // The colour you had on a finished game of yours (repertoire.js), else
  // the side at the bottom of the board: the repertoire box above uses the
  // same, so both speak of one colour.
  const playedSide = () => OX.playedSide?.() || null;
  const boardSide = () => playedSide()
    || (document.querySelector('main.analyse .cg-wrap')?.classList.contains('orientation-black') ? 'black' : 'white');

  const cache = { index: null, at: 0, loading: null, studies: null, studiesAt: 0 };
  // What a study had written on a move when you saved a different note on it
  // in the box (N.writtenKey): your note counts, not that old text. Without
  // this the box said "Changed, Save?" right under "Note saved.", and Save to
  // repertoire put the study's old words back. Until the study is edited.
  // Kept for the tab's life (sessionStorage): a reload brought the tag back.
  const KEPT = 'ox.notesKept';
  const kept = new Set((() => { try { return JSON.parse(sessionStorage.getItem(KEPT) || '[]'); } catch { return []; } })());
  const keep = written => {
    kept.add(written);
    try { sessionStorage.setItem(KEPT, JSON.stringify([...kept].slice(-200))); } catch { /* storage blocked */ }
  };
  OX.loadNotes = async () => {
    if (cache.index && Date.now() - cache.at < 60_000) return cache.index;
    if (!cache.loading) {
      const request = OX.bridge.api('GET', '/notebook/notes').then(answer => {
        if (cache.loading !== request) return OX.loadNotes();
        cache.index = N.buildNotes(answer.notes);
        cache.at = Date.now();
        return cache.index;
      }).finally(() => { if (cache.loading === request) cache.loading = null; });
      cache.loading = request;
    }
    return cache.loading;
  };
  const forget = () => { cache.index = null; cache.loading = null; cache.studies = null; };
  OX.on('repertoireChanged', forget);

  async function loadStudies() {
    if (cache.studies && Date.now() - cache.studiesAt < 30_000) return cache.studies;
    cache.studies = await OX.bridge.api('GET', '/notebook/studies');
    cache.studiesAt = Date.now();
    return cache.studies;
  }

  // The line on the board from the normal start: [{ key, uci, san, comment,
  // nags, shapes }] (key = the position the move is played from), plus the
  // game's main line. null when Lichess's controller can't be reached.
  function readLine() {
    const data = OX.lichess.notesPath();
    if (!data) return null;
    const fromStart = data.start && OX.positionKey(data.start) === OX.positionKey(START);
    let before = data.start;
    const moves = data.nodes.map(node => {
      const move = { key: before ? OX.positionKey(before) : null, ply: node.ply, fen: node.fen, uci: N.standardUci(node), san: node.san,
        comment: node.comment, nags: node.nags, shapes: node.shapes };
      before = node.fen;
      return move;
    });
    return { moves, fromStart, mainline: data.mainline, study: data.study };
  }

  OX.defineFeature({
    id: 'notebook',
    name: 'Your notes',
    pages: ['analyse'],
    anchors: ['side'],
    needsPosition: true,
    order: 5,
    // Inside the repertoire box, as its last section: one box in the left
    // column instead of two fighting the explorer for the room beside the
    // board (explorerleft.js limits that box's height; it scrolls). Its own
    // card only if the repertoire box is not there.
    place: {
      anchor: 'side',
      // Hidden on purpose with nothing to say (no move on the board and no
      // note, or the app offline: the box above says so). With no height it
      // was reported as broken by a Lichess change.
      zeroHeightOk: true,
      custom(side, host) {
        const box = document.querySelector('[data-ox-host="repertoire"]')?.shadowRoot?.querySelector('.ox');
        const parent = box || side;
        if (host.parentNode !== parent || (!box && host.nextSibling)) parent.append(host);
        host.classList.toggle('ox-own-card', !box);
      },
    },

    create(host, root) {
      root.classList.add('notebook');
      let notes = null;
      let rep = null;
      let studies = null;
      let position = null;
      let side = boardSide();
      let alive = true;
      let busy = false;
      let token = 0;
      let editing = null;   // { key, fen, uci, san, comment, nags, shapes } while the editor is open
      let message = null;   // { text, cls, at } after Save
      let lastLook = 0;
      let lastSignature = '';
      // After the editor closes (Save note, Remove, Cancel, Escape) the
      // keyboard goes back to the button that opened it: it fell to the page
      // (Tab started again from Lichess's top menu).
      let focusHead = false;
      const closeEditor = () => { editing = null; focusHead = true; render(); };
      const body = OX.el('div', {}, OX.el('div', { class: 'dim', text: 'Loading…' }));
      root.append(body);

      // What is written on the board's move (comment, symbols, drawings).
      const writtenHere = () => {
        const line = readLine();
        const current = line?.moves.at(-1);
        return current ? JSON.stringify([line.moves.length, current.ply, current.comment, current.nags, current.shapes]) : '';
      };
      const say = (text, cls = 'ok') => { message = { text, cls, at: position?.key }; render(); };

      async function save(line) {
        if (busy) return;
        busy = true;
        render();
        try {
          const answer = await OX.bridge.api('POST', '/notebook/save', N.savePayload(side, line, kept));
          const parts = [];
          if (answer.branch) parts.push(`Saved ${answer.saved_moves} moves to your ${label(side)} repertoire`);
          else if (answer.saved_moves) parts.push('These moves were already in your repertoire');
          if (answer.notes_saved) parts.push(`${answer.notes_saved} note${answer.notes_saved === 1 ? '' : 's'} saved`);
          let text = `${parts.join(', ') || 'Nothing written on these moves yet'}.`;
          if (answer.cut) {
            const cutMove = R.numberFrom(answer.cut.ply - 1, [answer.cut.san]);
            // Nothing is taken out of a saved line: say so when the move is in one.
            text += answer.cut_in_repertoire
              ? ` ${cutMove} is marked as a mistake but is still in a saved line: remove it in Manage saved lines if you no longer play it.`
              : ` ${cutMove} is marked as a mistake: kept as a note, not as your move.`;
          }
          message = { text, cls: 'ok', at: position?.key };
          lastSignature = writtenHere();
          OX.repertoireChanged?.();
          forget();
        } catch (error) {
          message = { text: error.offline ? OX.offlineText() : error.detail || "Couldn't save.", cls: 'bad', at: position?.key };
        }
        busy = false;
        await refresh();
      }

      async function writeNote(edit, note) {
        if (busy) return;
        busy = true;
        // The editor is drawn once (see render): say here that it is saving,
        // or a slow app left Save note looking dead for seconds.
        for (const button of edit.box?.querySelectorAll('button') || []) button.disabled = true;
        const primary = edit.box?.querySelector('.btn.primary');
        if (primary) primary.textContent = 'Saving…';
        try {
          await OX.bridge.api('PUT', '/notebook/notes', {
            color: edit.color, fen_before: edit.fen, uci: edit.uci, comment: note.comment, nags: note.nags, shapes: note.shapes,
          });
          if (edit.board && !N.sameNote(edit.board, note)) {
            const written = N.clean(edit.board);
            if (written.comment || written.nags.length || written.shapes.length) {
              keep(N.writtenKey(edit.color, { key: edit.key, uci: edit.uci, san: edit.san, ...edit.board }));
            }
          }
          editing = null;
          focusHead = true;
          message = { text: note.comment || note.nags.length || note.shapes.length ? 'Note saved.' : 'Note removed.', cls: 'ok', at: position?.key };
          OX.repertoireChanged?.();
          forget();
        } catch (error) {
          message = { text: error.offline ? OX.offlineText() : error.detail || "Couldn't save the note.", cls: 'bad', at: position?.key };
          // Drawn again with what you typed, and the message under it.
          if (editing === edit) Object.assign(edit, { comment: note.comment, nags: note.nags, box: null });
        }
        busy = false;
        await refresh();
      }

      // ---- parts of the box ----
      function noteText(note, extra = '') {
        return OX.el('span', { class: 'note-text' },
          note.nags?.length ? OX.el('b', { class: N.isBad(note) ? 'bad' : 'ok', text: `${N.symbols(note.nags)} ` }) : null,
          note.comment || (note.shapes?.length ? OX.el('span', { class: 'dim', text: 'arrows only' }) : null), extra);
      }
      // The arrows were drawn on the position after the move: from the list
      // of moves from here, the move is played first (shown on the position
      // before it, an arrow started from an empty square).
      const arrowsButton = (shapes, uci = null) => (shapes?.length ? OX.el('button', {
        class: 'link small', 'data-focus': `arrows:${uci || ''}`, title: uci ? 'Play the move and draw your saved arrows and squares (until the next move)'
          : 'Draw your saved arrows and squares on the board (until the next move)',
        onclick: () => { if (uci) OX.lichess.playUci(uci); OX.lichess.showShapes(shapes); }, text: 'Show arrows',
      }) : null);

      function gameSection(line) {
        if (!rep || !line.fromStart || (line.mainline || []).length < MIN_GAME_PLIES) return null;
        // side: the colour you played on a game of yours (see boardSide).
        const color = side;
        const left = N.gameLeft(rep, line.mainline, color);
        // Once the board is at or past that move, the repertoire box above
        // says where the line left your repertoire: not twice.
        if (!left || left.past || line.moves.length > left.at) return null;
        const move = R.numberFrom(left.at, [left.played]);
        const yours = R.numberFrom(left.at, [left.yours]);
        const mine = left.mover === color;
        return OX.el('div', { class: 'game-left' },
          OX.el('span', {},
            `This game left your ${label(color)} repertoire with `, OX.el('b', { text: move }),
            mine ? '. Your move there is ' : '. You prepared for ', OX.el('b', { text: yours }), '. '),
          OX.el('button', { class: 'link small', 'data-focus': 'go', title: 'Go to that position', onclick: () => OX.lichess.jumpToPly(left.at), text: 'Go there' }));
      }

      function editor(edit) {
        const text = OX.el('textarea', { class: 'note-input', rows: '3', maxlength: String(N.MAX_COMMENT), placeholder: 'Why this move? What to remember here?',
          'aria-label': `Your ${label(edit.color)} note on ${edit.label}` });
        text.value = edit.comment;
        let nags = [...edit.nags];
        const symbolRow = OX.el('div', { class: 'symbols' });
        const drawSymbols = () => symbolRow.replaceChildren(...N.EDIT_NAGS.map(nag => OX.el('button', {
          type: 'button', class: `symbol${nags.includes(nag) ? ' on' : ''}`, title: `Mark ${edit.san} ${N.SYMBOLS[nag]} (${N.NAG_NAMES[nag]})`,
          // A screen reader said "exclamation" for !, nothing for !?.
          'aria-label': N.NAG_NAMES[nag], 'aria-pressed': String(nags.includes(nag)),
          onclick: () => { nags = nags.includes(nag) ? nags.filter(n => n !== nag) : [nag, ...nags.filter(n => !N.EDIT_NAGS.includes(n))]; drawSymbols(); },
          text: N.SYMBOLS[nag],
        })));
        drawSymbols();
        symbolRow.setAttribute('role', 'group');
        symbolRow.setAttribute('aria-label', 'Symbol');
        // Whose note: the colour is chosen for you (see render), and can be
        // changed here. On a White board past your White repertoire the box
        // offered a Black note on White's move with only a dot to say so.
        const switchTo = color => {
          if (color === edit.color) return;
          const touched = text.value.trim() !== edit.start.comment || nags.join() !== edit.start.nags.join();
          const other = N.noteFor(notes, color, edit.key, edit.uci);
          Object.assign(edit, {
            color, saved: !!other, box: null, focus: `.colors [data-color=${color}]`,
            comment: touched ? text.value : other?.comment ?? edit.board.comment,
            nags: touched ? nags : other?.nags ?? edit.board.nags,
            shapes: edit.board.shapes.length ? edit.board.shapes : other?.shapes || [],
          });
          edit.start = { comment: edit.comment, nags: [...edit.nags] };
          render();
        };
        const colors = OX.el('div', { class: 'colors', role: 'group', 'aria-label': 'Whose note' },
          ['white', 'black'].map(color => OX.el('button', {
            type: 'button', class: color === edit.color ? 'active' : '', 'data-color': color,
            'aria-pressed': String(color === edit.color), title: `A note for your ${label(color)} repertoire`,
            onclick: () => switchTo(color),
          }, OX.el('span', { class: `dot ${color}` }), label(color))));
        const saveNote = () => writeNote(edit, { comment: text.value.trim(), nags, shapes: edit.shapes });
        // Escape closes the editor, Cmd/Ctrl+Enter saves (the keys stay in
        // the box: core.js keeps them from Lichess's shortcuts).
        text.addEventListener('keydown', event => {
          if (event.key === 'Escape') { event.preventDefault(); closeEditor(); }
          else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); saveNote(); }
        });
        return OX.el('div', { class: 'note-editor' },
          OX.el('div', { class: 'editor-head small' }, OX.el('span', {}, 'Note on ', OX.el('b', { text: edit.label }), ' for'), colors),
          symbolRow, text,
          edit.shapes.length ? OX.el('div', { class: 'dim small', text: `Keeps ${edit.shapes.length} arrow${edit.shapes.length === 1 ? '' : 's'} / square${edit.shapes.length === 1 ? '' : 's'}.` }) : null,
          OX.el('div', { class: 'btns' },
            OX.el('button', { class: 'btn primary', text: 'Save note', disabled: busy,
              title: 'Save note (⌘/Ctrl+Enter)', onclick: saveNote }),
            edit.saved ? OX.el('button', { class: 'btn', text: 'Remove note', disabled: busy,
              onclick: () => writeNote(edit, { comment: '', nags: [], shapes: [] }) }) : null,
            OX.el('button', { class: 'btn', text: 'Cancel', onclick: closeEditor })));
      }

      function studyFooter(line) {
        if (!studies || !line.fromStart || !line.moves.length) return null;
        const failed = studies.last_sync && studies.last_sync.ok === false && studies.last_sync.message;
        const family = families.current;
        const study = family && studies.studies.find(s => s.color === side && s.family === family.family);
        const chapter = study && study.chapters.find(c => c.chapter === family.chapter);
        if (!study && !failed) return null;
        return OX.el('div', { class: 'footer small' },
          study ? OX.el('span', {}, OX.el('span', { class: 'dim', text: 'In Lichess: ' }),
            OX.el('a', { href: (chapter || study).url, target: '_blank', rel: 'noopener', text: study.name }),
            chapter ? OX.el('span', { class: 'dim', text: ` · ${chapter.chapter}` }) : null) : null,
          failed ? OX.el('div', { class: 'bad', text: `Opening studies: ${studies.last_sync.message}` }) : null);
      }

      // The opening study and chapter of the line on the board (for the
      // "In Lichess:" line), asked of the app once per line.
      const families = N.familyLookup(
        moves => OX.bridge.api('GET', `/openings/classify?moves_san=${encodeURIComponent(moves)}`),
        () => render());
      const lookUpFamily = line => families.want(line.moves.map(m => m.san).join(' '));

      function render() {
        if (!alive || !notes || !position) return;
        // explorerleft.js gives the box room for the editor, and takes it
        // back once it closes.
        host.toggleAttribute('data-ox-editing', !!editing);
        root.classList.remove('offline-only');
        if (message && message.at !== position.key) message = null;
        const line = readLine();
        if (!line) { root.hidden = false; body.replaceChildren(OX.el('div', { class: 'dim', text: "Couldn't read the moves on this page." })); return; }
        if (line.fromStart && line.moves.length) lookUpFamily(line);
        const current = line.moves.at(-1) || null;
        const moveLabel = current ? N.moveLabel(current, line.moves.length - 1) : '';
        const onBoard = current ? N.clean(current) : null;
        const writtenOnBoard = !!(onBoard && (onBoard.comment || onBoard.nags.length || onBoard.shapes.length));
        // Whose notes: the board's side, or the other colour when only its
        // notes or repertoire are at this position (a White board after your
        // White repertoire was left showed nothing of the Black note on the
        // move and offered a White one). What the study has written on the
        // move is compared with, and saved to, the board's side.
        const color = writtenOnBoard ? side : N.notesColor(notes, rep, side, position.key, current);
        const saved = current?.key ? N.noteFor(notes, color, current.key, current.uci) : null;
        // What is written on this move in the study is not what you saved.
        const changedHere = writtenOnBoard && !(saved && N.sameNote(onBoard, saved)) && !kept.has(N.writtenKey(color, current));
        const openEditor = () => {
          const board = onBoard || { comment: '', nags: [], shapes: [] };
          editing = {
            color, label: moveLabel, san: current.san, uci: current.uci, key: current.key, board,
            fen: line.moves.length > 1 ? line.moves.at(-2).fen : OX.lichess.position()?.start || START,
            comment: saved?.comment ?? board.comment, nags: saved?.nags ?? board.nags,
            shapes: board.shapes.length ? board.shapes : saved?.shapes || [], saved: !!saved,
          };
          editing.start = { comment: editing.comment, nags: [...editing.nags] };
          // "Note saved." from the last save, under the editor opened again
          // on the same move, read as if this edit were already saved.
          message = null;
          render();
        };
        // One line: the title, and (with a move on the board) its note's
        // state and the way to write one.
        const parts = [OX.el('div', { class: 'section-head' },
          // While writing, the colour chosen in the editor.
          OX.el('span', { class: `dot ${editing?.color || color}` }),
          OX.el('span', { class: 'section-title', text: (editing?.color || color) === side ? 'Your notes' : `Your ${label(editing?.color || color)} notes` }),
          changedHere ? OX.el('span', { class: 'tag', title: 'What is written on this move in the study is not what you saved', text: saved ? 'Changed, Save?' : 'Not saved' }) : null,
          current && !editing ? OX.el('button', {
            class: 'link small head-action', 'data-focus': 'head', title: `${saved ? 'Edit your note on' : 'Write a note on'} ${moveLabel}`,
            text: saved ? 'Edit note' : `Note on ${moveLabel}`, onclick: openEditor,
          }) : null)];
        parts.push(gameSection(line));

        if (editing) {
          // Drawn once: a redraw while you type (the opening's name or the
          // studies arriving a moment after the move) made a new, empty
          // editor and took the focus from it, so the next keys went to
          // Lichess's shortcuts (f flipped the board).
          if (editing.box?.isConnected) return;
          editing.box = editor(editing);
          parts.push(editing.box);
          if (message) parts.push(OX.el('div', { class: `small ${message.cls}`, text: message.text }));
          root.hidden = false;
          body.replaceChildren(...parts.filter(Boolean));
          // At once, not a moment later: keys typed straight after the click
          // went to Lichess's shortcuts (space played the engine's move).
          (editing.box.querySelector(editing.focus || 'textarea') || editing.box.querySelector('textarea'))?.focus();
          editing.focus = null;
          // The whole editor in sight: beside the explorer the box is short,
          // and Save note was left under its bottom edge (51 px measured).
          editing.box.scrollIntoView({ block: 'nearest' });
          return;
        }

        // The note on the move just played.
        if (saved) {
          parts.push(OX.el('div', { class: 'note-row' },
            OX.el('div', {}, OX.el('b', { class: 'note-move-label', text: `${moveLabel} ` }), noteText(saved)),
            saved.shapes?.length ? OX.el('div', { class: 'row-links' }, arrowsButton(saved.shapes)) : null));
        }

        // What you wrote about the moves from this position.
        const here = N.notesFrom(notes, color, position.key);
        if (here.length) {
          parts.push(OX.el('div', { class: 'subhead', text: 'From here you wrote about' }));
          parts.push(OX.el('div', { class: 'list' }, here.map(note => OX.el('div', { class: 'note-move' },
            OX.el('button', { class: 'tile', 'data-focus': `play:${note.uci}`, title: `Play ${note.san}`, onclick: () => OX.lichess.playUci(note.uci), text: note.san }),
            noteText(note),
            arrowsButton(note.shapes, note.uci)))));
        }

        // Save to repertoire: only when something written on this line isn't
        // saved (a line with nothing written is saved with the repertoire
        // box's Save this line).
        if (line.fromStart && line.moves.length) {
          const changed = N.changes(notes, side, line.moves, kept);
          if (changed.length) {
            parts.push(OX.el('div', { class: 'btns' },
              OX.el('button', {
                class: 'btn primary ox-save-notes', 'data-focus': 'save', disabled: busy,
                title: `Save the moves up to here to your ${label(side)} repertoire, with what is written on them`,
                onclick: () => save(line.moves), text: busy ? 'Saving…' : 'Save to repertoire',
              }),
              OX.el('span', { class: 'dim small', text: `${changed.length} move${changed.length === 1 ? '' : 's'} with unsaved notes` })));
          }
        }
        if (message) parts.push(OX.el('div', { class: `small ${message.cls}`, text: message.text }));
        parts.push(studyFooter(line));
        const shown = parts.filter(Boolean);
        // Nothing to say here (no move on the board, no note): no section.
        root.hidden = shown.length === 1 && !current;
        // Drawn again (the studies or the opening's name arriving, a note
        // written in the study): the keyboard stays on the same button, it
        // fell to the page and Tab started again from Lichess's top menu.
        const focused = focusHead ? 'head' : root.getRootNode().activeElement?.getAttribute?.('data-focus');
        focusHead = false;
        body.replaceChildren(...shown);
        // A button that is gone (Save to repertoire, once saved): the note's.
        if (focused) (body.querySelector(`[data-focus="${CSS.escape(focused)}"]`) || body.querySelector('[data-focus=head]'))?.focus({ preventScroll: true });
      }

      async function refresh() {
        const mine = ++token;
        try {
          const [loadedNotes, loadedRep] = await Promise.all([OX.loadNotes(), OX.loadRepertoire()]);
          if (mine !== token || !alive) return;
          notes = loadedNotes;
          rep = loadedRep;
          loadStudies().then(found => { if (alive && found !== studies) { studies = found; render(); } }).catch(() => {});
          render();
        } catch (error) {
          if (mine !== token || !alive) return;
          // Inside the repertoire box, which already says the app is not
          // running, the section is hidden (styles.js): no second copy of
          // that sentence under it. In a card of its own it says so.
          root.hidden = false;
          root.classList.toggle('offline-only', !!error.offline);
          body.replaceChildren(OX.el('div', { class: 'offline', text: error.offline ? OX.offlineText() : "Couldn't load your notes." }));
        }
      }

      const stop = OX.on('repertoireChanged', () => { if (!editing) refresh(); });

      return {
        // The editor stays open when the board moves (a click on another
        // move, the arrow keys after leaving the box, a flip): closing it
        // there lost what you had typed. It says which move it is for and
        // saves on that move, whatever the board shows by then.
        async update(next) {
          position = next;
          await refresh();
        },
        // Writing in the study (a comment, a symbol, an arrow) changes no
        // position: look for it here, about once a second.
        tick() {
          const now = boardSide();
          if (now !== side) { side = now; render(); return; }
          if (editing || busy || !notes || Date.now() - lastLook < 900) return;
          lastLook = Date.now();
          const signature = writtenHere();
          if (signature !== lastSignature) {
            // What Save said is about what was written before: once the
            // study's note changes, "1 note saved" beside "Changed, Save?"
            // contradicted the tag.
            if (lastSignature && message?.cls === 'ok') message = null;
            lastSignature = signature;
            render();
          }
        },
        destroy() { alive = false; token++; stop(); },
      };
    },
  });
})();
