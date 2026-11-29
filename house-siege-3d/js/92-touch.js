/* ============================================================
   92-touch.js
   On-screen controls for touch devices

   The desktop game reads a keyboard map (`keys`) and a captured mouse.
   Rather than fork the controller, the touch layer drives the same
   primitives: the stick writes into `keys`, the look pad writes yaw/pitch,
   and the buttons call the very functions the key handlers call. That keeps
   movement, stamina, recoil, scoping and networking identical on both.

   Shown only when the device reports a coarse pointer (phone/tablet), or
   when the page is opened with ?touch=1 for testing. ?touch=0 forces it off.
   ============================================================ */
'use strict';

const TOUCH = {
  on: false,
  stickId: null,
  lookId: null,
  lookX: 0,
  lookY: 0,
  scoreOn: false
};

/* A touchscreen laptop also reports touch points but still has a mouse and a
   fine pointer; it should keep the desktop controls. Phones and tablets have
   a coarse pointer and no hover. */
function touchWanted() {
  try {
    const q = new URLSearchParams(location.search);
    const forced = q.get('touch');
    if (forced === '1') return true;
    if (forced === '0') return false;
  } catch (e) { /* very old browser */ }
  const mq = window.matchMedia;
  if (!mq) return false;
  const coarse = mq('(pointer: coarse)').matches;
  const hover = mq('(hover: hover)').matches;
  return coarse && !hover;
}

function touchPlayable() {
  return G.state === 'playing' && !!G.player && G.player.alive;
}

/* ------------------------------------------------------------
   INIT
   ------------------------------------------------------------ */
function initTouch() {
  TOUCH.on = touchWanted();
  if (!TOUCH.on) return;
  document.body.classList.add('touch');

  const stick = $('tStick');
  const knob = $('tKnob');
  const look = $('tLook');
  if (stick && knob) bindTouchStick(stick, knob);
  if (look) bindTouchLook(look);
  bindTouchButtons();

  /* the lens normally teaches the keyboard: Q for breath, Z for zoom. On a
     touch screen those keys do not exist, so drop the key cap and point at
     the buttons instead. */
  const scbKey = document.querySelector('.scb-key');
  if (scbKey) scbKey.style.display = 'none';

  /* iOS: a two-finger pinch or a long press must not zoom the page mid-fight */
  document.addEventListener('gesturestart', e => e.preventDefault());
  window.addEventListener('touchmove', e => {
    if (e.target && e.target.closest && e.target.closest('#touchUI')) e.preventDefault();
  }, { passive: false });
}

/* ------------------------------------------------------------
   MOVE STICK
   ------------------------------------------------------------ */
function bindTouchStick(el, knob) {
  const release = () => {
    TOUCH.stickId = null;
    knob.style.transform = '';
    el.classList.remove('active');
    keys['w'] = keys['a'] = keys['s'] = keys['d'] = false;
    keys['shift'] = false;
  };

  const move = e => {
    if (TOUCH.stickId !== e.pointerId) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const max = r.width * 0.33;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';

    const nx = dx / max, ny = dy / max;
    const DZ = 0.22;                        // dead zone: a resting thumb is not a walk
    keys['w'] = ny < -DZ;
    keys['s'] = ny > DZ;
    keys['a'] = nx < -DZ;
    keys['d'] = nx > DZ;
    /* push the stick all the way forward to sprint — same stamina cost as SHIFT */
    keys['shift'] = ny < -0.78 && Math.abs(nx) < 0.55;
  };

  el.addEventListener('pointerdown', e => {
    if (!touchPlayable()) return;
    e.preventDefault();
    e.stopPropagation();
    TOUCH.stickId = e.pointerId;
    el.classList.add('active');
    move(e);
  });
  window.addEventListener('pointermove', e => {
    if (TOUCH.stickId === e.pointerId) move(e);
  });
  window.addEventListener('pointerup', e => {
    if (TOUCH.stickId === e.pointerId) release();
  });
  window.addEventListener('pointercancel', e => {
    if (TOUCH.stickId === e.pointerId) release();
  });
}

/* ------------------------------------------------------------
   LOOK PAD
   ------------------------------------------------------------
   Any touch that does not land on the stick or a button drags the view.
   The sensitivity mirrors the mouse path, including the 1/zoom slowdown
   behind the AWP lens. */
