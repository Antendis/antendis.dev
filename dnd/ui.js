/* Small helpers shared by the three pages. Loaded in <head> so the theme is
   set before first paint. */
(function () {
  'use strict';

  // Follow the theme chosen on the main site, or else the device.
  let theme = null;
  try { theme = localStorage.getItem('theme'); } catch (e) { /* storage blocked */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;

  // Builds an element. Children become text nodes, never parsed as HTML.
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'onclick' || key === 'oninput' || key === 'onsubmit') el[key] = value;
      else el.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) {
      if (child !== null && child !== undefined && child !== false) el.append(child);
    }
    return el;
  }

  // Replaces a container's content but keeps keyboard focus (and the text
  // cursor) on the control with the same data-key.
  function redraw(container, ...children) {
    const active = container.contains(document.activeElement) ? document.activeElement : null;
    const key = active && active.dataset.key;
    const start = active && active.tagName === 'INPUT' ? active.selectionStart : null;
    container.replaceChildren(...children.flat().filter(Boolean));
    if (!key) return;
    const again = container.querySelector('[data-key="' + CSS.escape(key) + '"]');
    if (!again) return;
    again.focus({ preventScroll: true });
    if (start !== null) again.setSelectionRange(start, start);
  }

  // Status is always a word plus a shape, never colour alone.
  const SHAPES = { Healthy: '●', Bloodied: '▲', Down: '✕' };
  function statusTag(status) {
    return h('span', { class: 'status status-' + status.toLowerCase() },
      h('span', { 'aria-hidden': 'true' }, SHAPES[status]), ' ' + status);
  }

  function showErrors(form, errors) {
    let first = null;
    form.querySelectorAll('[data-error]').forEach((slot) => {
      const name = slot.dataset.error;
      slot.textContent = (errors && errors[name]) || '';
      const input = form.elements[name];
      if (!input || !input.setAttribute) return;
      if (errors && errors[name]) {
        input.setAttribute('aria-invalid', 'true');
        first = first || input;
      } else {
        input.removeAttribute('aria-invalid');
      }
    });
    if (first) first.focus();
  }

  window.UI = { h, redraw, statusTag, showErrors };
})();
