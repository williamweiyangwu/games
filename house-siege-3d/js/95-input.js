/* ============================================================
   95-input.js
   Keyboard, mouse and pointer lock
   ============================================================ */
'use strict';

/* ------------------------------------------------------------
   INPUT
   ------------------------------------------------------------ */
let firing = false, hadLock = false;
/* how many mousemove events to ignore right after the pointer is captured */
let lockSettle = 0;
const SENS_BASE = 0.0022;

function initInput() {
  window.addEventListener('keydown', e => {
    const k = e.key.toLowerCase();
    if (k === 'tab') e.preventDefault();
    keys[k] = true;

    /* F3 works in every state: it is the diagnostic you reach for when the
       game itself is the thing that is misbehaving. */
    if (k === 'f3') { e.preventDefault(); perfToggle(); return; }

    if (k === 'escape') {
      /* In a room ESC opens the leave panel and leaves the match running; the
         same key closes it again, so the toggle has to live here. */
      const pEl = $('pause');
      if (G.state === 'paused') resumeGame();
      else if (pEl && pEl.classList.contains('online') && pEl.classList.contains('show')) closeOnlineMenu();
      else if (G.state === 'playing') pauseGame();
      return;
    }
    if (G.state !== 'playing' || !G.player || !G.player.alive) return;

    if (k === 'r') startReload(G.player);
    if (k === 'e') toggleAim();
    /* Q toggles the breath hold: one press steadies the lens, the next lets go.
       Ignore auto-repeat, otherwise holding the key down would flip it every
       frame. Leaving the scope, pausing, death and window blur still clear it. */
    if (k === 'q' && !e.repeat) toggleBreath();
    /* step the AWP through 2x / 4x / 8x (no-op for every other weapon) */
    if (k === 'z') cycleZoom(1);
    if (k === '1' || k === '2' || k === '3' || k === '4' || k === '5') selectSlot(parseInt(k, 10) - 1);
    if (k === ' ' && G.tutorial.active && G.player.onGround) G.tutorial.jumps++;
    if (k === 'tab') showScoreboard(true);
  });

  window.addEventListener('keyup', e => {
    const k = e.key.toLowerCase();
    keys[k] = false;
    if (k === 'tab') showScoreboard(false);
  });

  renderer.domElement.addEventListener('mousedown', e => {
    if (TOUCH.on) return;                 // the touch layer owns the screen
    if (G.state !== 'playing') return;
    if (!document.pointerLockElement) requestLock();
    if (e.button === 0) {
      if (!G.player || !G.player.alive) return;
      firing = true;
      const st = G.player.weapons[G.player.cur];
      const w = st ? defOf(st.id) : null;
      if (w && !w.auto) tryFire(G.player);
    }
    /* ---- RMB: open a crate when one is in reach ----
       The contextmenu listener below already suppresses the browser's
       right-click menu, so this is a clean dedicated interaction button. */
    if (e.button === 2) {
      if (!G.player || !G.player.alive) return;
      if (G.nearChest) { takeChest(G.nearChest, G.player); return; }
    }
  });

  /* ---- MOUSE WHEEL: cycle the bag ------------------------------------
     Bound to the WINDOW so the wheel works whether or not the pointer is
     locked. deltaY > 0 = scroll down = next slot; deltaY < 0 = previous.
     The sign guard means a single notch always advances exactly one slot.

     The wheel is weapons and nothing else — scoped or not. Magnification is
     the Z key's job alone, so a notch while you are lining up a shot can
     never move the ring under you. */
  window.addEventListener('wheel', e => {
    if (TOUCH.on) return;
    if (G.state !== 'playing') return;
    if (!G.player || !G.player.alive) return;
    e.preventDefault();
    const before = G.player.cur;
    if (e.deltaY > 0) cycleWeapon(1);
    else if (e.deltaY < 0) cycleWeapon(-1);
    if (G.player.cur !== before && G.tutorial.active) G.tutorial.wheels++;
  }, { passive: false });

  /* ---- MIDDLE MOUSE BUTTON: cycle the bag -------------------------------
     Bound to the WINDOW, not the canvas: a middle click that lands on any
     element other than the canvas (or that a browser delivers while the
     pointer is locked) still has to change weapon. The number keys are
     untouched. `preventDefault` stops the browser starting an autoscroll. */
  let midDown = 0, midAux = 0;
  window.addEventListener('mousedown', e => {
    if (TOUCH.on) return;
    if (e.button !== 1) return;
    midDown++;
    e.preventDefault();
    if (G.state === 'playing') cycleWeapon(1);
  });
  /* A normal middle click fires mousedown AND auxclick, so counting both and
     only acting on the extra ones means a setup that reports the button as
     auxclick alone still cycles — and a normal click never cycles twice. */
  window.addEventListener('auxclick', e => {
    if (TOUCH.on) return;
    if (e.button !== 1) return;
    e.preventDefault();
    midAux++;
    if (midAux > midDown) { midAux = midDown; if (G.state === 'playing') cycleWeapon(1); }
  });
  window.addEventListener('mouseup', e => {
    if (e.button !== 0) return;
    /* releasing the trigger is what actually throws a grenade */
    if (firing && G.state === 'playing' && G.player && G.player.alive) {
      const st = G.player.weapons[G.player.cur];
      if (st && st.id === 'grenade') throwGrenade(G.player);
    }
    firing = false;
  });

  document.addEventListener('mousemove', e => {
    if (TOUCH.on) return;                 // drag-to-look lives in 92-touch.js
    if (G.state !== 'playing' || !G.player) return;
    if (!G.player.alive) return;               // the bystander camera owns the view
    if (!document.pointerLockElement && !e.buttons) return;
    /* The first events after the pointer is captured carry the whole distance
       the cursor travelled since it was last free, and some touchpad drivers
       emit a single huge delta on a palm touch. Either one whips the view to a
       random angle, which reads as "the camera keeps snapping". A hand cannot
       travel a third of a turn inside one 16 ms event, so anything bigger is
       an artefact: swallow it instead of turning. */
    if (lockSettle > 0) { lockSettle--; return; }
    let mx = e.movementX || 0, my = e.movementY || 0;
    const CAP = 300;                            // ~38 deg at default sensitivity
    if (mx > CAP) mx = CAP; else if (mx < -CAP) mx = -CAP;
    if (my > CAP) my = CAP; else if (my < -CAP) my = -CAP;
    /* aiming slows the turn; a scoped sniper slows it much further so the
       lens can actually be held on a target. The scoped figure scales with
       the magnification ring: angular sensitivity follows 1/zoom, so 8x is
       four times finer than 2x rather than merely "slower". */
    const st = G.player.weapons[G.player.cur];
    const cw = st ? defOf(st.id) : null;
    const adsK = VM.ads || 0;
    const slow = (cw && cw.scope)
      ? 1 - Math.min(0.55, 1.04 / currentZoom())
      : 0.45;
    const s = SENS_BASE * G.sensitivity * (1 - slow * adsK);
    G.player.yaw -= mx * s;
    G.player.pitch = clamp(G.player.pitch - my * s, -1.35, 1.35);
  });

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) {
      hadLock = true;
      lockSettle = 2;              // drop the acquisition jump, see mousemove
    } else if (hadLock && G.state === 'playing') { hadLock = false; pauseGame(); }
  });
  /* A refusal (no gesture, or the ~1 s cooldown after ESC) is not fatal: the
     hint asks for a click and the next mousedown takes the mouse back. */
  document.addEventListener('pointerlockerror', () => {
    if (G.state === 'playing') lockWait = 1;
  });

  renderer.domElement.addEventListener('click', () => {
    if (TOUCH.on) return;
    if (G.state === 'playing' && !document.pointerLockElement) requestLock();
  });

  window.addEventListener('blur', () => {
    firing = false; VM.adsOn = false; VM.holdBreath = false;
    for (const k in keys) keys[k] = false;
  });
  window.addEventListener('contextmenu', e => e.preventDefault());
}

