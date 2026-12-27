/* Sync between tabs. This is the only file that knows where the fight is kept,
   so swapping in a real backend means rewriting this file and nothing else.

     Sync.send(action)       -> Promise of { ok, errors?, note?, id? }
     Sync.undo()             -> Promise of { ok, note? }
     Sync.watchFight(fn)     DM only: fn({ state, undoLabel }) now and on change
     Sync.watchView(fn)      players: fn(view) now and on change
     Sync.isSaved()          false when the browser refuses to store data

   In this preview the "server" is localStorage in the same browser. Player
   pages are only ever handed the filtered view, but the full fight sits in the
   same storage, so real secrecy needs a real backend. */
(function () {
  'use strict';

  const FIGHT = 'dnd-preview:fight';
  const HISTORY = 'dnd-preview:history';
  const VIEW = 'dnd-preview:view';
  const MAX_UNDO = 50;

  const memory = {};
  let saved = true;

  function read(key) {
    let text = null;
    try { text = saved ? localStorage.getItem(key) : memory[key]; } catch (e) { saved = false; text = memory[key]; }
    try { return text ? JSON.parse(text) : null; } catch (e) { return null; }
  }

  function write(key, value) {
    const text = JSON.stringify(value);
    memory[key] = text;
    if (!saved) return;
    try { localStorage.setItem(key, text); } catch (e) { saved = false; }
  }

  function fight() {
    const s = read(FIGHT);
    return s && s.v === 1 && Array.isArray(s.combatants) && Array.isArray(s.checks) ? s : Rules.empty();
  }

  function history() {
    const h = read(HISTORY);
    return Array.isArray(h) ? h : [];
  }

  const fightWatchers = [];
  const viewWatchers = [];
  const open = (name) => ('BroadcastChannel' in window ? new BroadcastChannel(name) : null);
  // Two channels, so player pages never even receive word of a hidden change.
  const dmChannel = open('dnd-preview:dm');
  const playerChannel = open('dnd-preview:players');

  const labelOf = (past) => (past.length ? past[past.length - 1].label : null);
  const storedFight = () => ({ state: fight(), undoLabel: labelOf(history()) });
  const storedView = () => read(VIEW) || Rules.publicView(Rules.empty());

  const tellFight = (update) => fightWatchers.forEach((fn) => fn(update));
  const tellView = (view) => viewWatchers.forEach((fn) => fn(view));

  function commit(state, past) {
    const oldView = JSON.stringify(read(VIEW));
    const view = Rules.publicView(state);
    write(FIGHT, state);
    write(HISTORY, past.slice(-MAX_UNDO));
    const update = { state, undoLabel: labelOf(past) };
    tellFight(update);
    // Messages carry the data: a message can reach another tab before that
    // tab's copy of localStorage has caught up, so re-reading would be stale.
    if (dmChannel) dmChannel.postMessage(update);
    if (JSON.stringify(view) === oldView) return;
    write(VIEW, view);
    tellView(view);
    if (playerChannel) playerChannel.postMessage(view);
  }

  // Always start from what is stored, not from what this tab last drew, so two
  // tabs acting in turn cannot overwrite each other.
  async function send(action) {
    const before = fight();
    const result = Rules.apply(before, action);
    if (result.errors) return { ok: false, errors: result.errors };
    commit(result.state, history().concat({ label: result.label, state: before }));
    return { ok: true, note: result.note, id: result.id };
  }

  async function undo() {
    const past = history();
    const last = past.pop();
    if (!last) return { ok: false, errors: { form: 'Nothing to undo.' } };
    commit(last.state, past);
    return { ok: true, note: 'Undone: ' + last.label + '.' };
  }

  if (dmChannel) dmChannel.onmessage = (e) => tellFight(e.data);
  if (playerChannel) playerChannel.onmessage = (e) => tellView(e.data);
  if (!dmChannel) {
    window.addEventListener('storage', (e) => {
      if (e.key === HISTORY) tellFight(storedFight());
      if (e.key === VIEW) tellView(storedView());
    });
  }
  // Phones pause background tabs, which can miss messages. Catch up on return.
  const catchUp = () => { tellFight(storedFight()); tellView(storedView()); };
  window.addEventListener('pageshow', (e) => { if (e.persisted) catchUp(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) catchUp(); });

  window.Sync = {
    send,
    undo,
    watchFight(fn) { fightWatchers.push(fn); fn(storedFight()); },
    watchView(fn) { viewWatchers.push(fn); fn(storedView()); },
    isSaved() {
      try { localStorage.setItem('dnd-preview:test', '1'); localStorage.removeItem('dnd-preview:test'); } catch (e) { saved = false; }
      return saved;
    },
  };
})();
