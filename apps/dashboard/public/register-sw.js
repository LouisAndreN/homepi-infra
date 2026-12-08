// Service worker registration (v1.86.0: moved out of index.html so that a strict Content-Security-Policy,
// script-src 'self', needs no inline-script hash).
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
  })
}
