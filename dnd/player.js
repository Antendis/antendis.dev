/* Player view. Only ever receives the filtered view from sync.js. */
(function () {
  'use strict';
  const { h, redraw, statusTag, showErrors } = UI;
  const $ = (id) => document.getElementById(id);

  // Per tab, so several players can be tried out side by side.
  const ME = 'dnd-preview:me';
  let me = null;
  try { me = sessionStorage.getItem(ME); } catch (e) { /* ask again on refresh */ }
  let view = null;
  let lastAlert = null;

  function choose(id) {
    me = id;
    try {
      if (id) sessionStorage.setItem(ME, id);
      else sessionStorage.removeItem(ME);
    } catch (e) { /* storage blocked */ }
    lastAlert = null;
    $('gone').hidden = true;
    draw();
    $(id ? 'turn-title' : 'choose-title').focus();
  }

  function draw() {
    const mine = view.pcs.find((c) => c.id === me);
    if (me && !mine) {
      // Removed by the DM, or the join was undone. Keep `me`, so undoing the
      // removal brings the player straight back.
      $('gone').hidden = false;
    } else if (mine) {
      $('gone').hidden = true;
    }
    $('choose').hidden = !!mine;
    $('play').hidden = !mine;
    if (mine) drawPlay(mine);
    else drawChoose();
  }

  function drawChoose() {
    document.title = 'Player view | Initiative tracker preview';
    $('no-characters').hidden = view.pcs.length > 0;
    redraw($('characters'), view.pcs.map((c) => h('li', {},
      h('button', { type: 'button', class: 'btn btn-wide', 'data-key': c.id, onclick: () => choose(c.id) }, c.name))));
  }

  function names(unit) {
    return unit.members.map((m) => m.name).join(', ');
  }

  function drawPlay(mine) {
    const now = view.units.find((u) => u.id === view.now);
    const myTurn = view.now === mine.id;
    const upNext = !myTurn && view.next === mine.id;

    let kind = 'wait';
    let title;
    let detail;
    if (myTurn) {
      kind = 'turn';
      title = 'Your turn';
      detail = 'Go, ' + mine.name + '.';
    } else if (!view.started) {
      title = 'The fight has not started';
      detail = upNext ? 'You go first.' : 'Waiting for the DM.';
    } else if (upNext) {
      kind = 'next';
      title = 'You’re up next';
      detail = 'Now: ' + names(now);
    } else {
      title = names(now);
      detail = now.members.length > 1 ? 'are taking their turn.' : 'is taking a turn.';
    }
    $('turn').className = 'turn turn-' + kind;
    $('turn-shape').textContent = { turn: '▶', next: '●●○', wait: '' }[kind];
    $('turn-title').textContent = title;
    $('turn-detail').textContent = detail;
    $('round').textContent = view.started ? 'Round ' + view.round : 'Not started';
    document.title = (kind === 'wait' ? 'Waiting' : title) + ' | ' + mine.name;

    // Announce only when the message changes, not on every HP update.
    const alertText = title + '. ' + detail;
    if (alertText !== lastAlert) {
      $('announce').textContent = alertText;
      lastAlert = alertText;
    }

    $('my-name').textContent = mine.name;
    $('my-hp').textContent = mine.hp + ' / ' + mine.maxHp;
    $('my-ac').textContent = mine.ac;
    $('my-init').textContent = mine.init;
    $('hp-bar').style.setProperty('--hp', (100 * mine.hp / mine.maxHp) + '%');
    $('my-status').replaceChildren(statusTag(Rules.status(mine)));
    const tags = (mine.concentrating ? ['Concentrating'] : []).concat(mine.conditions);
    $('my-conditions').replaceChildren(...(tags.length
      ? tags.map((t) => h('li', { class: 'tag' }, t))
      : [h('li', {}, 'No conditions')]));

    // Checked again here, right where it becomes a link.
    const link = Rules.cleanSheet(mine.sheet);
    $('sheet').hidden = !link;
    if (link) $('sheet').href = link;
    else $('sheet').removeAttribute('href');
    $('sheet-add').textContent = link ? 'Change sheet link' : 'Add a D&D Beyond sheet link';

    redraw($('order'), view.units.map((u) => {
      const isNow = u.id === view.now;
      const isNext = u.id === view.next;
      return h('li', { class: 'unit' + (isNow ? ' is-now' : ''), 'aria-current': isNow ? 'true' : null },
        (isNow || isNext) && h('div', { class: 'unit-head' },
          isNow ? h('span', { class: 'now-tag' }, '▶ Now') : h('span', { class: 'next-tag' }, 'Next')),
        u.members.map((m) => h('div', { class: 'line' },
          h('span', { class: 'name' }, m.name, m.id === mine.id && h('span', { class: 'you' }, ' (you)')),
          statusTag(m.status))));
    }));
  }

  $('join').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const data = {};
    for (const key of ['name', 'ac', 'maxHp', 'init', 'sheet']) data[key] = form.elements[key].value;
    const result = await Sync.send({ type: 'join', data });
    showErrors(form, result.errors);
    if (!result.ok) return;
    form.reset();
    choose(result.id);
  });

  $('sheet-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const result = await Sync.send({ type: 'sheet', id: me, sheet: form.elements.sheet.value });
    showErrors(form, result.errors);
    if (!result.ok) return;
    form.reset();
    $('sheet-details').open = false;
    $('sheet-add').focus();
  });

  $('change').addEventListener('click', () => choose(null));

  $('unsaved').hidden = Sync.isSaved();
  Sync.watchView((next) => { view = next; draw(); });
})();
