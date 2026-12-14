// Styles for the added boxes. They live inside each box's shadow root, so they
// cannot leak into Lichess and Lichess's CSS cannot break them. Colours come
// from Lichess's own theme variables, and the shapes (15px corners, the box
// shadow, uppercase buttons) are copied from Lichess's own side boxes and
// buttons, so light, dark and transparent themes match.
(() => {
  const OX = (globalThis.OX = globalThis.OX || {});
  OX.css = `
:host { display: block; flex: 0 0 auto; }
/* The side panel fills its column. Its contents must not size Lichess's grid:
   a long line or the saved-lines search can otherwise widen the board. */
:host([data-ox-host=repertoire]) { contain: inline-size; }
.ox {
  font: inherit; font-size: 14px; line-height: 1.4;
  color: var(--c-font, #4d4d4d);
  background: var(--c-bg-box, #fff);
  border-top: 1px solid var(--c-border, #d9d9d9);
  padding: 6px 10px 7px;
}
.ox [hidden] { display: none !important; }
.head { display: flex; align-items: center; gap: 8px; min-height: 22px; }
.title { font-weight: 600; color: var(--c-font-clear, inherit); }
.grow { flex: 1 1 auto; min-width: 0; }
.dim { color: var(--c-font-dim, #787878); }
.small { font-size: 12.5px; }
.ok { color: var(--c-good, #629924); }
.bad { color: var(--c-bad, #c33); }
.offline { color: var(--c-font-dim, #787878); font-style: italic; }
.row { margin-top: 6px; }
.ellipsis { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
a { color: var(--c-primary, #1b78d0); text-decoration: none; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
.ox button:focus-visible, .ox input:focus-visible, .ox select:focus-visible, .ox textarea:focus-visible, .ox a:focus-visible {
  outline: 2px solid var(--c-primary, #1b78d0); outline-offset: 1px;
}

/* ---- A box in Lichess's left column ---- */
.ox.card {
  box-sizing: border-box; border: 0; border-radius: 15px; margin-top: 12px; padding: 12px 16px 14px;
  box-shadow: 0 2px 2px 0 rgba(0,0,0,.08), 0 3px 1px -2px rgba(0,0,0,.18), 0 1px 5px 0 rgba(0,0,0,.1);
  max-height: var(--ox-max, none); min-height: var(--ox-fill, 0); overflow-y: auto; scrollbar-width: thin;
}

/* Annotate chapter sits in Lichess's right column between the moves and the
   explorer, which are flush there: a slim band, not a floating card. */
.ox.card.annotate { margin: 0; border-radius: 0; box-shadow: none; border-top: 1px solid var(--c-border, #d9d9d9); padding: 7px 12px 8px; }
.ox.card.annotate .row { margin-top: 3px; }
.ox.card.annotate .btn { padding-top: 5px; padding-bottom: 5px; }

/* ---- Buttons, as Lichess's .button / .button-empty ---- */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 12px; border-radius: 15px;
  font-size: 12px; font-weight: 500; text-transform: uppercase; white-space: nowrap;
  color: var(--c-primary, #1b78d0); transition: background .15s, color .15s; }
.btn:not(.primary):not(.danger) { padding-left: 2px; padding-right: 2px; }
.btn:not(.primary):not(.danger):hover { filter: brightness(1.25); }
.btn.primary { background: var(--c-primary, #1b78d0); color: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); }
.btn.primary:hover { filter: brightness(1.1); }
.btn.danger { background: var(--c-bad, #c33); color: #fff; }
.btn:disabled { opacity: .55; cursor: default; }
.btns { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-top: 10px; }
.btns.sticky { position: sticky; bottom: -14px; margin: 0 -16px -14px; padding: 10px 16px 12px; background: var(--c-bg-box, #fff); }
.link { color: var(--c-primary, #1b78d0); }
.link:hover { text-decoration: underline; }
.ox-svg-icon { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; }
.ox-svg-icon svg { display: block; }

/* ---- Rows that run edge to edge with Lichess's zebra stripes ---- */
.list { margin: 8px -16px 0; }
.list > * { display: flex; align-items: center; gap: 10px; box-sizing: border-box; width: 100%; padding: 6px 16px; text-align: left; }
.list > :nth-child(odd) { background: var(--c-bg-zebra, rgba(127,127,127,.08)); }
.subhead { display: flex; align-items: baseline; gap: 6px; margin-top: 12px; font-weight: 600; color: var(--c-font-clear, inherit); }
.subhead .dim { font-weight: 400; }

/* ---- Repertoire ---- */
.rep .section + .section, .rep .section + .footer, .rep .banner + .section { margin-top: 12px; }
.rep .section-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; }
.rep .section-title { font-weight: 600; color: var(--c-font-clear, inherit); }
.rep .manage-lines + :is(.section, .banner) { margin-top: 8px; }
/* Beside the board, Manage saved lines sits at the right of the first side's
   heading instead of taking a row of its own: the column is short when
   Lichess's opening explorer or a study's chapters share it. */
.rep .manage-lines:has(+ .section > .section-head) { float: right; margin: 1px 0 0 8px; font-size: 12.5px; line-height: 22px; }
.rep .manage-lines:has(+ .section > .section-head) + .section { margin-top: 0; }
.dot { width: 11px; height: 11px; border-radius: 50%; flex: 0 0 auto; box-sizing: border-box; border: 1px solid var(--c-font-dim, #787878); }
.dot.white { background: #f2f2f2; }
.dot.black { background: #222; }
.rep .tiles { display: flex; flex-wrap: wrap; gap: 5px; }
.rep .tile { padding: 3px 10px; border-radius: 6px; background: var(--c-bg-zebra, rgba(127,127,127,.1)); transition: background .12s, color .12s; }
.rep .tile:hover { background: var(--c-bg-zebra2, rgba(127,127,127,.2)); color: var(--c-font-clear, inherit); }
.rep .tile.main { font-weight: 700; color: var(--c-font-clear, inherit); }
.rep .mainline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; margin-top: 6px;
  font-size: 12.5px; font-variant-numeric: tabular-nums; }
.rep .mainline .link { flex: 0 0 auto; }
.rep .banner { display: flex; gap: 8px; align-items: flex-start; padding: 7px 10px; border-radius: 8px;
  background: color-mix(in srgb, var(--c-bad, #c33) 16%, transparent); }
.rep .banner-icon { color: var(--c-bad, #c33); display: inline-flex; align-items: center; margin-top: 2px; }
.rep .lines { max-height: 220px; overflow-y: auto; scrollbar-width: thin; }
/* Managing lines: one scroll (the box's), with Back to board position and
   the search staying at its top. */
.rep.managing .lines { max-height: none; overflow: visible; }
.rep.managing .manage-lines { position: sticky; top: -12px; z-index: 2; margin: -12px -16px 0; padding: 12px 16px 0; background: var(--c-bg-box, #fff); }
.rep.managing .manage-lines + .section { margin-top: 0; }
.rep.managing .line-search-row { position: sticky; top: 19px; z-index: 1; margin: 0 -16px; padding: 8px 16px 6px; background: var(--c-bg-box, #fff); }
.rep.focus-view [data-ox-host=notebook] { display: none; }
.rep .line-search-row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.rep .line-search, .saveform input, .saveform select {
  box-sizing: border-box; min-width: 0; flex: 1; padding: 5px 8px; font: inherit; color: var(--c-font-clear, inherit);
  background: var(--c-bg-input, var(--c-bg-zebra, transparent)); border: 1px solid var(--c-border, #d9d9d9); border-radius: 6px; }
.rep .line-matches { white-space: nowrap; font-size: 12.5px; }
.rep .linerow { gap: 7px; min-height: 30px; }
.rep .linerow.saved-line { flex-direction: column; align-items: stretch; gap: 1px; }
.rep .line-identity, .rep .line-meta { display: flex; align-items: center; gap: 7px; }
.rep .line-moves { flex: 1; min-width: 0; font-weight: 600; line-height: 1.3; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.rep .line-meta { padding-left: 18px; }
.rep .pill { flex: 0 0 auto; font-size: 11px; color: var(--c-font-dim, #787878); }
.rep .pill.main { font-weight: 700; color: var(--c-font, inherit); }
.rep .actions { display: flex; flex: 0 0 auto; opacity: .5; transition: opacity .12s; }
.rep .linerow:hover .actions, .rep .linerow:focus-within .actions { opacity: 1; }
.rep .icon { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 50%; color: var(--c-font-dim, #787878); }
.rep .icon svg { display: block; }
.rep .icon:hover { background: var(--c-bg-zebra2, rgba(127,127,127,.2)); color: var(--c-font-clear, inherit); }
.rep .icon.on { color: var(--c-primary, #1b78d0); }
.rep .icon.danger:hover { color: var(--c-bad, #c33); }
.rep .icon.line-button { flex: 0 0 auto; width: auto; gap: 3px; padding: 0 5px; border-radius: 5px; font-size: 12px; color: var(--c-font, inherit); }
.rep .linerow.confirm { flex-direction: column; align-items: stretch; overflow-wrap: anywhere; }
.rep .linerow.confirm .btns { margin-top: 0; }
.rep .linerow.confirm .btn { padding: 4px 10px; }
.rep .section + .ok { margin-top: 8px; }
.rep .footer .btns { margin-top: 12px; }
.rep .footer .btns + .btns { margin-top: 6px; }
.rep .btns.one-row { flex-wrap: nowrap; }
.rep .btns.one-row > .btn { flex: 0 0 auto; }
.rep .btns.one-row > .btn:not(.primary) { flex: 0 1 auto; min-width: 0; }
.rep .btns.one-row > .btn:not(.primary) { white-space: normal; text-align: left; line-height: 1.25; padding-top: 4px; padding-bottom: 4px; }
.rep .btn-text { min-width: 0; overflow-wrap: anywhere; }
.rep .saveform { display: flex; flex-direction: column; gap: 8px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--c-border, #d9d9d9); }
.rep .saveform .moves { font-size: 12.5px; font-variant-numeric: tabular-nums; }
.rep .saveform .btns { margin-top: 2px; }
.rep .line-editor { margin-top: 0; padding-top: 0; border: 0; }
.rep .line-editor label { display: flex; flex-direction: column; gap: 3px; }
.rep .edit-preview { padding: 6px 8px; border-radius: 6px; background: var(--c-bg-zebra, rgba(127,127,127,.08)); }
.rep .edit-preview .moves { max-height: 88px; overflow-y: auto; }
.rep .seg { display: flex; border: 1px solid var(--c-border, #d9d9d9); border-radius: 6px; overflow: hidden; }
.rep .seg button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 5px; }
.rep .seg button.active { background: var(--c-bg-zebra2, rgba(127,127,127,.2)); color: var(--c-font-clear, inherit); font-weight: 600; }

/* ---- Your notes ---- */
.notebook { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--c-border, #d9d9d9); }
/* Inside the repertoire box: level with the box's own rows, not indented by a
   second box's padding. */
:host(:not(.ox-own-card)) .notebook { padding: 10px 0 2px; background: transparent; }
:host(.ox-own-card) .notebook { margin-top: 12px; padding: 12px 16px 14px; border: 0; border-radius: 15px;
  box-shadow: 0 2px 2px 0 rgba(0,0,0,.08), 0 3px 1px -2px rgba(0,0,0,.18), 0 1px 5px 0 rgba(0,0,0,.1); }
.notebook[hidden], :host(:not(.ox-own-card)) .notebook.offline-only { display: none; }
.notebook .section-head { display: flex; align-items: center; gap: 7px; margin-bottom: 6px; }
.notebook .head-action { margin-left: auto; }
.notebook .note-move-label { color: var(--c-font-clear, inherit); }
.notebook .section-title { font-weight: 600; color: var(--c-font-clear, inherit); }
.notebook .game-left { padding: 7px 10px; border-radius: 8px; margin-bottom: 8px;
  background: color-mix(in srgb, var(--c-primary, #1b78d0) 14%, transparent); }
.notebook .note-row { display: flex; flex-direction: column; gap: 3px; }
.notebook .note-text { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--c-font-clear, inherit); }
.notebook .row-links { display: flex; gap: 12px; }
.notebook .tag { font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 9px; color: #fff;
  background: var(--c-brag, #d85000); }
.notebook .note-move { align-items: flex-start; }
.notebook .note-move .note-text { flex: 1; min-width: 0; }
.notebook .tile { flex: 0 0 auto; padding: 2px 9px; border-radius: 6px; font-weight: 700;
  background: var(--c-bg-zebra2, rgba(127,127,127,.2)); }
.notebook .note-editor { display: flex; flex-direction: column; gap: 6px; }
.notebook .note-input { box-sizing: border-box; width: 100%; resize: vertical; padding: 6px 8px; font: inherit;
  color: var(--c-font-clear, inherit); background: var(--c-bg-input, var(--c-bg-zebra, transparent));
  border: 1px solid var(--c-border, #d9d9d9); border-radius: 6px; }
.notebook .editor-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; }
.notebook .colors { display: flex; border: 1px solid var(--c-border, #d9d9d9); border-radius: 6px; overflow: hidden; }
.notebook .colors button { display: flex; align-items: center; gap: 5px; padding: 2px 9px; }
.notebook .colors button.active { background: var(--c-bg-zebra2, rgba(127,127,127,.2)); color: var(--c-font-clear, inherit); font-weight: 600; }
.notebook .colors button:focus-visible { outline-offset: -2px; }
.notebook .symbols { display: flex; gap: 4px; }
.notebook .symbol { min-width: 30px; padding: 3px 6px; border-radius: 6px; font-weight: 700;
  background: var(--c-bg-zebra, rgba(127,127,127,.1)); }
.notebook .symbol.on { background: var(--c-primary, #1b78d0); color: #fff; }
.notebook .footer { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--c-border, #d9d9d9); }
.notebook .btns + .small { margin-top: 6px; }
`;
})();
