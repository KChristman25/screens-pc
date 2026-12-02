// Draws slides and stage displays in the page. Every slide is laid out on a
// 1920 by 1080 canvas in design points, the same as the Mac app, and scaled to
// whatever box it is shown in: an output window, a thumbnail, the preview.
// Used by the output windows and the operator window (a plain script, no modules).

(function () {
  const W = 1920, H = 1080;

  const css = (c, fallback = 'transparent') =>
    c ? `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${c.a ?? 1})` : fallback;

  /** The URL a media path is served at to the windows of this app. */
  let mediaURL = (p) => 'screens-media://file/' + encodeURIComponent(p);
  const setMediaURL = (fn) => { mediaURL = fn; };

  const el = (tag, cls, style) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (style) Object.assign(e.style, style);
    return e;
  };

  /** A box positioned on the canvas. */
  const place = (e, box) => Object.assign(e.style, {
    position: 'absolute', left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px',
  });

  function cased(text, st) {
    if (st.uppercase) return text.toUpperCase();
    switch (st.capitalization) {
      case 'lower': return text.toLowerCase();
      case 'title': return text.toLowerCase().replace(/\b\p{L}/gu, (m) => m.toUpperCase());
      case 'sentence': return text.split('\n').map((l) => l.charAt(0).toUpperCase() + l.slice(1).toLowerCase()).join('\n');
      default: return text;
    }
  }

  /**
   * A text box in a style. Shrinks the words until they fit when the style says so; the box has
   * to be in the page for that, so `fit()` is called after it is added.
   */
  function textBox(text, st, box) {
    const outer = el('div', 'sr-text');
    place(outer, box);
    const justify = { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[st.vAlign] || 'center';
    Object.assign(outer.style, { display: 'flex', flexDirection: 'column', justifyContent: justify, overflow: 'hidden' });
    const inner = el('div');
    const size = st.size || 88;
    const shadows = [];
    if (st.shadow !== false) {
      const sh = st.shadowStyle;
      if (sh && typeof sh === 'object' && sh.color) shadows.push(`${sh.x || 0}px ${sh.y ?? 4}px ${sh.blur ?? 16}px ${css(sh.color)}`);
      else shadows.push('0 4px 18px rgba(0,0,0,0.65)');
    }
    if (st.glow && st.glow.color) shadows.push(`0 0 ${st.glow.radius || 20}px ${css(st.glow.color)}`);
    Object.assign(inner.style, {
      fontFamily: `"${st.font || 'Figtree'}", Figtree, "Segoe UI", system-ui, sans-serif`,
      fontWeight: String(st.weight || 700),
      fontStyle: st.italic ? 'italic' : 'normal',
      fontSize: size + 'px',
      lineHeight: `calc(1.18em + ${st.lineSpacing ?? 8}px)`,
      letterSpacing: (st.tracking || 0) + 'px',
      color: css(st.color, '#fff'),
      textAlign: { leading: 'left', center: 'center', trailing: 'right' }[st.hAlign] || 'center',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      textShadow: shadows.join(', ') || 'none',
    });
    if (st.outline > 0) {
      inner.style.webkitTextStroke = `${st.outline * 2}px ${css(st.outlineColor, '#000')}`;
      inner.style.paintOrder = 'stroke fill';
    }
    if (st.gradient && st.gradient.color) {
      inner.style.background = `linear-gradient(${css(st.color, '#fff')}, ${css(st.gradient.color)})`;
      inner.style.webkitBackgroundClip = 'text';
      inner.style.color = 'transparent';
    }
    inner.textContent = cased(text, st);
    outer.appendChild(inner);
    outer.fit = () => {
      if (st.shrinkToFit === false) return;
      let s = size;
      while (s > 12 && (inner.scrollHeight > box.h + 1 || inner.scrollWidth > box.w + 1)) {
        s = Math.floor(s * 0.94);
        inner.style.fontSize = s + 'px';
      }
    };
    return outer;
  }

  /** A picture, video or color filling a box. Videos keep playing when the same file is drawn again. */
  function mediaBox(m, box, opts = {}) {
    if (!m || !m.path) return null;
    let e;
    if (m.kind === 'color' || m.path.startsWith('#')) {
      e = el('div', 'sr-media', { background: m.path });
    } else if (m.kind === 'video') {
      if (opts.still) {
        e = el('div', 'sr-media sr-video-still', { background: '#1b2128' });
      } else {
        e = el('video', 'sr-media');
        e.src = mediaURL(m.path);
        e.autoplay = true;
        e.loop = m.loop !== false;
        e.muted = !!(m.muted || opts.muted);
        e.playsInline = true;
      }
    } else if (m.kind === 'image') {
      e = el('img', 'sr-media');
      e.src = mediaURL(m.path);
      e.draggable = false;
    } else {
      return null;
    }
    place(e, box || { x: 0, y: 0, w: W, h: H });
    e.style.objectFit = (m.adjust && m.adjust.fit === 'fit') ? 'contain' : 'cover';
    e.dataset.path = m.path;
    return e;
  }

  /** One object on a slide. */
  function element(e, theme, opts) {
    const box = e.box || theme.textBox || { x: 120, y: 90, w: 1680, h: 900 };
    let node;
    if (e.kind === 'text') {
      const st = Object.assign({}, theme.text || {}, e.style || {});
      node = textBox(e.text || '', st, box);
      if (e.fill) node.style.background = css(e.fill);
    } else if (e.kind === 'shape') {
      node = el('div');
      place(node, box);
      node.style.background = css(e.fill, 'transparent');
      if (e.shape === 'ellipse') node.style.borderRadius = '50%';
      else if (e.shape === 'triangle') node.style.clipPath = 'polygon(50% 0, 100% 100%, 0 100%)';
      else if (e.shape === 'line') { node.style.height = Math.max(2, e.strokeWidth || 4) + 'px'; node.style.background = css(e.stroke || e.fill, '#fff'); }
    } else if (e.kind === 'image' && e.imagePath) {
      node = mediaBox({ path: e.imagePath, kind: 'image' }, box, opts);
    } else if (e.kind === 'media' && e.media) {
      node = mediaBox(e.media, box, opts);
    }
    if (!node) return null;
    if (e.cornerRadius && e.shape !== 'ellipse') node.style.borderRadius = e.cornerRadius + 'px';
    if (e.stroke && e.strokeWidth > 0 && e.shape !== 'line') node.style.boxShadow = `inset 0 0 0 ${e.strokeWidth}px ${css(e.stroke)}`;
    if (e.opacity != null && e.opacity < 1) node.style.opacity = e.opacity;
    const t = [];
    if (e.rotation) t.push(`rotate(${e.rotation}deg)`);
    if (e.flipX) t.push('scaleX(-1)');
    if (e.flipY) t.push('scaleY(-1)');
    if (t.length) node.style.transform = t.join(' ');
    return node;
  }

  /**
   * A slide on a 1920x1080 canvas: its background color, the theme's picture, then its objects.
   * opts.still draws videos as a plain box (thumbnails); opts.noBackground leaves the theme out
   * (a screen whose look shows the words only).
   */
  function slide(s, theme, opts = {}) {
    theme = theme || {};
    const root = el('div', 'sr-slide', { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px' });
    if (!opts.noBackground) {
      if (theme.background && theme.background.a > 0) root.style.background = css(theme.background);
      if (theme.media) { const m = mediaBox(theme.media, null, { ...opts, muted: true }); if (m) root.appendChild(m); }
    }
    if (s && s.background) {
      const b = el('div', null, { position: 'absolute', inset: 0, background: css(s.background) });
      root.appendChild(b);
    }
    for (const e of (s && s.elements) || []) {
      const n = element(e, theme, opts);
      if (n) root.appendChild(n);
    }
    return root;
  }

  /** Call after a slide is in the page: shrinks words that need it. */
  function fitAll(root) { root.querySelectorAll('.sr-text').forEach((t) => t.fit && t.fit()); }

  /**
   * A fixed 1920x1080 canvas scaled into `host`, letterboxed. Returns the canvas element;
   * it rescales when `host` changes size.
   */
  function canvas(host, background = '#000') {
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.style.overflow = 'hidden';
    const c = el('div', 'sr-canvas', { position: 'absolute', width: W + 'px', height: H + 'px', transformOrigin: '0 0', background });
    host.appendChild(c);
    const fit = () => {
      const s = Math.min(host.clientWidth / W, host.clientHeight / H) || 0;
      c.style.transform = `scale(${s})`;
      c.style.left = (host.clientWidth - W * s) / 2 + 'px';
      c.style.top = (host.clientHeight - H * s) / 2 + 'px';
    };
    new ResizeObserver(fit).observe(host);
    fit();
    return c;
  }

  /** A slide thumbnail: drawn once into `host` (any size, 16:9 is best). */
  function thumbnail(host, s, theme) {
    host.innerHTML = '';
    const c = canvas(host, '#000');
    const root = slide(s, theme, { still: true });
    c.appendChild(root);
    requestAnimationFrame(() => fitAll(root));
  }

  // ---- Stage displays

  const clockText = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  /** A stage layout: each item a box of text the band and pastor read. */
  function stage(layout, frame) {
    const root = el('div', 'sr-stage', { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px', background: css(layout.background, '#000') });
    for (const it of layout.items || []) {
      const box = it.box || { x: 0, y: 0, w: 600, h: 100 };
      const st = {
        font: 'Figtree', weight: it.kind.endsWith('Text') ? 600 : 700, size: it.size || 48, color: it.color,
        hAlign: it.kind.endsWith('Text') || it.kind === 'notes' ? 'leading' : 'center', vAlign: 'top',
        lineSpacing: 4, shadow: false, shrinkToFit: true,
      };
      let text = '';
      switch (it.kind) {
        case 'currentText': text = frame.text; break;
        case 'nextText': text = frame.nextText; break;
        case 'groupName': text = frame.groupName || ''; break;
        case 'nextGroup': text = frame.nextGroup ? 'Next: ' + frame.nextGroup : ''; break;
        case 'notes': text = frame.notes || ''; break;
        case 'clock': text = clockText(); st.vAlign = 'middle'; break;
        case 'stageMessage': text = frame.stageMessage || ''; st.vAlign = 'middle'; break;
        case 'playlistItem': text = frame.presName || ''; break;
        case 'timer': text = frame.timer || ''; st.vAlign = 'middle'; break;
        case 'currentSlide': case 'nextSlide': {
          const host = el('div');
          place(host, box);
          const s = it.kind === 'currentSlide' ? frame.slide : frame.nextSlide;
          if (s) {
            const c = canvas(host, '#000');
            c.appendChild(slide(s, frame.theme, { still: true }));
          }
          root.appendChild(host);
          continue;
        }
        default: continue;
      }
      const t = textBox(text, st, box);
      t.dataset.kind = it.kind;
      if (it.kind === 'stageMessage' && text) t.style.background = 'rgba(202,231,249,0.12)';
      root.appendChild(t);
    }
    return root;
  }

  window.ScreensRender = { W, H, css, slide, fitAll, canvas, thumbnail, stage, mediaBox, clockText, setMediaURL, cased };
})();
