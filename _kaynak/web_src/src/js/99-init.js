// ---------- Başlat ----------
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible'){ softRefresh(); izPull().then(ch => { if (ch && route().head === '') render(); }); if (!AK.es && S.info && acc().general) akStart(); } });
window.addEventListener('online', () => softRefresh(true));
window.addEventListener('offline', () => setOffline(true));
(async () => {
  S.hist = [location.hash || '#/'];
  render();                                   // iskelet hemen çizilir
  await refreshInfo();
  if (S.info && acc().general){ await loadLib(false); await izPull(); }
  render();
  setTimeout(appUpdateCheck, 1500);
  if (S.info && acc().general) setTimeout(gmCatchUp, 2500);
  const b = $('#boot');
  setTimeout(() => { b.classList.add('out'); setTimeout(() => b.remove(), 800); }, 380);
})();
