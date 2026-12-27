/* DM view. */
(function () {
  'use strict';
  const { h, redraw, statusTag, showErrors } = UI;
  const $ = (id) => document.getElementById(id);

  let state = Rules.empty();
  let undoLabel = null;
  let openId = null;        // combatant whose controls are open
  let conditionsOpen = false;
  let amount = '';
  let lastTurn;             // undefined until the first draw

  function say(text, isError) {
    const box = $('message');
    box.textContent = text || '';
    box.classList.toggle('is-error', !!isError);
  }

  async function act(action) {
    const result = await Sync.send(action);
    say(result.ok ? result.note : Object.values(result.errors)[0], !result.ok);
    return result;
  }

  /* ---- Drawing ---- */

  function draw() {
    const units = Rules.units(state);
    const current = units.find((u) => u.id === state.turn);

    $('round').textContent = current ? 'Round ' + state.round : 'Not started';
    $('now').textContent = current ? Rules.unitName(current) : units.length ? 'Ready to start' : 'No combatants yet';
    const shown = state.shown && units.find((u) => u.id === state.shown.id);
    const secret = current && (!shown || shown.id !== current.id);
    $('secret').hidden = !secret;
    $('secret').textContent = secret
      ? 'Hidden. Players see ' + (shown
        ? Rules.unitName({ members: shown.members.filter((c) => !c.hidden) }) +
          (state.shown.round === state.round ? '.' : ', round ' + state.shown.round + '.')
        : 'no fight yet.')
      : '';

    $('next').textContent = current ? 'Next turn' : 'Start fight';
    $('next').disabled = !units.length;
    $('undo').disabled = !undoLabel;
    $('undo-label').textContent = undoLabel ? ': ' + undoLabel : '';
    $('empty').hidden = units.length > 0;

    // Read it here: the browser's own "toggle" event arrives late enough to miss.
    const details = $('order').querySelector('details');
    if (details) conditionsOpen = details.open;
    redraw($('checks'), state.checks.map(drawCheck));
    redraw($('order'), units.map((u, i) => drawUnit(u, units[i - 1], units[i + 1])));

    if (lastTurn !== undefined && lastTurn !== state.turn && state.turn) {
      const el = $('order').querySelector('.is-now');
      if (el) el.scrollIntoView({ block: 'nearest' });
    }
    lastTurn = state.turn;
  }

  function drawCheck(check) {
    const c = state.combatants.find((x) => x.id === check.who);
    const button = (text, kept) => h('button', {
      type: 'button', class: 'btn', 'data-key': check.id + kept,
      'aria-label': text + ' concentration, ' + c.name,
      onclick: () => act({ type: 'resolveCheck', check: check.id, kept }),
    }, text);
    return h('div', { class: 'check' },
      h('p', {}, h('strong', {}, c.name + ': Constitution save, DC ' + check.dc),
        h('span', { class: 'sub' }, 'Concentrating, took ' + check.damage + ' damage')),
      button('Kept', true), button('Lost', false));
  }

  function drawUnit(unit, before, after) {
    const now = unit.id === state.turn;
    const grouped = unit.members.length > 1;
    const init = h('span', { class: 'init' }, h('span', { class: 'sr' }, 'Initiative '), String(unit.init));
    return h('li', { class: 'unit' + (now ? ' is-now' : ''), 'aria-current': now ? 'true' : null },
      (grouped || now) && h('div', { class: 'unit-head' },
        grouped && init,
        grouped && h('span', {}, 'Group of ' + unit.members.length + ', one turn'),
        now && h('span', { class: 'now-tag' }, '▶ Now')),
      unit.members.map((c) => drawCombatant(c, unit, before, after, grouped ? null : init)));
  }

  function drawCombatant(c, unit, before, after, init) {
    const open = c.id === openId;
    const tags = Rules.conditionLabels(c);
    return h('div', { class: 'combatant' },
      h('button', {
        type: 'button', class: 'row', 'data-key': 'row' + c.id, 'aria-expanded': String(open),
        onclick: () => toggle(c.id),
      },
      init,
      h('span', { class: 'who' },
        h('span', { class: 'name' }, c.name),
        h('span', { class: 'tags' },
          statusTag(Rules.status(c)),
          c.hidden && h('span', { class: 'tag tag-hidden' }, 'Hidden'),
          c.concentrating && h('span', { class: 'tag tag-strong' }, 'Concentrating'),
          tags.map((t) => h('span', { class: 'tag' }, t)))),
      h('span', { class: 'numbers' },
        h('span', { class: 'hp' }, h('b', {}, String(c.hp)), '/' + c.maxHp + ' HP'),
        h('span', {}, 'AC ' + c.ac))),
      open && drawControls(c, unit, before, after));
  }

  function toggle(id) {
    openId = openId === id ? null : id;
    amount = '';
    draw();
    // Only where there is a mouse: on phones this would pop up the keyboard
    // over the number buttons.
    if (openId && matchMedia('(hover: hover) and (pointer: fine)').matches) $('amount').focus();
  }

  function drawControls(c, unit, before, after) {
    const setAmount = (text) => {
      amount = text.replace(/\D/g, '').slice(0, 4);
      $('amount').value = amount;
    };
    const change = async (type) => {
      const result = await act({ type, id: c.id, amount });
      if (result.ok) { amount = ''; draw(); }
    };
    const button = (key, text, onclick, extra) => h('button',
      Object.assign({ type: 'button', class: 'btn', 'data-key': key, onclick }, extra), text);

    const tieUp = before && before.init === unit.init;
    const tieDown = after && after.init === unit.init;

    return h('div', { class: 'controls', role: 'group', 'aria-label': 'Controls for ' + c.name },
      h('form', {
        class: 'amount', novalidate: true,
        onsubmit: (e) => { e.preventDefault(); change('damage'); },
      },
      h('div', { class: 'keys' },
        ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) =>
          button('digit' + d, d, () => setAmount(amount + d)))),
      h('div', { class: 'apply' },
        h('label', { class: 'sr', for: 'amount' }, 'Damage or healing amount for ' + c.name),
        h('input', {
          id: 'amount', 'data-key': 'amount', type: 'text', inputmode: 'numeric', autocomplete: 'off',
          maxlength: '4', placeholder: '0', value: amount, oninput: (e) => setAmount(e.target.value),
        }),
        button('clear', 'Clear', () => setAmount(''), { 'aria-label': 'Clear amount' }),
        h('button', { type: 'submit', class: 'btn btn-damage', 'data-key': 'damage' }, '− Damage'),
        button('heal', '+ Heal', () => change('heal'), { class: 'btn btn-heal' }))),

      h('div', { class: 'actions' },
        button('conc', 'Concentrating', () => act({ type: 'concentrate', id: c.id, on: !c.concentrating }),
          { class: 'btn toggle', 'aria-pressed': String(c.concentrating) }),
        c.kind === 'monster' && button('hide', c.hidden ? 'Reveal to players' : 'Hide from players',
          () => act({ type: 'hide', id: c.id, hidden: !c.hidden })),
        tieUp && button('up', '↑ Earlier in tie', () => act({ type: 'move', unit: unit.id, dir: -1 })),
        tieDown && button('down', '↓ Later in tie', () => act({ type: 'move', unit: unit.id, dir: 1 })),
        button('edit', 'Edit', () => openForm(c)),
        button('remove', 'Remove', () => act({ type: 'remove', id: c.id }))),

      h('details', { open: conditionsOpen },
      h('summary', { 'data-key': 'conditions' }, 'Conditions'),
      h('div', { class: 'conditions' },
        Rules.CONDITIONS.map((name) => {
          const on = c.conditions.includes(name);
          return button('c' + name, name, () => act({ type: 'condition', id: c.id, name }),
            { class: 'btn toggle', 'aria-pressed': String(on) });
        })),
      h('div', { class: 'exhaustion' },
        button('ex-', '−', () => act({ type: 'exhaustion', id: c.id, level: c.exhaustion - 1 }),
          { 'aria-label': 'Less exhaustion', 'aria-disabled': c.exhaustion === 0 ? 'true' : null }),
        h('span', {}, 'Exhaustion ' + c.exhaustion),
        button('ex+', '+', () => act({ type: 'exhaustion', id: c.id, level: c.exhaustion + 1 }),
          { 'aria-label': 'More exhaustion', 'aria-disabled': c.exhaustion === 6 ? 'true' : null }))));
  }

  /* ---- Add and edit form ---- */

  const dialog = $('editor');
  const form = $('editor-form');
  const field = form.elements;
  let editing = null;

  function openForm(c) {
    editing = c || null;
    form.reset();
    showErrors(form, null);
    $('editor-title').textContent = c ? 'Edit ' + c.name : 'Add combatant';
    $('save').textContent = c ? 'Save' : 'Add';
    $('kind').hidden = !!c;
    if (c) {
      field.kind.value = c.kind;
      for (const key of ['name', 'init', 'ac', 'maxHp', 'hp', 'sheet']) field[key].value = c[key];
    }
    $('init-hint').textContent = c && c.group ? 'Changes the whole group.' : '';
    showKind();
    dialog.showModal();
    field.name.focus();
  }

  function showKind() {
    const pc = field.kind.value === 'pc';
    $('sheet-field').hidden = !pc;
    $('monster-fields').hidden = pc || !!editing;
  }

  form.addEventListener('change', (e) => { if (e.target.name === 'kind') showKind(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {};
    for (const key of ['name', 'init', 'ac', 'maxHp', 'hp', 'sheet']) data[key] = field[key].value;
    const result = await Sync.send(editing
      ? { type: 'edit', id: editing.id, data }
      : { type: 'add', kind: field.kind.value, data, count: field.count.value, hidden: field.hidden.checked });
    showErrors(form, result.errors);
    if (!result.ok) return;
    dialog.close();
    say(result.note);
  });
  $('cancel').addEventListener('click', () => dialog.close());

  /* ---- Fixed buttons ---- */

  $('next').addEventListener('click', async () => {
    const result = await act({ type: 'next' });
    if (result.ok) say($('now').textContent + ' is up. ' + $('round').textContent + '.');
  });
  $('undo').addEventListener('click', async () => {
    const result = await Sync.undo();
    say(result.ok ? result.note : result.errors.form, !result.ok);
    // A disabled button drops focus; keep keyboard users in place.
    if ($('undo').disabled) $('next').focus();
  });
  $('add').addEventListener('click', () => openForm());
  $('sample').addEventListener('click', () => act({ type: 'sample' }));
  $('clear').addEventListener('click', () => act({ type: 'clear' }));

  $('unsaved').hidden = Sync.isSaved();
  Sync.watchFight((update) => {
    state = update.state;
    undoLabel = update.undoLabel;
    draw();
  });
})();
