// Catch player import failures before WASM initialization can report errors.
import('./player.mjs').catch((error) => {
  const loading = document.querySelector('#loading');
  if (loading) loading.hidden = true;
  const status = document.querySelector('#error');
  if (status) {
    status.textContent = 'Evil\u2019s Doom could not start. Reload the page to try again.';
    status.hidden = false;
  }
});