function bindTouchLook(el) {
  el.addEventListener('pointerdown', e => {
    if (!touchPlayable()) return;
    e.preventDefault();
    TOUCH.lookId = e.pointerId;
    TOUCH.lookX = e.clientX;
    TOUCH.lookY = e.clientY;
  });

  window.addEventListener('pointermove', e => {
    if (TOUCH.lookId !== e.pointerId) return;
    const p = G.player;
    if (!p || !p.alive || G.state !== 'playing') return;
    const dx = e.clientX - TOUCH.lookX;
    const dy = e.clientY - TOUCH.lookY;
    TOUCH.lookX = e.clientX;
    TOUCH.lookY = e.clientY;

    const st = p.weapons[p.cur];
    const cw = st ? defOf(st.id) : null;
    const slow = (cw && cw.scope)
      ? 1 - Math.min(0.55, 1.04 / currentZoom())
      : 0.45;
    const s = 0.0032 * G.sensitivity * (1 - slow * (VM.ads || 0));
    p.yaw -= dx * s;
    p.pitch = clamp(p.pitch - dy * s, -1.35, 1.35);
  });

  const up = e => { if (TOUCH.lookId === e.pointerId) TOUCH.lookId = null; };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/* ------------------------------------------------------------
   ACTION BUTTONS
   ------------------------------------------------------------ */
function touchFireDown() {
  if (!touchPlayable()) return;
  firing = true;
  const st = G.player.weapons[G.player.cur];
  const w = st ? defOf(st.id) : null;
  if (w && !w.auto) tryFire(G.player);
}

function touchFireUp() {
  /* releasing the trigger is what throws a grenade — same rule as the mouse */
  if (firing && G.state === 'playing' && G.player && G.player.alive) {
    const st = G.player.weapons[G.player.cur];
    if (st && st.id === 'grenade') throwGrenade(G.player);
  }
  firing = false;
}

function touchJump() {
  const p = G.player;
  if (!p || !p.alive || G.state !== 'playing') return;
  if (!p.onGround) return;
  p.vel.y = CFG.player.jump;
  p.onGround = false;
  if (G.tutorial.active) G.tutorial.jumps++;
}

function touchCrate() {
  if (!touchPlayable()) return;
  if (G.nearChest) takeChest(G.nearChest, G.player);
}

function touchScore() {
  TOUCH.scoreOn = !TOUCH.scoreOn;
  showScoreboard(TOUCH.scoreOn);
  const el = $('tScore');
  if (el) el.classList.toggle('on', TOUCH.scoreOn);
}

function touchPause() {
  if (G.state !== 'playing') return;
  /* do not leave a direction latched when the overlay takes over */
  keys['w'] = keys['a'] = keys['s'] = keys['d'] = false;
  keys['shift'] = false;
  firing = false;
  pauseGame();
}

function bindTouchButtons() {
  const tap = (id, fn) => {
    const el = $(id);
    if (!el) return;
    let pid = null;
    el.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      pid = e.pointerId;
      el.classList.add('down');
      if (fn) fn();
    });
    const end = e => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      el.classList.remove('down');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    window.addEventListener('pointerup', end);
  };

  /* fire is the one hold: automatic weapons and the crossbow both need it */
  const fire = $('tFire');
  if (fire) {
    let pid = null;
    fire.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      pid = e.pointerId;
      fire.classList.add('down');
      touchFireDown();
    });
    const end = e => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      fire.classList.remove('down');
      touchFireUp();
    };
    fire.addEventListener('pointerup', end);
    fire.addEventListener('pointercancel', end);
    window.addEventListener('pointerup', end);
  }

  tap('tJump', touchJump);
  tap('tReload', () => { if (touchPlayable()) startReload(G.player); });
  tap('tAim', () => { if (touchPlayable()) toggleAim(); });
  tap('tBreath', () => { if (touchPlayable()) toggleBreath(); });
  tap('tCrate', touchCrate);
  tap('tSwap', () => { if (touchPlayable()) cycleWeapon(1); });
  tap('tZoom', () => { if (touchPlayable()) cycleZoom(1); });
  tap('tScore', touchScore);
  tap('tPause', touchPause);
}

/* ------------------------------------------------------------
   PER-FRAME STATE (called from updateHUD)
   ------------------------------------------------------------ */
function touchTick() {
  if (!TOUCH.on) return;
  const p = G.player;
  const live = touchPlayable();
  const ui = $('touchUI');
  if (ui) ui.classList.toggle('dead', !live);

  const st = p ? p.weapons[p.cur] : null;
  const w = st ? defOf(st.id) : null;
  const scoped = !!(w && w.scope);

  const aim = $('tAim');
  if (aim) aim.classList.toggle('on', !!VM.adsOn);
  const br = $('tBreath');
  if (br) {
    br.classList.toggle('hide', !scoped);
    br.classList.toggle('on', !!VM.holdBreath && !!p && p.stamina > 0);
  }
  const zoom = $('tZoom');
  if (zoom) zoom.classList.toggle('hide', !scoped);
  const crate = $('tCrate');
  if (crate) crate.classList.toggle('ready', !!G.nearChest && live);
  const reload = $('tReload');
  if (reload) reload.classList.toggle('warn', !!p && p.reloadT <= 0 && st && st.mag === 0 && !st.item);
}