/* Shared by the E/Q keys and by the touch buttons, so both paths stay in sync
   about the sound cue and the exact toggle rule. */
function toggleAim() {
  VM.adsOn = !VM.adsOn;
  Snd.tone(VM.adsOn ? 520 : 380, VM.adsOn ? 520 : 380, 0.04, 0.05, 'square');
}

function toggleBreath() {
  VM.holdBreath = !VM.holdBreath;
  Snd.tone(VM.holdBreath ? 660 : 440, VM.holdBreath ? 660 : 440, 0.04, 0.05, 'square');
}

function requestLock() {
  if (TOUCH.on) return;                   // there is no mouse to capture
  if (!renderer.domElement.requestPointerLock) return;
  try {
    /* Newer browsers return a promise and reject it when the document is not
       focused (an automated click, or a fast double-click during a transition).
       An unhandled rejection there surfaces as a console error, so swallow it —
       aiming still works while the pointer is over the canvas. */
    const r = renderer.domElement.requestPointerLock();
    if (r && typeof r.catch === 'function') r.catch(() => {});
  } catch (e) { /* drag fallback */ }
}

/* Browsers refuse to re-capture the pointer for about a second after ESC, so a
   resume can drop you into a live match with a free cursor: the keys move you,
   the view will not turn, and nothing on screen explains why. Rather than trust
   the request, watch the actual lock state and say what to do. Any click on the
   arena already re-requests it (see mousedown below). */
