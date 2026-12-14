// Keeps the left column no taller than the board, and shows Lichess's opening
// explorer (with My games) there instead of squeezing the move list.
//
// A left column taller than the board stretches Lichess's whole page: a gap
// opens under the board and, on game pages, the chat (with Lichess's Notes
// tab) is squeezed to a sliver. So the repertoire box gets a height limit and
// scrolls inside itself.
//
// The explorer: Lichess's own element is not moved (its code updates it in
// place and would break). A space is reserved at the end of the left column
// and the explorer is drawn over it, positioned inside Lichess's right column
// (made not to clip it) so it scrolls with the page. Only on wide layouts,
// where the left column sits beside the board, and only on pages without a
// chat: on game pages and studies the room under the panel belongs to
// Lichess's chat and notes, so the explorer stays where Lichess puts it.
(() => {
  const OX = globalThis.OX;
  const A = OX.anchors;
  const GAP = 12;
  const PANEL_MIN = 150;    // the panel never gets less than this
  // The explorer comes to the left column only if the box keeps this much
  // beside it. In a study (its chapters above the box) there was room for
  // 270 px of box and 200 of explorer: both scrolled, neither readable.
  // There the explorer stays where Lichess puts it, under the moves.
  const PANEL_BESIDE_MIN = 300;
  const EXPLORER_MIN = 200;
  // Room kept for Lichess's chat / notes under the box on game pages: its
  // tabs (28 px), four lines and its input (27 px). With 190 the box (your
  // notes on a finished game) scrolled 110 px while the spectator room beside
  // it sat empty; the chat takes whatever the box doesn't need.
  const CHAT_MIN = 140;
  // The box gives back room it holds (see place) only when it is this much
  // more than its content needs.
  const SHRINK_AT = 100;

  OX.defineFeature({
    id: 'explorerleft',
    name: 'Opening explorer in the left column',
    pages: ['analyse'],
    anchors: ['side'],
    order: 4,
    place: { anchor: 'side', where: 'append', shadow: false, zeroHeightOk: true },

    create(host) {
      host.className = 'ox-explorer-space';
      // place() runs on every tick: write a style only when it changes (an
      // unchanged write still counts as a change to the page).
      const setStyle = (el, prop, value) => {
        if (value == null) { if (el.style.getPropertyValue(prop)) el.style.removeProperty(prop); }
        else if (el.style.getPropertyValue(prop) !== value) el.style.setProperty(prop, value);
      };
      // Rounded as Chrome reads a length back, so an unchanged one compares equal.
      const px = n => `${Math.round(n * 100) / 100}px`;
      let held = 0;       // the box's height beside the explorer (see place)
      let heldView = '';
      // How tall the box's content is, whatever height the box has now.
      const naturalHeight = content => {
        const top = content.getBoundingClientRect().top;
        let end = 0;
        for (const child of content.children) {
          const rect = child.getBoundingClientRect();
          if (rect.height) end = Math.max(end, rect.bottom);
        }
        const style = getComputedStyle(content);
        return end ? end - top + content.scrollTop + parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth) : 0;
      };
      let moved = null;   // the explorer element currently shown on the left
      let limited = null; // the panel host that has a height limit

      // `fill`: the box also takes all that height (the explorer is right
      // under it), so the two cards meet with one gap between them instead
      // of an empty stretch of page that changed with every move.
      function limit(panel, height, fill = false) {
        if (limited && limited !== panel) { setStyle(limited, '--ox-max', null); setStyle(limited, '--ox-fill', null); }
        limited = panel;
        if (!panel) return;
        // Rounded up: the content's height is fractional (456.16 - 115.70 +
        // 14 = 354.45 px), and a box 0.45 px too short showed a scrollbar
        // that took 11 px of its width while there was nothing to scroll.
        const value = height == null ? null : `${Math.ceil(height - 0.01)}px`;
        setStyle(panel, '--ox-max', value);
        setStyle(panel, '--ox-fill', fill ? value : null);
      }

      // Lichess gives its chat a fixed height, sized for its own short left
      // column; under our panel that reaches past the board and stretches the
      // page. Give it exactly the room left beside the board.
      let fitted = null;
      function fitChat(chat, height) {
        if (fitted && fitted !== chat) { fitted.classList.remove('ox-fit'); setStyle(fitted, 'height', null); }
        fitted = chat;
        if (!chat) return;
        if (!chat.classList.contains('ox-fit')) chat.classList.add('ox-fit');
        setStyle(chat, 'height', `${Math.round(height)}px`);
      }

      // The explorer goes back to Lichess's place; the space left is `space` high.
      function release(space = '0px') {
        if (moved) {
          moved.classList.remove('ox-left');
          for (const prop of ['top', 'left', 'width', 'height']) setStyle(moved, prop, null);
          moved = null;
        }
        setStyle(host, 'height', space);
      }

      function place() {
        const main = OX.$(A.analysePage.selector);
        const side = OX.$(A.side.selector);
        const board = OX.$('main.analyse .cg-wrap');
        const panel = OX.$('[data-ox-host="repertoire"]');
        if (!main || !side || !board) { limit(null); fitChat(null); return release(); }
        const sideRect = side.getBoundingClientRect();
        const boardRect = board.getBoundingClientRect();
        // Narrow layouts stack the columns: leave Lichess's layout alone.
        if (sideRect.right > boardRect.left || sideRect.width < 200) { limit(panel, null); fitChat(null); return release(); }

        const chat = OX.$('main.analyse > .mchat');
        const panelTop = panel?.getBoundingClientRect().top;
        const available = boardRect.bottom - (panelTop ?? host.getBoundingClientRect().top);
        const canMoveExplorer = !chat && available >= (panel ? PANEL_BESIDE_MIN : 0) + EXPLORER_MIN + GAP;
        const box = canMoveExplorer ? OX.$(A.explorerBox.selector) : null;
        const tools = box?.parentElement;
        const bottom = boardRect.bottom - (chat ? CHAT_MIN + GAP : 0);
        // With the explorer beside the board, the two share the column: the
        // explorer ends level with the board's bottom and starts under the
        // box (sized below). Sized by the box's content on every move, the
        // explorer moved up and down by up to 200 px each time.
        const room = bottom - (panelTop ?? host.getBoundingClientRect().top);
        if (panel) {
          // What lies between the box's top and the space below it besides
          // the scrolling content (the box's padding and margins).
          const content = panel.shadowRoot?.querySelector('.ox');
          const chrome = content ? Math.max(0, host.getBoundingClientRect().top - panelTop - content.getBoundingClientRect().height) : 0;
          const beside = !!(box && tools);
          const most = Math.max(PANEL_MIN, (beside ? room - EXPLORER_MIN - GAP : room) - chrome);
          if (beside) {
            // The box takes what its content needs and the explorer the rest
            // (both scrolled inside themselves at a fixed 42/58 split, with
            // the box often half empty and the explorer cut short). It only
            // grows while you step through moves, so the explorer moves at
            // most a few times and never back and forth; it starts again
            // when the box changes what it shows (Manage saved lines, a
            // form, a note being written) or the window changes size.
            // A flip too: the box then shows the other side's repertoire, and
            // the height kept from the first left an empty band of 50 px.
            const view = `${content?.className}|${content?.querySelector('[data-ox-host=notebook]')?.hasAttribute('data-ox-editing')}|${board.classList.contains('orientation-black')}`;
            if (view !== heldView) { heldView = view; held = 0; }
            // While the box shows a scrollbar its content is 11 px narrower,
            // so it wraps more and measures taller (a row of move tiles goes
            // onto two lines): kept, that height left an empty band of 30 px
            // at the box's bottom once the scrollbar was gone. Such a height
            // is used for this tick only; it is kept when measured without
            // the scrollbar, or when the box really is at its most.
            const want = Math.max(PANEL_MIN, content ? naturalHeight(content) : 0);
            const scrollbar = !!content && content.offsetWidth - content.clientWidth > 2;
            if (!scrollbar || want >= most) held = Math.min(most, Math.max(held, want));
            // ...but not for ever: once the box needs much less (out of your
            // book after the opening's long lists), it gives the room back.
            // Held, it stayed 158 px empty past move 11 of a Caro-Kann while
            // the explorer under it was cut to its 200 px least. Changes
            // smaller than this still never move the explorer.
            if (!scrollbar && held - want > SHRINK_AT) held = Math.min(most, want);
            limit(panel, scrollbar ? Math.min(most, Math.max(held, want)) : held, true);
          } else { held = 0; limit(panel, most); }
        } else limit(null);

        if (!box || !tools) {
          // A little air between the panel and Lichess's chat.
          release(chat ? `${GAP}px` : '0px');
          return fitChat(chat, chat ? Math.max(140, boardRect.bottom - chat.getBoundingClientRect().top) : 0);
        }
        fitChat(null);
        if (moved && moved !== box) release();
        moved = box;
        if (!box.classList.contains('ox-left')) box.classList.add('ox-left');
        const hostTop = host.getBoundingClientRect().top;
        const spaceTop = hostTop + GAP;
        const height = Math.max(EXPLORER_MIN, bottom - spaceTop);
        setStyle(host, 'height', px(spaceTop + height - hostTop));
        const toolsRect = tools.getBoundingClientRect();
        setStyle(box, 'top', px(spaceTop - toolsRect.top));
        setStyle(box, 'left', px(sideRect.left - toolsRect.left));
        setStyle(box, 'width', px(sideRect.width));
        setStyle(box, 'height', px(height));
      }

      // Follow window resizing at once (scrolling needs
      // nothing: the explorer is part of the page).
      let frame = 0;
      let alive = true;
      const follow = () => { if (!alive) return; held = 0; cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
      addEventListener('resize', follow, { passive: true });

      return {
        update() {},
        tick: place,
        destroy() {
          alive = false;
          cancelAnimationFrame(frame);
          removeEventListener('resize', follow);
          limit(null);
          fitChat(null);
          release();
        },
      };
    },
  });
})();
