// Play feature videos only while visible, never under reduced motion, and respect a manual pause.
(() => {
  const videos = Array.from(document.querySelectorAll('video[data-autoplay]'));
  if (!videos.length || !('IntersectionObserver' in window)) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  for (const video of videos) {
    video.addEventListener('pause', () => { if (!video.dataset.auto) video.dataset.userPaused = '1'; delete video.dataset.auto; });
    video.addEventListener('play', () => { delete video.dataset.userPaused; });
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const video = entry.target;
      if (entry.isIntersecting && !reduce.matches && !video.dataset.userPaused && !document.hidden) {
        video.play().catch(() => {});
      } else if (!entry.isIntersecting && !video.paused) {
        video.dataset.auto = '1';
        video.pause();
      }
    }
  }, { threshold: 0.45 });
  videos.forEach(video => observer.observe(video));
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    for (const video of videos) if (!video.paused) { video.dataset.auto = '1'; video.pause(); }
  });
})();
