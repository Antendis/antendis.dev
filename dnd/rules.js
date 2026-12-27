/* Fight rules and turn order. No DOM and no storage in here: every change is a
   plain action object passed to Rules.apply(), so the same file can run on a
   server later. */
(function () {
  'use strict';

  // 2024 rules. Exhaustion is separate because it has levels.
  const CONDITIONS = ['Blinded', 'Charmed', 'Deafened', 'Frightened', 'Grappled',
    'Incapacitated', 'Invisible', 'Paralyzed', 'Petrified', 'Poisoned', 'Prone',
    'Restrained', 'Stunned', 'Unconscious'];
  // These include the Incapacitated condition, which ends concentration.
  const INCAPACITATING = ['Incapacitated', 'Paralyzed', 'Petrified', 'Stunned', 'Unconscious'];

  const empty = () => ({ v: 1, round: 1, turn: null, shown: null, combatants: [], checks: [] });
  const newId = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36);
  const clone = (x) => JSON.parse(JSON.stringify(x));

  const concentrationDC = (damage) => Math.min(30, Math.max(10, Math.floor(damage / 2)));

  function status(c) {
    if (c.hp <= 0) return 'Down';
    return c.hp * 2 <= c.maxHp ? 'Bloodied' : 'Healthy';
  }

  /* ---- Turn order ---- */

  // A unit is whoever shares one turn: a single combatant or a whole group.
  function units(state) {
    const out = [];
    const byId = new Map();
    for (const c of state.combatants) {
      const id = c.group || c.id;
      if (!byId.has(id)) {
        const unit = { id, init: c.init, members: [] };
        byId.set(id, unit);
        out.push(unit);
      }
      byId.get(id).members.push(c);
    }
    return out;
  }

  // Downed characters still get turns (death saves); downed monsters do not.
  const canAct = (c) => c.kind === 'pc' || c.hp > 0;
  const hasTurn = (u) => u.members.some(canAct);
  const isVisible = (u) => u.members.some((c) => !c.hidden);
  const hasVisibleTurn = (u) => u.members.some((c) => !c.hidden && canAct(c));

  function step(list, fromId, ok, dir) {
    const from = list.findIndex((u) => u.id === fromId);
    const n = list.length;
    for (let i = 1; i <= n; i++) {
      const raw = from + i * dir;
      const at = ((raw % n) + n) % n;
      if (ok(list[at])) return { id: list[at].id, wrapped: raw < 0 || raw >= n };
    }
    return null;
  }

  function sortByInit(state) {
    // Array.sort is stable, so manual order between ties survives.
    const sorted = units(state).sort((a, b) => b.init - a.init);
    state.combatants = sorted.flatMap((u) => u.members);
  }

  // `shown` is the turn players are told about. It only follows the real turn
  // onto visible units, so a hidden turn (or a round change caused by one)
  // looks exactly like the previous turn taking longer.
  function settle(state) {
    for (const c of state.combatants) if (c.hp <= 0) c.concentrating = false;
    state.checks = state.checks.filter((k) =>
      state.combatants.some((c) => c.id === k.who && c.concentrating));

    const list = units(state);
    if (!list.some((u) => u.id === state.turn)) state.turn = null;
    if (state.turn === null) {
      state.shown = null;
      state.round = 1;
      return state;
    }
    const current = list.find((u) => u.id === state.turn);
    if (hasVisibleTurn(current)) {
      state.shown = { id: current.id, round: state.round };
    } else if (!state.shown || !list.some((u) => u.id === state.shown.id && isVisible(u))) {
      const back = step(list, state.turn, hasVisibleTurn, -1);
      const round = back ? state.round - (back.wrapped ? 1 : 0) : 0;
      state.shown = round >= 1 ? { id: back.id, round } : null;
    }
    return state;
  }

  /* ---- What players are allowed to see ---- */

  function publicView(state) {
    const visible = units(state).filter(isVisible);
    const now = state.shown ? state.shown.id : null;
    let next = null;
    if (visible.length) {
      const found = step(visible, now, hasVisibleTurn, 1);
      if (found && found.id !== now) next = found.id;
    }
    return {
      v: 1,
      started: now !== null,
      round: state.shown ? state.shown.round : null,
      now,
      next,
      units: visible.map((u) => ({
        id: u.id,
        members: u.members.filter((c) => !c.hidden)
          .map((c) => ({ id: c.id, name: c.name, pc: c.kind === 'pc', status: status(c) })),
      })),
      pcs: state.combatants.filter((c) => c.kind === 'pc' && !c.hidden).map((c) => ({
        id: c.id, name: c.name, ac: c.ac, hp: c.hp, maxHp: c.maxHp, init: c.init,
        conditions: conditionLabels(c), concentrating: c.concentrating, sheet: cleanSheet(c.sheet),
      })),
    };
  }

  function conditionLabels(c) {
    const list = c.conditions.slice();
    if (c.exhaustion) list.push('Exhaustion ' + c.exhaustion);
    return list;
  }

  /* ---- Checking typed values ---- */

  // Returns a safe URL, '' for blank, or null when it is not acceptable.
  function cleanSheet(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return '';
    let url;
    try { url = new URL(raw); } catch (e) { return null; }
    const hostOk = url.hostname === 'dndbeyond.com' || url.hostname === 'www.dndbeyond.com';
    if (url.protocol !== 'https:' || !hostOk || url.port || url.username || url.password) return null;
    return url.href;
  }

  function wholeNumber(value, min, max) {
    const raw = String(value == null ? '' : value).trim();
    if (!/^[+-]?\d+$/.test(raw)) return null;
    const n = Number(raw);
    return n >= min && n <= max ? n : null;
  }

  function validate(input) {
    const errors = {};
    const data = {};
    data.name = String(input.name || '').replace(/\s+/g, ' ').trim();
    if (!data.name) errors.name = 'Enter a name.';
    else if (data.name.length > 40) errors.name = 'Use 40 characters or fewer.';

    data.init = wholeNumber(input.init, -20, 99);
    if (data.init === null) errors.init = 'Enter a whole number from -20 to 99.';
    data.ac = wholeNumber(input.ac, 0, 99);
    if (data.ac === null) errors.ac = 'Enter a whole number from 0 to 99.';
    data.maxHp = wholeNumber(input.maxHp, 1, 9999);
    if (data.maxHp === null) errors.maxHp = 'Enter a whole number from 1 to 9999.';

    if (String(input.hp == null ? '' : input.hp).trim() === '') {
      data.hp = data.maxHp;
    } else {
      data.hp = wholeNumber(input.hp, 0, data.maxHp === null ? 9999 : data.maxHp);
      if (data.hp === null) errors.hp = 'Enter a whole number from 0 to max HP.';
    }

    data.sheet = cleanSheet(input.sheet);
    if (data.sheet === null) {
      errors.sheet = 'Use a full link that starts with https://www.dndbeyond.com/';
    }
    return { data, errors, ok: Object.keys(errors).length === 0 };
  }

  function make(kind, data, extra) {
    return Object.assign({
      id: newId(), group: null, kind, name: data.name, init: data.init, ac: data.ac,
      maxHp: data.maxHp, hp: data.hp, conditions: [], exhaustion: 0,
      concentrating: false, hidden: false, sheet: kind === 'pc' ? data.sheet || '' : '',
    }, extra);
  }

  function sampleFight() {
    const s = empty();
    const add = (kind, name, init, ac, maxHp, extra) =>
      s.combatants.push(make(kind, { name, init, ac, maxHp, hp: maxHp }, extra));
    const goblins = newId();
    add('pc', 'Sable Quickstep', 21, 15, 27);
    add('monster', 'Giant Spider', 18, 14, 26, { hidden: true });
    add('pc', 'Mira Thistledown', 17, 13, 22, { concentrating: true });
    add('pc', 'Bram Ironmantle', 14, 18, 38);
    for (let i = 1; i <= 3; i++) add('monster', 'Goblin ' + i, 14, 15, 10, { group: goblins });
    add('monster', 'Ogre', 9, 11, 68);
    add('pc', 'Orrin Vale', 6, 16, 31);
    return s;
  }

  /* ---- Actions ----
     Each handler edits the copy it is given and returns { label, note? }, where
     label names the action for Undo, or { errors } to refuse it. */

  const ACTIONS = {
    next(s) {
      const list = units(s);
      if (!list.length) return refuse('Add a combatant first.');
      const starting = s.turn === null;
      const to = step(list, s.turn, hasTurn, 1);
      if (!to) return refuse('Everyone is down.');
      if (starting) s.round = 1;
      else if (to.wrapped) s.round += 1;
      s.turn = to.id;
      return { label: starting ? 'start fight' : 'next turn' };
    },

    damage(s, a) {
      const c = find(s, a.id);
      const n = wholeNumber(a.amount, 1, 9999);
      if (!c || n === null) return refuse('Enter an amount from 1 to 9999.');
      if (c.hp === 0) return refuse(c.name + ' is already at 0 HP.');
      c.hp = Math.max(0, c.hp - n);
      let note = c.name + ' takes ' + n + ' damage.';
      if (c.hp === 0) note += ' ' + c.name + ' is down.';
      if (c.concentrating) {
        if (c.hp === 0) {
          note += ' Concentration ends.';
        } else {
          const dc = concentrationDC(n);
          s.checks.push({ id: newId(), who: c.id, dc, damage: n });
          note += ' Concentration save, DC ' + dc + '.';
        }
      }
      return { label: n + ' damage to ' + c.name, note };
    },

    heal(s, a) {
      const c = find(s, a.id);
      const n = wholeNumber(a.amount, 1, 9999);
      if (!c || n === null) return refuse('Enter an amount from 1 to 9999.');
      if (c.hp === c.maxHp) return refuse(c.name + ' is already at full HP.');
      const before = c.hp;
      c.hp = Math.min(c.maxHp, c.hp + n);
      const healed = c.hp - before;
      return { label: healed + ' healing on ' + c.name, note: c.name + ' regains ' + healed + ' HP.' };
    },

    condition(s, a) {
      const c = find(s, a.id);
      if (!c || !CONDITIONS.includes(a.name)) return refuse('That did not work.');
      const has = c.conditions.includes(a.name);
      c.conditions = CONDITIONS.filter((x) => (x === a.name ? !has : c.conditions.includes(x)));
      let note = c.name + (has ? ' is no longer ' : ' is ') + a.name + '.';
      if (!has && c.concentrating && INCAPACITATING.includes(a.name)) {
        c.concentrating = false;
        note += ' Concentration ends.';
      }
      return { label: (has ? 'remove ' : 'add ') + a.name + ', ' + c.name, note };
    },

    exhaustion(s, a) {
      const c = find(s, a.id);
      const n = wholeNumber(a.level, 0, 6);
      if (!c || n === null || n === c.exhaustion) return refuse('Exhaustion goes from 0 to 6.');
      c.exhaustion = n;
      return {
        label: 'exhaustion ' + n + ', ' + c.name,
        note: c.name + ': exhaustion ' + n + '.' + (n === 6 ? ' Level 6 is death.' : ''),
      };
    },

    concentrate(s, a) {
      const c = find(s, a.id);
      if (!c) return refuse('That did not work.');
      if (a.on && c.hp === 0) return refuse(c.name + ' is at 0 HP and cannot concentrate.');
      if (a.on && c.conditions.some((x) => INCAPACITATING.includes(x))) {
        return refuse(c.name + ' is incapacitated and cannot concentrate.');
      }
      c.concentrating = !!a.on;
      return {
        label: (a.on ? 'start' : 'end') + ' concentration, ' + c.name,
        note: c.name + (a.on ? ' is concentrating.' : ' stops concentrating.'),
      };
    },

    resolveCheck(s, a) {
      const k = s.checks.find((x) => x.id === a.check);
      if (!k) return refuse('That save was already resolved.');
      const c = find(s, k.who);
      s.checks = s.checks.filter((x) => x !== k);
      if (!a.kept) c.concentrating = false;
      return {
        label: 'concentration ' + (a.kept ? 'kept' : 'lost') + ', ' + c.name,
        note: c.name + (a.kept ? ' keeps concentration.' : ' loses concentration.'),
      };
    },

    hide(s, a) {
      const c = find(s, a.id);
      if (!c || c.kind !== 'monster') return refuse('Only monsters can be hidden.');
      c.hidden = !!a.hidden;
      return {
        label: (a.hidden ? 'hide ' : 'reveal ') + c.name,
        note: c.name + (a.hidden ? ' is hidden from players.' : ' is now visible to players.'),
      };
    },

    add(s, a) {
      const kind = a.kind === 'monster' ? 'monster' : 'pc';
      const checked = validate(kind === 'pc' ? a.data : Object.assign({}, a.data, { sheet: '' }));
      const count = kind === 'monster' ? wholeNumber(a.count == null ? 1 : a.count, 1, 12) : 1;
      if (count === null) checked.errors.count = 'Enter a whole number from 1 to 12.';
      if (Object.keys(checked.errors).length) return { errors: checked.errors };
      const group = count > 1 ? newId() : null;
      for (let i = 1; i <= count; i++) {
        const c = make(kind, checked.data, { group, hidden: kind === 'monster' && !!a.hidden });
        if (group) c.name += ' ' + i;
        s.combatants.push(c);
      }
      sortByInit(s);
      const what = checked.data.name + (group ? ' (' + count + ')' : '');
      return { label: 'add ' + what, note: what + ' added.' };
    },

    join(s, a) {
      const checked = validate(Object.assign({}, a.data, { hp: '' }));
      const name = checked.data.name.toLowerCase();
      if (name && s.combatants.some((c) => c.kind === 'pc' && c.name.toLowerCase() === name)) {
        checked.errors.name = 'That character is already in the fight. Choose it from the list.';
      }
      if (Object.keys(checked.errors).length) return { errors: checked.errors };
      const c = make('pc', checked.data);
      s.combatants.push(c);
      sortByInit(s);
      return { label: c.name + ' joining', note: c.name + ' joined.', id: c.id };
    },

    edit(s, a) {
      const c = find(s, a.id);
      if (!c) return refuse('That combatant is no longer in the fight.');
      const checked = validate(c.kind === 'pc' ? a.data : Object.assign({}, a.data, { sheet: '' }));
      if (!checked.ok) return { errors: checked.errors };
      Object.assign(c, checked.data);
      if (c.group) for (const m of s.combatants) if (m.group === c.group) m.init = c.init;
      sortByInit(s);
      return { label: 'edit ' + c.name, note: c.name + ' updated.' };
    },

    remove(s, a) {
      const c = find(s, a.id);
      if (!c) return refuse('That combatant is no longer in the fight.');
      const list = units(s);
      const mine = c.group || c.id;
      // Removing whoever is up hands the turn to the next in line.
      if (s.turn === mine && list.find((u) => u.id === mine).members.length === 1) {
        const to = step(list, mine, (u) => u.id !== mine && hasTurn(u), 1);
        s.turn = to ? to.id : null;
        if (to && to.wrapped) s.round += 1;
      }
      s.combatants = s.combatants.filter((x) => x !== c);
      return { label: 'remove ' + c.name, note: c.name + ' removed.' };
    },

    move(s, a) {
      const list = units(s);
      const at = list.findIndex((u) => u.id === a.unit);
      const to = at + (a.dir < 0 ? -1 : 1);
      if (at < 0 || !list[to] || list[to].init !== list[at].init) {
        return refuse('You can only reorder tied initiatives.');
      }
      const moved = list[at];
      list[at] = list[to];
      list[to] = moved;
      s.combatants = list.flatMap((u) => u.members);
      return { label: 'reorder ' + unitName(moved), note: unitName(moved) + ' moved.' };
    },

    sheet(s, a) {
      const c = find(s, a.id);
      const link = cleanSheet(a.sheet);
      if (!c || c.kind !== 'pc') return refuse('Choose a character first.');
      if (link === null) return { errors: validate({ sheet: a.sheet }).errors };
      c.sheet = link;
      return { label: 'sheet link, ' + c.name, note: 'Sheet link saved.' };
    },

    sample(s) {
      Object.assign(s, sampleFight());
      return { label: 'load sample fight', note: 'Sample fight loaded.' };
    },

    clear(s) {
      Object.assign(s, empty());
      return { label: 'clear fight', note: 'Fight cleared.' };
    },
  };

  const find = (s, id) => s.combatants.find((c) => c.id === id);
  const refuse = (message) => ({ errors: { form: message } });

  function unitName(u) {
    if (u.members.length === 1) return u.members[0].name;
    return u.members.map((c) => c.name).join(', ');
  }

  function apply(state, action) {
    const next = clone(state);
    const handler = Object.prototype.hasOwnProperty.call(ACTIONS, action.type) && ACTIONS[action.type];
    if (!handler) return refuse('Unknown action.');
    const result = handler(next, action);
    if (result.errors) return result;
    return Object.assign(result, { state: settle(next) });
  }

  window.Rules = { CONDITIONS, empty, apply, units, unitName, isVisible, publicView, status,
    conditionLabels, cleanSheet, concentrationDC };
})();
