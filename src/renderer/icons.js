// Small line icons for the operator window, drawn for Screens PC (16 by 16, currentColor).
// A plain script: sets window.ScreensIcons.icon(name) -> an <svg> element.
(function () {
  const P = {
    prev: '<path d="M4 3v10" stroke-width="1.6"/><path d="M13 3.5v9L6 8z" fill="currentColor" stroke="none"/>',
    play: '<path d="M5 3.5v9L12.5 8z" fill="currentColor" stroke="none"/>',
    nextItem: '<path d="M3 3.5v9L10 8z" fill="currentColor" stroke="none"/><path d="M12 3v10" stroke-width="1.6"/>',
    slide: '<path d="M3 4h10M3 7h8M3 10h10M3 13h6"/>',
    media: '<rect x="2.5" y="3" width="11" height="10" rx="1"/><path d="M5 3v10M11 3v10M2.5 6h2.5M2.5 10h2.5M11 6h2.5M11 10h2.5"/>',
    audio: '<path d="M3 6.5h2.5L9 3.5v9L5.5 9.5H3z"/><path d="M11 6a3 3 0 0 1 0 4M12.5 4.5a5 5 0 0 1 0 7"/>',
    overlays: '<rect x="2.5" y="5" width="8" height="8" rx="1"/><path d="M5.5 5V3h8v8h-3"/>',
    messages: '<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/><path d="M5 6.2h6M5 8.2h4"/>',
    announcements: '<path d="M2.5 6.5v3h2l6 3v-9l-6 3z"/><path d="M5 9.5l1 3.5h1.5"/><path d="M12.5 6.5v3"/>',
    logo: '<path d="M8 1.8l1.6 1.2 2-.1.6 1.9 1.6 1.2-.6 1.9.6 1.9-1.6 1.2-.6 1.9-2-.1L8 14.2 6.4 13l-2 .1-.6-1.9L2.2 10l.6-1.9-.6-1.9 1.6-1.2.6-1.9 2 .1z"/>',
    service: '<rect x="2" y="2.5" width="12" height="11" rx="1.2"/><path d="M5 5.5h.01M5 8h.01M5 10.5h.01" stroke-width="2" stroke-linecap="round"/><path d="M7 5.5h5M7 8h5M7 10.5h5"/>',
    photo: '<rect x="4" y="2" width="10" height="8" rx="1"/><path d="M2 5v8.5h10"/><path d="M5.5 8.5l2.5-2.5 2 2 1-1 2 2"/>',
    music: '<path d="M6 12V4l7-1.5v8"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="10.5" r="1.5"/><path d="M2 5h2M2 7.5h2"/>',
    monitors: '<rect x="1.5" y="4" width="13" height="8" rx="1"/><path d="M8 4v8"/>',
    monitorsOff: '<rect x="1.5" y="4" width="13" height="8" rx="1"/><path d="M8 4v8M2 2l12 12"/>',
    displays: '<rect x="1.5" y="2.5" width="8" height="6" rx=".8"/><rect x="6.5" y="6" width="8" height="6" rx=".8"/><path d="M9 14h4"/>',
    settings: '<path d="M2 4h12M2 8h12M2 12h12"/><circle cx="5" cy="4" r="1.5" fill="var(--chrome)"/><circle cx="11" cy="8" r="1.5" fill="var(--chrome)"/><circle cx="7" cy="12" r="1.5" fill="var(--chrome)"/>',
    customize: '<rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/><path d="M2 3.5h12M2 6.5h12"/><circle cx="6" cy="3.5" r="1.2" fill="var(--chrome)"/><circle cx="10" cy="6.5" r="1.2" fill="var(--chrome)"/>',
    connect: '<rect x="1.5" y="3" width="7" height="5.5" rx=".8"/><rect x="7.5" y="7.5" width="7" height="5.5" rx=".8"/><path d="M4 11.5h2M12 4.5v1.5"/>',
    clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>',
    sidebar: '<rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><path d="M6 2.5v11M3 5h1.5M3 7h1.5"/>',
    transitions: '<rect x="1.5" y="3.5" width="8" height="7" rx="1"/><path d="M11.5 5.5h2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-.5"/>',
    gridSmall: '<rect x="2" y="2" width="5" height="5" rx=".8"/><rect x="9" y="2" width="5" height="5" rx=".8"/><rect x="2" y="9" width="5" height="5" rx=".8"/><rect x="9" y="9" width="5" height="5" rx=".8"/>',
    gridLarge: '<rect x="1.5" y="1.5" width="13" height="13" rx="1"/><path d="M8 1.5v13M1.5 8h13"/>',
    song: '<path d="M6 12.5V3.5l6-1.5v2.5L6 6"/><ellipse cx="4.3" cy="12.5" rx="1.8" ry="1.4"/>',
    message: '<rect x="3" y="1.5" width="10" height="13" rx="1"/><path d="M5.5 5h5M5.5 7.5h5M5.5 10h3"/>',
    scripture: '<path d="M8 3.5c-1.5-1-3.5-1.3-5.5-1v10c2-.3 4 0 5.5 1 1.5-1 3.5-1.3 5.5-1v-10c-2-.3-4 0-5.5 1z"/><path d="M8 3.5v10"/>',
    other: '<rect x="1.5" y="3.5" width="13" height="9" rx="1"/>',
    plus: '<path d="M8 3v10M3 8h10" stroke-width="1.5"/>',
    options: '<path d="M2 5h12M2 11h12"/><circle cx="6" cy="5" r="1.6" fill="var(--panel)"/><circle cx="10" cy="11" r="1.6" fill="var(--panel)"/>',
    chevron: '<path d="M4.5 6.5L8 10l3.5-3.5" stroke-width="2"/>',
  };
  function icon(name, size = 14) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('width', size); s.setAttribute('height', size);
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.3'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = P[name] || '';
    return s;
  }
  window.ScreensIcons = { icon };
})();
