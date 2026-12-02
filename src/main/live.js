// What is on the screens right now, and the commands that change it. The operator
// window, the web remote and keyboard shortcuts all go through `run(cmd)`, so
// every way of driving the show behaves the same.

const { EventEmitter } = require('events');
const { enumCase, ordered, slideText } = require('./library');

class Live extends EventEmitter {
  constructor(library) {
    super();
    this.lib = library;
    this.state = {
      presID: null,         // the presentation that is live
      index: -1,            // its slide in play order
      playlistID: null,     // the service it was fired from, so Next can go on to the next item
      itemID: null,
      slideCleared: true,
      media: null,          // a MediaRef on the media layer
      stageMessage: '',
      blackout: false,      // every audience screen to black (Clear to logo, with no logo set)
      showScreens: true,    // the Outputs switch: every output window open or closed
    };
    this.autoTimer = null;
    this.rev = 0;
  }

  changed() {
    this.rev++;
    this.scheduleAuto();
    this.emit('change');
  }

  presentation() { return this.state.presID ? this.lib.presentations.get(this.state.presID) : null; }

  /** The slide that is live and the one after it, with their group names. */
  slides() {
    const p = this.presentation();
    const order = ordered(p);
    const cur = order[this.state.index] || null;
    let next = order[this.state.index + 1] || null;
    if (!next && p && p.loops && order.length > 1) next = order[0];
    if (!next) {
      const n = this.nextItem();
      if (n) next = ordered(this.lib.presentations.get(n.presID))[0] || null;
    }
    return { pres: p, order, cur, next };
  }

  /** The service item after the live one that has slides, if Live was fired from a service. */
  nextItem(step = 1) {
    const pl = this.lib.show.playlists.find((x) => x.id === this.state.playlistID);
    if (!pl) return null;
    const items = pl.items || [];
    let i = items.findIndex((it) => it.id === this.state.itemID);
    if (i < 0) return null;
    for (i += step; i >= 0 && i < items.length; i += step) {
      const c = enumCase(items[i].kind);
      if (c.name === 'presentation' && this.lib.presentations.get(c.value) && ordered(this.lib.presentations.get(c.value)).length) {
        return { presID: c.value, itemID: items[i].id, arrangementID: items[i].arrangementID };
      }
      if (c.name === 'media') return { media: c.value, itemID: items[i].id };
    }
    return null;
  }

  go(presID, index, { playlistID, itemID } = {}) {
    const p = this.lib.presentations.get(presID);
    const order = ordered(p);
    if (!p || !order[index]) return false;
    Object.assign(this.state, { presID, index, slideCleared: false });
    if (playlistID !== undefined) { this.state.playlistID = playlistID; this.state.itemID = itemID || null; }
    const slide = order[index].slide;
    if (slide.media) this.state.media = slide.media;
    this.changed();
    return true;
  }

  goItem(n, last = false) {
    if (n.media) {
      Object.assign(this.state, { media: n.media, itemID: n.itemID });
      this.changed();
      return true;
    }
    const order = ordered(this.lib.presentations.get(n.presID));
    return this.go(n.presID, last ? order.length - 1 : 0, { playlistID: this.state.playlistID, itemID: n.itemID });
  }

  next() {
    const { pres, order } = this.slides();
    if (!pres) return false;
    if (this.state.slideCleared && order[this.state.index]) return this.go(pres.id, this.state.index);
    // Slides turned off are skipped.
    const on = (i) => order[i] && order[i].slide.enabled !== false;
    for (let i = this.state.index + 1; i < order.length; i++) if (on(i)) return this.go(pres.id, i);
    if (pres.loops) for (let i = 0; i < order.length; i++) if (on(i)) return this.go(pres.id, i);
    const n = this.nextItem(1);
    return n ? this.goItem(n) : false;
  }

  prev() {
    const { pres, order } = this.slides();
    if (!pres) return false;
    for (let i = this.state.index - 1; i >= 0; i--) if (order[i].slide.enabled !== false) return this.go(pres.id, i);
    const n = this.nextItem(-1);
    return n ? this.goItem(n, true) : false;
  }

  clear(layer) {
    if (layer === 'slide' || layer === 'all') this.state.slideCleared = true;
    // Announcements run on the slide layer here, so clearing them clears the slide when one is up.
    if (layer === 'announcements') { const p = this.presentation(); if (p && p.kind === 'announcement') this.state.slideCleared = true; }
    if (layer === 'media' || layer === 'all') this.state.media = null;
    if (layer === 'message' || layer === 'all') this.state.stageMessage = '';
    if (layer === 'all') this.state.blackout = false;
    this.changed();
  }

  /** A slide's own auto advance (announcements loops): go to the next slide after its time. */
  scheduleAuto() {
    clearTimeout(this.autoTimer);
    const { cur } = this.slides();
    const secs = cur && !this.state.slideCleared && cur.slide.autoAdvance;
    if (secs > 0) this.autoTimer = setTimeout(() => this.next(), secs * 1000);
  }

  /** Every command the operator window and the remote can send. Returns { ok, error? }. */
  run(cmd) {
    const c = cmd || {};
    switch (c.type) {
      case 'go': return { ok: this.go(c.presID, c.index, { playlistID: c.playlistID ?? null, itemID: c.itemID ?? null }) };
      case 'next': return { ok: this.next() };
      case 'prev': return { ok: this.prev() };
      case 'nextItem': { const n = this.nextItem(1); return { ok: n ? this.goItem(n) : false }; }
      case 'showScreens': this.state.showScreens = c.on ?? !this.state.showScreens; this.changed(); return { ok: true };
      case 'clear': this.clear(c.layer || 'all'); return { ok: true };
      case 'media': this.state.media = c.media || null; this.changed(); return { ok: true };
      case 'stageMessage': this.state.stageMessage = String(c.text || '').slice(0, 500); this.changed(); return { ok: true };
      case 'blackout': this.state.blackout = c.on ?? !this.state.blackout; this.changed(); return { ok: true };
      case 'look':
        if (!this.lib.show.looks.find((l) => l.id === c.lookID)) return { ok: false, error: 'No such look' };
        this.lib.show.lookID = c.lookID; this.lib.saveShow(); this.changed(); return { ok: true };
      default: return { ok: false, error: `Unknown command ${c.type}` };
    }
  }

  /** The live position, for the remote and the operator window. */
  position() {
    const { pres, cur, next } = this.slides();
    return {
      ...this.state,
      presName: pres ? pres.name : null,
      presKind: pres ? pres.kind : null,
      groupName: cur ? cur.group.name : null,
      text: cur && !this.state.slideCleared ? slideText(cur.slide) : '',
      nextText: next ? slideText(next.slide) : '',
      nextGroup: next ? next.group.name : null,
      rev: this.rev,
    };
  }
}

module.exports = { Live };
