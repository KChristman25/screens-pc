// One screen: an audience screen (media under the slide, with dissolves) or a
// stage display. The app sends a new frame whenever what it shows changes.

const R = window.ScreensRender;
const canvas = R.canvas(document.getElementById('host'), '#000');

const mediaLayer = layer();
const slideLayer = layer();
const blackLayer = layer();
blackLayer.style.background = '#000';
blackLayer.style.opacity = 0;
blackLayer.classList.add('fade');
blackLayer.style.transitionDuration = '0.6s';
let stageRoot = null;

let lastSlideKey = undefined, lastSlideJSON = '', lastMediaPath = undefined, lastThemeJSON = '';
let frame = null;

function layer() {
  const l = document.createElement('div');
  l.className = 'layer';
  canvas.appendChild(l);
  return l;
}

/** Puts `node` on `into`, fading the old content out over `secs`. */
function crossfade(into, node, secs) {
  const old = [...into.children];
  if (node) {
    node.classList.add('fade');
    node.style.opacity = secs > 0 ? 0 : 1;
    node.style.transitionDuration = secs + 's';
    into.appendChild(node);
    R.fitAll(node);
    if (secs > 0) requestAnimationFrame(() => requestAnimationFrame(() => { node.style.opacity = 1; }));
  }
  for (const o of old) {
    o.classList.add('fade');
    o.style.transitionDuration = secs + 's';
    o.style.opacity = 0;
    setTimeout(() => { o.remove(); o.querySelectorAll && o.querySelectorAll('video').forEach((v) => v.pause()); }, secs * 1000 + 50);
  }
}

function drawAudience(f) {
  if (stageRoot) { stageRoot.remove(); stageRoot = null; }
  // Media layer: a new file fades in; the same file keeps playing.
  const mpath = f.media ? f.media.path : null;
  if (mpath !== lastMediaPath) {
    lastMediaPath = mpath;
    crossfade(mediaLayer, f.media ? R.mediaBox(f.media) : null, f.mediaTransition);
  }
  // Slide layer: redrawn when the slide, its words or the theme change.
  const sj = JSON.stringify(f.slide), tj = JSON.stringify(f.theme) + f.noBackground;
  if (f.slideKey !== lastSlideKey || sj !== lastSlideJSON || tj !== lastThemeJSON) {
    const sameTheme = tj === lastThemeJSON;
    lastSlideKey = f.slideKey; lastSlideJSON = sj; lastThemeJSON = tj;
    const node = f.slide ? R.slide(f.slide, f.theme, { noBackground: f.noBackground }) : null;
    // A theme video behind the words keeps playing from slide to slide.
    if (node && sameTheme) {
      const oldVideo = slideLayer.querySelector('video.sr-media');
      const newVideo = node.querySelector('video.sr-media');
      if (oldVideo && newVideo && oldVideo.dataset.path === newVideo.dataset.path) newVideo.currentTime = oldVideo.currentTime;
    }
    crossfade(slideLayer, node, f.transition);
  }
  blackLayer.style.opacity = f.blackout ? 1 : 0;
}

function drawStage(f) {
  mediaLayer.innerHTML = ''; slideLayer.innerHTML = ''; lastMediaPath = undefined; lastSlideKey = undefined;
  const root = R.stage(f.layout, f);
  if (stageRoot) stageRoot.remove();
  canvas.appendChild(root);
  stageRoot = root;
  R.fitAll(root);
}

function draw(f) {
  if (!f) return;
  frame = f;
  document.title = f.screen.name;
  if (f.kind === 'stage') drawStage(f); else drawAudience(f);
}

window.screens.on('frame', draw);
window.screens.on('tick', () => {
  if (!stageRoot) return;
  stageRoot.querySelectorAll('[data-kind="clock"] > div').forEach((d) => { d.textContent = R.clockText(); });
});
window.screens.frame().then(draw);
document.fonts.ready.then(() => { if (frame) { lastSlideKey = undefined; draw(frame); } });
