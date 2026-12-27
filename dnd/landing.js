/* Landing page: the only thing it does is load the sample fight. */
(function () {
  'use strict';
  document.getElementById('unsaved').hidden = Sync.isSaved();
  document.getElementById('sample').addEventListener('click', async () => {
    const result = await Sync.send({ type: 'sample' });
    document.getElementById('message').textContent = result.ok
      ? 'Sample fight loaded. It replaced any fight already here; Undo in the DM view brings that back.'
      : 'The sample fight could not be loaded.';
  });
})();