let lockWait = 0;
function syncLockHint(dt) {
  const el = $('lockHint');
  if (!el) return;
  if (TOUCH.on) {
    lockWait = 0;
    if (el.classList.contains('show')) el.classList.remove('show');
    return;
  }
  if (G.state !== 'playing' || document.pointerLockElement) {
    lockWait = 0;
    if (el.classList.contains('show')) el.classList.remove('show');
    return;
  }
  lockWait += Math.min(0.5, dt);          // a tab-switch stall is not a second
  const on = lockWait > 0.7;              // do not blink during a normal capture
  if (on !== el.classList.contains('show')) el.classList.toggle('show', on);
}

/* ------------------------------------------------------------
   WEAPON SELECTION — number keys, or middle click to cycle
   ------------------------------------------------------------ */
function selectSlot(i) {
  const p = G.player;
  if (!p || !p.alive || !p.weapons[i]) return;
  if (p.cur === i) return;
  p.cur = i; p.reloadT = 0; p.drawT = 0;
  Snd.tone(700, 700, 0.03, 0.06, 'square');
}

/* middle mouse button or mouse wheel: step to the next occupied slot.
   `dir` is +1 (forward/down) or -1 (backward/up); defaults to +1. */
function cycleWeapon(dir) {
  const p = G.player;
  if (!p || !p.alive || !p.weapons.length) return;
  dir = dir || 1;
  const step = dir > 0 ? 1 : p.weapons.length - 1;
  for (let n = 1; n <= p.weapons.length; n++) {
    const j = (p.cur + step * n) % p.weapons.length;
    if (p.weapons[j]) { selectSlot(j); return; }
  }
}

function showScoreboard(on) {
  if (on && G.state === 'playing') {
    const rows = a => '<div class="sb-row"><span class="sb-n">' + (a.isPlayer ? 'YOU' : a.name) + '</span>' +
      '<span class="sb-k">' + a.kills + '</span><span class="sb-d">' + a.deaths + '</span>' +
      '<span class="sb-hp">' + (a.alive ? Math.ceil(a.hp) : '—') + '</span></div>';
    const head = '<div class="sb-row head"><span class="sb-n">OPERATOR</span><span class="sb-k">K</span><span class="sb-d">D</span><span class="sb-hp">HP</span></div>';
    /* the player must appear on whichever side they picked — the blue list
       used to be built from G.bots alone, so choosing BLUE made you vanish
       from your own scoreboard */
    const all = G.bots.concat(remoteActors(), [G.player]);
    const red = all.filter(a => a.team === 'red');
    const blue = all.filter(a => a.team === 'blue');
    const md = modeDef(G.mode);
    const diff = DIFF[G.diff] || DIFF.normal;
    $('scoreboard').innerHTML = '<div class="sb-title">' + md.name + ' · ' + diff.label + '</div>' +
      '<div class="sb-team"><div class="sb-tname red">RED</div>' + head + red.map(rows).join('') + '</div>' +
      '<div class="sb-team"><div class="sb-tname blue">BLUE</div>' + head + blue.map(rows).join('') + '</div>';
    $('scoreboard').classList.add('show');
  } else {
    $('scoreboard').classList.remove('show');
  }
}

