/* WHISTLE — referee controller, camera, input, game loop */
window.REF = window.REF || {};

(function () {
  var U = REF.U;
  var D = REF.DATA;
  var keys = {};
  var dragging = false;
  var lastX = 0, lastY = 0;
  var raycaster = null;
  var pointerNDC = null;
  var clockLast = 0;

  /* ---------------------------------------------------------- pointer lock */
  REF.Pointer = (function () {
    var locked = false;

    function dom() { return REF.Engine.renderer && REF.Engine.renderer.domElement; }

    var api = {
      supported: typeof document !== 'undefined' && 'pointerLockElement' in document,

      lock: function () {
        /* a touchscreen has no mouse to capture */
        if (REF.Touch && REF.Touch.on) return;
        var d = dom();
        if (!d || !api.supported) return;
        if (document.pointerLockElement === d) return;
        if (REF.UI && REF.UI.currentScreen()) return;
        if (REF.Game.paused || !REF.Game.match || REF.Game.match.ended) return;
        /* while play is stopped the cursor stays free so you can paint */
        if (REF.Game.match.frozen) return;
        /* a call is on the screen: the cursor belongs to the buttons */
        if (REF.Game.match.decision) return;
        /* a replay owns the camera and the mouse stays on the monitor */
        if (REF.Game.match.replay) return;
        try {
          var req = d.requestPointerLock();
          /* newer browsers return a promise that rejects without a gesture */
          if (req && req.catch) req.catch(function () { });
        } catch (e) { }
      },

      unlock: function () {
        if (document.pointerLockElement) {
          try { document.exitPointerLock(); } catch (e) { }
        }
      },

      isLocked: function () { return locked; },

      refresh: function () {
        var h = document.getElementById('lockhint');
        if (!h) return;
        if (REF.Touch && REF.Touch.on) { h.classList.remove('on'); return; }
        var on = !locked && !!REF.Game.match && !REF.Game.match.ended &&
          !REF.Game.match.frozen && !REF.Game.match.decision && !REF.Game.match.replay &&
          !REF.Game.paused && !REF.UI.currentScreen() && !REF.UI.isDialogueOpen();
        h.classList.toggle('on', on);
      }
    };

    document.addEventListener('pointerlockchange', function () {
      var d = dom();
      locked = !!d && document.pointerLockElement === d;
      document.body.classList.toggle('locked', locked);
      api.refresh();
    });
    document.addEventListener('pointerlockerror', function () {
      locked = false;
      api.failed = true;
      document.body.classList.remove('locked');
      api.refresh();
    });

    return api;
  })();

  /* ------------------------------------------------------------ touchscreen */
  /* On a phone the mouse lock does not exist, so the same verbs are mapped to
     thumbs: a stick walks, a drag looks, and the buttons do what the keys do.
     `?touch=1` forces the mode (handy for testing on a desktop). */
  REF.Touch = (function () {
    var search = (typeof location !== 'undefined' && location.search) || '';
    var forced = /(?:^|[?&])touch=1/.test(search) ? true
      : (/(?:^|[?&])touch=0/.test(search) ? false : null);
    var coarse = false;
    try { coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { }
    var on = forced !== null ? forced
      : (('ontouchstart' in window) || (navigator.maxTouchPoints > 0 && coarse));

    var api = {
      on: on,
      move: { x: 0, y: 0 },   /* x = strafe, y = forward, each -1..1 */
      run: false,
      tap: null,              /* wired in boot: tap(x, y) */

      active: function () {
        return on && !!REF.Game.match && !REF.Game.paused &&
          !REF.UI.currentScreen() && !REF.Game.match.ended &&
          !REF.Game.match.decision && !REF.Game.match.replay;
      },

      sprinting: function () {
        if (!on) return false;
        var m = Math.sqrt(api.move.x * api.move.x + api.move.y * api.move.y);
        return api.run || m > 0.92;
      },

      /* show the thumbs only while the ball is actually in front of you */
      sync: function () {
        if (!on) return;
        var el = document.getElementById('touch');
        if (!el) return;
        var m = REF.Game.match;
        var live = !!m && !m.ended && !REF.Game.paused && !REF.UI.currentScreen() &&
          !m.decision && !m.replay;
        el.classList.toggle('on', live);
        if (!live) {
          api.move.x = 0;
          api.move.y = 0;
        }
      },

      init: function () {
        if (!on) return;
        document.body.classList.add('touch');
        bindStick();
        bindButtons();
        bindLook();
      }
    };

    if (!on) return api;

    var joy = null, knob = null, joyId = null;

    function bindStick() {
      joy = document.getElementById('joy');
      knob = document.getElementById('joy-knob');
      if (!joy) return;

      function place(e) {
        var r = joy.getBoundingClientRect();
        var lim = r.width * 0.30;
        if (lim < 8) lim = 44;
        var dx = e.clientX - (r.left + r.width / 2);
        var dy = e.clientY - (r.top + r.height / 2);
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d > lim) { dx = dx / d * lim; dy = dy / d * lim; }
        if (knob) knob.style.transform = 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)';
        api.move.x = dx / lim;
        api.move.y = -dy / lim;
      }

      function release() {
        joyId = null;
        api.move.x = 0;
        api.move.y = 0;
        if (knob) knob.style.transform = '';
      }

      joy.addEventListener('pointerdown', function (e) {
        if (joyId !== null) return;
        e.preventDefault();
        e.stopPropagation();
        REF.Audio.resume();
        joyId = e.pointerId;
        try { joy.setPointerCapture(joyId); } catch (err) { }
        place(e);
      });
      joy.addEventListener('pointermove', function (e) {
        if (e.pointerId !== joyId) return;
        e.preventDefault();
        place(e);
      });
      joy.addEventListener('pointerup', function (e) { if (e.pointerId === joyId) release(); });
      joy.addEventListener('pointercancel', function (e) { if (e.pointerId === joyId) release(); });
      joy.addEventListener('lostpointercapture', function (e) { if (e.pointerId === joyId) release(); });
    }

    function bindButtons() {
      function btn(id, fn) {
        var b = document.getElementById(id);
        if (!b) return;
        b.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          e.stopPropagation();
          REF.Audio.resume();
          b.classList.add('dn');
          fn(b);
        });
        function up() { b.classList.remove('dn'); }
        b.addEventListener('pointerup', up);
        b.addEventListener('pointercancel', up);
        b.addEventListener('pointerleave', up);
      }

      btn('t-whistle', function () { REF.Ref.doWhistle(); });
      btn('t-jump', function () { REF.Ref.jump(); });
      btn('t-pause', function () { REF.Game.pause(); });
      btn('t-tools', function () {
        var open = !document.getElementById('toolbox').classList.contains('on');
        REF.UI.openToolbox(open);
      });
      btn('t-var', function () { REF.Game.varReview(); });
      btn('t-talk', function () {
        var p = REF.Game.nearPlayer();
        if (p) REF.Game.talk(p);
        else REF.UI.flash('No player close enough to talk to');
      });
      btn('t-run', function (b) {
        api.run = !api.run;
        b.classList.toggle('on', api.run);
      });
    }

    function bindLook() {
      var dom = REF.Engine.renderer && REF.Engine.renderer.domElement;
      if (!dom) return;
      var id = null, lx = 0, ly = 0, moved = 0, t0 = 0, sx = 0, sy = 0;

      dom.addEventListener('pointerdown', function (e) {
        if (e.pointerType !== 'touch' || id !== null) return;
        if (REF.UI.currentScreen() || REF.Game.paused || REF.UI.decisionOpen()) return;
        if (!REF.Game.match || REF.Game.match.replay) return;
        REF.Audio.resume();
        id = e.pointerId;
        lx = sx = e.clientX;
        ly = sy = e.clientY;
        moved = 0;
        t0 = performance.now();
        try { dom.setPointerCapture(id); } catch (err) { }
      });

      dom.addEventListener('pointermove', function (e) {
        if (e.pointerId !== id) return;
        var dx = e.clientX - lx;
        var dy = e.clientY - ly;
        lx = e.clientX;
        ly = e.clientY;
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved < 8) return;
        REF.Game.cam.yaw -= dx * 0.005;
        REF.Game.cam.pitch = U.clamp(REF.Game.cam.pitch + dy * 0.004, 0.04, 1.15);
        REF.Game.cam.dragT = 1.6;
      });

      function end(e) {
        if (e.pointerId !== id) return;
        id = null;
        if (moved < 12 && performance.now() - t0 < 400 && api.tap) api.tap(sx, sy);
      }
      dom.addEventListener('pointerup', end);
      dom.addEventListener('pointercancel', end);
      dom.addEventListener('lostpointercapture', end);
    }

    return api;
  })();

  /* ---------------------------------------------------------- the referee */
  REF.Ref = {
    ch: null,
    pos: new THREE.Vector3(0, 0, 12),
    vel: new THREE.Vector3(),
    facing: Math.PI,
    y: 0,
    vy: 0,
    onGround: true,
    stamina: 100,
    sprinting: false,
    state: 'idle',
    stateT: 0,
    staminaDelay: 0,
    stepPhase: 0,

    build: function (scene) {
      if (this.ch) scene.remove(this.ch.group);
      this.ch = REF.Actors.create({
        shirt: '#2b2f3a', shirt2: null, shorts: '#1b1e26', socks: '#2b2f3a',
        skin: '#e8bb96', hair: '#1a1410', ref: true
      });
      this.ch.group.position.copy(this.pos);
      this.ch.group.rotation.y = this.facing;
      scene.add(this.ch.group);
    },

    /* in first person the whistle and the hand holding it are the only part
       of you the camera sees, so the sleeve carries the equipped kit */
    buildView: function () {
      var camera = REF.Engine.camera;
      if (!camera || this.vm) return;
      REF.Engine.scene.add(camera);

      var g = new THREE.Group();

      var skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a37a, roughness: 0.78, metalness: 0.02 });
      var skinShade = new THREE.MeshStandardMaterial({ color: 0xbf8861, roughness: 0.82, metalness: 0.02 });
      var nailMat = new THREE.MeshStandardMaterial({ color: 0xeccbb0, roughness: 0.6, metalness: 0.02 });
      var metal = new THREE.MeshStandardMaterial({
        color: 0xd2d9e6, roughness: 0.28, metalness: 0.6,
        emissive: 0x252a3a, emissiveIntensity: 0.6
      });
      var trim = new THREE.MeshStandardMaterial({
        color: 0x8892a6, roughness: 0.4, metalness: 0.55
      });
      var cuffMat = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.88, metalness: 0.02 });
      this.vmMat = cuffMat;
      this.vmMetal = metal;
      this.vmTrim = trim;

      function block(w, h, d, m, x, y, z) {
        var b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
        b.position.set(x, y, z);
        return b;
      }
      /* a limb between two points, so the arm is never at a silly angle */
      function limb(a, b, r, m) {
        var av = new THREE.Vector3(a[0], a[1], a[2]);
        var bv = new THREE.Vector3(b[0], b[1], b[2]);
        var dir = new THREE.Vector3().subVectors(bv, av);
        var len = dir.length();
        var mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.9, len, 9), m);
        mesh.position.copy(av).add(bv).multiplyScalar(0.5);
        mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
        return mesh;
      }

      /* ---- forearm: wrist up at the hand, elbow off the bottom right ---- */
      var wristP = [0.0, 0.0, 0.0];
      var elbowP = [0.115, -0.34, 0.30];
      g.add(limb(wristP, elbowP, 0.037, skinMat));
      g.add(limb([0.028, -0.09, 0.075], elbowP, 0.046, cuffMat));
      g.add(block(0.096, 0.03, 0.096, cuffMat, 0.036, -0.11, 0.092));

      /* ---- the fist ---- */
      var hand = new THREE.Group();
      hand.position.set(0, 0, 0);
      g.add(hand);

      hand.add(block(0.088, 0.098, 0.078, skinMat, 0.012, 0.052, 0.004));
      hand.add(block(0.078, 0.05, 0.07, skinShade, 0.024, 0.098, 0.01));

      /* four fingers behind the barrel, knuckles toward the camera */
      for (var fi = 0; fi < 4; fi++) {
        var fx = -0.028 + fi * 0.031;
        var seg = new THREE.Group();
        seg.position.set(fx, 0.096, 0.03);
        seg.rotation.x = 0.45;
        seg.add(block(0.026, 0.062, 0.026, skinMat, 0, 0.028, 0));
        seg.add(block(0.024, 0.024, 0.028, skinMat, 0, 0.06, 0.01));
        seg.add(block(0.019, 0.012, 0.019, nailMat, 0, 0.068, 0.024));
        hand.add(seg);
      }

      /* thumb coming over the near side */
      var thumb = new THREE.Group();
      thumb.position.set(0.062, 0.072, 0.062);
      thumb.rotation.set(-0.3, 0, 0.55);
      thumb.add(block(0.028, 0.062, 0.028, skinMat, 0, 0.03, 0));
      thumb.add(block(0.025, 0.024, 0.025, nailMat, 0, 0.062, 0.004));
      hand.add(thumb);

      /* ---- the whistle: barrel along x, mouthpiece pointing left ---- */
      var whistle = new THREE.Group();
      whistle.position.set(-0.004, 0.104, 0.076);
      whistle.rotation.set(0, 0, 0.04);
      hand.add(whistle);

      /* the barrel */
      whistle.add(block(0.082, 0.036, 0.042, metal, 0.006, 0, 0));
      /* the air slot along the top */
      whistle.add(block(0.04, 0.006, 0.014, trim, -0.004, 0.019, 0));
      /* the flat mouthpiece tube at the left */
      whistle.add(block(0.04, 0.016, 0.028, metal, -0.056, -0.008, 0));
      whistle.add(block(0.012, 0.011, 0.032, trim, -0.078, -0.008, 0));
      /* the domed chamber on top — the bit that makes it a whistle */
      var chamber = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.034, 16), trim);
      chamber.rotation.x = Math.PI / 2;
      chamber.position.set(0.012, 0.032, 0);
      whistle.add(chamber);
      var dome = new THREE.Mesh(new THREE.SphereGeometry(0.024, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), trim);
      dome.rotation.x = Math.PI / 2;
      dome.position.set(0.012, 0.032, 0.017);
      whistle.add(dome);

      var ring = new THREE.Mesh(new THREE.TorusGeometry(0.014, 0.0034, 8, 16), trim);
      ring.position.set(0.056, 0.006, 0);
      ring.rotation.y = Math.PI / 2;
      whistle.add(ring);

      var cord = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.0028, 6, 22), trim);
      cord.position.set(0.074, -0.004, 0.012);
      cord.rotation.set(0.2, 1.25, 0.2);
      whistle.add(cord);
      this.vmWhistle = whistle;

      /* a soft lamp so the hand reads against a night stadium */
      var lamp = new THREE.PointLight(0xfff2dd, 0.35, 2.4);
      lamp.position.set(0.18, 0.06, 0.02);
      camera.add(lamp);

      g.position.set(0.19, -0.175, -0.48);
      g.rotation.set(0.06, -0.28, 0.06);
      g.scale.set(0.66, 0.66, 0.66);
      g.visible = false;
      camera.add(g);
      this.vm = g;
      this.applySkin();
    },

    applySkin: function () {
      var skin = REF.Save.data.skin || 'classic';
      var kit = D.SKINS[0];
      for (var i = 0; i < D.SKINS.length; i++) if (D.SKINS[i].id === skin) kit = D.SKINS[i];
      if (this.vmMetal) this.vmMetal.color.set(kit.body || '#d2d9e6');
      if (this.vmTrim) this.vmTrim.color.set(kit.trim || '#8892a6');
      if (this.vmMat) this.vmMat.color.set('#2b2f3a');
    },

    reset: function () {
      this.pos.set(0, 0, 14);
      this.vel.set(0, 0, 0);
      this.facing = Math.PI;
      this.y = 0; this.vy = 0; this.onGround = true;
      this.stamina = 100;
      this.state = 'idle';
      this.stateT = 0;
      if (this.ch) {
        this.ch.group.position.copy(this.pos);
        this.ch.group.rotation.y = this.facing;
        this.ch.parts.cardY.visible = false;
        this.ch.parts.cardR.visible = false;
        this.ch.parts.whistle.visible = false;
      }
    },

    update: function (dt) {
      if (this.stateT > 0) {
        this.stateT -= dt;
        if (this.stateT <= 0) {
          this.state = 'idle';
          if (this.ch) {
            this.ch.parts.cardY.visible = false;
            this.ch.parts.cardR.visible = false;
            this.ch.parts.whistle.visible = false;
          }
        }
      }

      var cam = REF.Game.cam;
      var fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
      var rx = -fz, rz = fx;

      var ix = 0, iz = 0;
      if (keys['w'] || keys['arrowup']) iz += 1;
      if (keys['s'] || keys['arrowdown']) iz -= 1;
      if (keys['d'] || keys['arrowright']) ix += 1;
      if (keys['a'] || keys['arrowleft']) ix -= 1;

      /* the thumb stick is analog: it overrides the keys and keeps its push */
      var throttle = 1;
      if (REF.Touch && REF.Touch.active() && (REF.Touch.move.x || REF.Touch.move.y)) {
        ix = REF.Touch.move.x;
        iz = REF.Touch.move.y;
        throttle = Math.min(1, Math.sqrt(ix * ix + iz * iz));
      }

      var mx = fx * iz + rx * ix;
      var mz = fz * iz + rz * ix;
      var mag = Math.sqrt(mx * mx + mz * mz);
      if (mag > 0.001) { mx /= mag; mz /= mag; }

      var wantSprint = ((keys['shift'] === true) || (REF.Touch && REF.Touch.on && REF.Touch.sprinting())) &&
        mag > 0.1 && this.stamina > 1;
      this.sprinting = wantSprint;

      var baseSpeed = wantSprint ? 6.9 : 3.4;
      var accel = this.onGround ? 11 : 3;
      var tvx = mx * baseSpeed * throttle;
      var tvz = mz * baseSpeed * throttle;

      this.vel.x = U.damp(this.vel.x, tvx, accel, dt);
      this.vel.z = U.damp(this.vel.z, tvz, accel, dt);

      this.pos.x += this.vel.x * dt;
      this.pos.z += this.vel.z * dt;

      if (wantSprint) {
        this.stamina = Math.max(0, this.stamina - 17 * dt);
        this.staminaDelay = 0.9;
        REF.Game.tutMark('sprint');
      } else {
        if (this.staminaDelay > 0) this.staminaDelay -= dt;
        else this.stamina = Math.min(100, this.stamina + 13 * dt);
      }

      var speed = Math.sqrt(this.vel.x * this.vel.x + this.vel.z * this.vel.z);
      this.stepPhase += dt * (2.2 + speed * 2.4);
      if (speed > 0.4) {
        this.facing = U.angleDamp(this.facing, Math.atan2(this.vel.x, this.vel.z), 11, dt);
        REF.Game.tutMove(speed * dt);
      }

      /* jump */
      if (!this.onGround) {
        this.vy -= 17 * dt;
        this.y += this.vy * dt;
        if (this.y <= 0) { this.y = 0; this.vy = 0; this.onGround = true; }
      }

      /* keep inside the stadium */
      this.pos.x = U.clamp(this.pos.x, -60, 60);
      this.pos.z = U.clamp(this.pos.z, -42, 42);

      /* bump into players */
      if (REF.Game.match) {
        var ps = REF.Game.match.players;
        for (var i = 0; i < ps.length; i++) {
          var p = ps[i];
          if (!p.active) continue;
          var dx = this.pos.x - p.pos.x;
          var dz = this.pos.z - p.pos.z;
          var d = Math.sqrt(dx * dx + dz * dz);
          if (d < 0.62 && d > 0.0001) {
            var push = (0.62 - d);
            this.pos.x += (dx / d) * push;
            this.pos.z += (dz / d) * push;
          }
        }
      }

      if (this.ch) {
        this.ch.group.position.set(this.pos.x, 0, this.pos.z);
        this.ch.group.rotation.y = this.facing;
        this.ch.animSpeed = speed;
        this.ch.extraY = this.y;
        /* first person: you are inside his head, so his body is not drawn */
        this.ch.group.visible = !REF.Game.cam.fp;
        if (this.stateT > 0) {
          this.ch.state = this.state;
          this.ch.animSpeed = Math.min(speed, 1.5);
        } else if (!this.onGround) {
          this.ch.state = 'jump';
        } else {
          this.ch.state = speed > 0.7 ? 'run' : 'idle';
        }
      }

      if (this.vm) {
        this.vm.visible = !!REF.Game.cam.fp;
        var blowing = this.state === 'whistle';
        var bob = Math.sin(this.stepPhase) * 0.007 * Math.min(1, speed / 4);
        var sway = Math.cos(this.stepPhase * 0.5) * 0.004 * Math.min(1, speed / 4);
        var tx = (blowing ? 0.075 : 0.19) + sway;
        var ty = (blowing ? -0.075 : -0.19) + bob;
        var tz = blowing ? -0.40 : -0.50;
        this.vm.position.x = U.damp(this.vm.position.x, tx, 15, dt);
        this.vm.position.y = U.damp(this.vm.position.y, ty, 15, dt);
        this.vm.position.z = U.damp(this.vm.position.z, tz, 15, dt);
        this.vm.rotation.x = U.damp(this.vm.rotation.x, blowing ? 0.02 : 0.1, 12, dt);
        this.vm.rotation.y = U.damp(this.vm.rotation.y, blowing ? -0.18 : -0.42, 12, dt);
        this.vm.rotation.z = U.damp(this.vm.rotation.z, blowing ? 0.02 : 0.06, 12, dt);
      }
    },

    jump: function () {
      if (this.onGround && !REF.Game.paused) {
        this.vy = 5.6;
        this.onGround = false;
        REF.Audio.kick(0.25);
        REF.Game.tutMark('jump');
      }
    },

    doWhistle: function () {
      if (REF.Game.paused || !REF.Game.match) return;
      var m = REF.Game.match;
      if (m.decision || m.replay) return 'busy';

      this.state = 'whistle';
      this.stateT = 0.85;
      if (this.ch) this.ch.parts.whistle.visible = true;

      /* a dead ball: the whistle is what starts it. Everything — kick-off,
         corner, goal kick, throw-in, free kick, penalty — waits for you. */
      if (m.awaiting) {
        REF.Audio.whistle();
        m.stats.whistles++;
        REF.Save.stat('whistles');
        REF.Save.ach('first_whistle');
        REF.Game.tutMark('whistle');
        m.startRestart();
        REF.UI.selectTool(null);
        REF.UI.hideContinue();
        REF.UI.setPrompt('');
        REF.Pointer.lock();
        return 'start';
      }

      if (m.frozen) return 'busy';
      var res = m.whistle();
      REF.Save.ach('first_whistle');
      if (REF.Save.data.stats.whistles >= 50) REF.Save.ach('whistler');
      REF.Game.tutMark('whistle');

      /* the match is stopped now: free the mouse and offer Continue. Blowing
         the whistle is a one-off, so the tool is not left armed — otherwise
         ESC would have to be pressed twice to reach the pause menu. */
      if (res !== 'busy') {
        REF.UI.selectTool(null);
        if (res === 'offside') {
          REF.UI.setPrompt('Offside — free kick set. Blow again to restart');
          return res;
        }
        /* a foul called on the whistle: the four options are the whole
           screen, so no Continue bar behind them */
        if (res === 'foul') return res;
        REF.Pointer.unlock();
        REF.UI.showContinue();
      }
      return res;
    },

    doCard: function (player, type) {
      if (REF.Game.paused || !REF.Game.match) return;
      this.state = 'card';
      this.stateT = 1.5;
      if (this.ch) {
        this.ch.parts.cardY.visible = type === 'yellow';
        this.ch.parts.cardR.visible = type === 'red';
      }
      var res = REF.Game.match.showCard(player, type);
      REF.Game.tutMark('card');
      return res;
    }
  };

  /* --------------------------------------------------------------- camera */
  REF.Game = {
    match: null,
    ballMesh: null,
    paused: false,
    tourResult: false,
    cam: { yaw: 0, pitch: 0.34, dist: 9.5, dragT: 0, fp: true },
    tut: null,
    scene: null,

    startMatch: function (id, opts) {
      opts = opts || {};
      var data = null;
      for (var i = 0; i < D.MATCHES.length; i++) if (D.MATCHES[i].id === id) data = D.MATCHES[i];
      if (!data) data = D.MATCHES[0];
      this.launch(data, opts);
    },

    launch: function (data, opts) {
      opts = opts || {};
      if (this.match) {
        this.match.dispose();
        this.match = null;
      }
      this.paused = false;
      this.tut = opts.tutorial ? { i: 0, moved: 0, steps: [] } : null;
      this.match = new REF.Match(this.scene, data, { ball: this.ballMesh, tutorial: !!opts.tutorial });

      var self = this;
      this.match.on('event', function (e) {
        REF.UI.feed(e.text, e.kind);
        if (e.kind === 'foul') REF.Audio.kick(0.8);
      });
      this.match.on('card', function (c) {
        REF.UI.toast('CARD', (c.type === 'red' ? 'RED — ' : 'YELLOW — ') + c.player.name, 0);
        REF.UI.cardFX(c.type);
      });
      this.match.on('decision', function (d) {
        if (d) REF.UI.showDecision(d);
        else REF.UI.hideDecision();
      });
      this.match.on('replay', function (d) {
        if (d && d.on) REF.UI.showReplay(d);
        else REF.UI.hideReplay();
      });
      this.match.on('replay-angle', function (a) {
        REF.UI.setReplayAngle(a);
      });
      this.match.on('goal', function (g) {
        REF.UI.toast('GOAL', g.scorer ? g.scorer.name : 'Goal', 0);
      });
      this.match.on('offside', function () {
        REF.UI.setPrompt('Assistant has the flag up — blow your whistle');
      });
      this.match.on('fulltime', function (res) {
        self.endMatch(res);
      });

      REF.Ref.reset();
      REF.UI.show(null);
      REF.UI.hideIntro();
      REF.UI.hideDecision();
      REF.UI.hideContinue();
      REF.UI.intro(this.match);
      REF.UI.setPrompt('');

      if (this.tut) this.renderTutorial();
      else document.getElementById('objectives').classList.remove('on');
    },

    applySkin: function () {
      REF.Ref.applySkin();
    },

    startTutorial: function () {
      var data = null;
      for (var i = 0; i < D.MATCHES.length; i++) if (D.MATCHES[i].id === 'f18') data = D.MATCHES[i];
      if (!data) data = D.MATCHES[0];
      this.launch(data, { tutorial: true });
    },

    resume: function () {
      this.paused = false;
      REF.UI.show(null);
      REF.Pointer.lock();
    },

    /* put the ball back in play after a whistle */
    continuePlay: function () {
      if (!this.match) return false;
      var ok = this.match.continuePlay();
      if (ok) {
        REF.UI.hideContinue();
        REF.UI.setPrompt('');
        REF.Pointer.lock();
      }
      return ok;
    },

    /* the referee answers a call: goal / no goal, foul, VAR */
    resolve: function (id) {
      if (!this.match) return;
      var m = this.match;
      var ok = m.resolve(id);
      if (!ok) return;
      if (!m.decision && !m.frozen && !m.awaiting && !REF.UI.currentScreen()) REF.Pointer.lock();
    },

    varReview: function () {
      if (!this.match || this.match.replay) return;
      var r = this.match.varReview();
      if (!r.ok) { REF.UI.flash(r.msg); return; }
      REF.Audio.resume();
    },

    /* ENTER while placing a wall: put the standard one down */
    skipWall: function () {
      if (!this.match || !this.match.wallPlacing) return false;
      var w = this.match.autoWall();
      REF.UI.selectTool(null);
      REF.UI.setPrompt(w ? 'Wall set — blow the whistle to restart' : '');
      return !!w;
    },

    restart: function () {
      if (!this.match) return;
      var data = this.match.data;
      var tutorial = !!this.match.tutorial;
      this.launch(data, { tutorial: tutorial });
    },

    quit: function () {
      if (this.match) {
        this.match.dispose();
        this.match = null;
      }
      this.paused = false;
      REF.UI.show('menu');
      REF.UI.buildMenu();
      document.getElementById('objectives').classList.remove('on');
      REF.UI.setPrompt('');
    },

    pause: function () {
      if (!this.match || this.match.ended) return;
      this.paused = true;
      REF.Pointer.unlock();
      REF.UI.show('pause');
    },

    endMatch: function (res) {
      var m = this.match;
      if (!m) return;
      var pts = 25 + m.stats.yellows * 4 + m.stats.reds * 8 + m.stats.offsides * 3 + m.stats.goals * 2;
      pts = Math.min(pts, 120);

      if (m.data.tournament && REF.Tour) {
        var tour = REF.Tour.record(m);
        m.tourOutcome = tour;
        pts += 40;
        if (tour && tour.done) pts += 200;
        REF.Save.ach('tour_tie');
        if (tour && tour.done) REF.Save.ach('tour_champ');
        this.tourResult = true;
      } else {
        this.tourResult = false;
      }

      REF.Save.addPoints(pts);
      REF.Save.data.history.unshift({
        id: m.data.id, score: m.score.join('-'), date: Date.now()
      });
      REF.Save.data.history = REF.Save.data.history.slice(0, 20);
      REF.Save.save();
      REF.Audio.chime();
      REF.UI.showResult(m, pts);
      if (this.tut) this.finishTutorial();
    },

    talk: function (p) {
      if (!p) return;
      REF.UI.talkTo(p);
      this.tutMark('talk');
    },

    nearPlayer: function () {
      if (!this.match) return null;
      var best = null, bd = 6.5;
      for (var i = 0; i < this.match.players.length; i++) {
        var p = this.match.players[i];
        if (!p.active) continue;
        var d = U.distXZ(p.pos, REF.Ref.pos);
        if (d < bd) { bd = d; best = p; }
      }
      return best;
    },

    /* ---------------------------------------------------------- tutorial */
    renderTutorial: function () {
      var box = document.getElementById('objectives');
      var touch = !!(REF.Touch && REF.Touch.on);
      var STEPS = touch ? [
        ['move', 'Push the left stick to walk'],
        ['sprint', 'Push it all the way to run'],
        ['jump', 'Tap JUMP'],
        ['whistle', 'Tap the WHISTLE'],
        ['toolbox', 'Tap TOOLS'],
        ['card', 'Pick a card, then tap a player'],
        ['talk', 'Tap TALK near a player']
      ] : [
        ['move', 'Move with W A S D'],
        ['sprint', 'Hold SHIFT to sprint'],
        ['jump', 'Press SPACE to jump'],
        ['whistle', 'Blow the whistle — LMB'],
        ['toolbox', 'Open the toolbox — E'],
        ['card', 'Pick a card, then click a player'],
        ['talk', 'Talk to a player — T']
      ];
      box.innerHTML = '';
      var head = document.createElement('div');
      head.className = 'obj-head';
      head.textContent = 'TUTORIAL';
      box.appendChild(head);
      var self = this;
      STEPS.forEach(function (s, i) {
        var row = document.createElement('div');
        row.className = 'obj-row' + (i < self.tut.i ? ' done' : (i === self.tut.i ? ' cur' : ''));
        row.dataset.step = s[0];
        var dot = document.createElement('i');
        dot.textContent = i < self.tut.i ? '✓' : String(i + 1);
        row.appendChild(dot);
        var t = document.createElement('span');
        t.textContent = s[1];
        row.appendChild(t);
        box.appendChild(row);
      });
      box.classList.add('on');
    },

    tutMark: function (id) {
      if (!this.tut) return;
      var order = ['move', 'sprint', 'jump', 'whistle', 'toolbox', 'card', 'talk'];
      if (order[this.tut.i] === id) {
        this.tut.i++;
        this.renderTutorial();
        REF.Audio.chime();
        if (this.tut.i >= order.length) this.finishTutorial();
      }
    },

    tutMove: function (dist) {
      if (!this.tut) return;
      if (this.tut.i === 0) {
        this.tut.moved += dist;
        if (this.tut.moved > 7) this.tutMark('move');
      }
    },

    finishTutorial: function () {
      if (!this.tut || this.tut.done) return;
      this.tut.done = true;
      REF.Save.data.tutorial.done = true;
      REF.Save.unlockSkin('retro');
      REF.Save.save();
      REF.Save.ach('tutorial');
      REF.UI.toast('TUTORIAL COMPLETE', 'Retro Red whistle unlocked', 100);
      document.getElementById('objectives').classList.remove('on');
    }
  };

  /* ----------------------------------------------------------------- input */
  function keyName(e) {
    var k = e.key.toLowerCase();
    if (k === ' ') return 'space';
    if (k === 'escape') return 'escape';
    if (k === 'shift') return 'shift';
    return k;
  }

  function onKeyDown(e) {
    var k = keyName(e);
    if (['w', 'a', 's', 'd', 'space', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(k) >= 0) {
      e.preventDefault();
    }
    keys[k] = true;

    if (k === 'escape') {
      if (REF.UI.isDialogueOpen()) { REF.UI.closeDialogue(); return; }
      if (document.getElementById('book').classList.contains('on')) { REF.UI.closeBook(); return; }
      if (REF.UI.tool()) { REF.UI.selectTool(null); return; }
      if (document.getElementById('toolbox').classList.contains('on')) { REF.UI.openToolbox(false); return; }
      if (REF.UI.currentScreen() === 'pause') { REF.Game.resume(); return; }
      if (!REF.UI.currentScreen()) { REF.Game.pause(); return; }
      if (REF.UI.currentScreen() === 'matches' || REF.UI.currentScreen() === 'skins' || REF.UI.currentScreen() === 'ach') {
        REF.UI.show('menu'); return;
      }
      return;
    }

    /* Enter is the Continue key: it only means anything while play is stopped */
    if (k === 'enter') {
      if (document.getElementById('savebox').classList.contains('on')) return;
      var mm = REF.Game.match;
      if (!mm || mm.decision) return;
      if (mm.wallPlacing) { REF.Game.skipWall(); return; }
      if (mm.frozen) REF.Game.continuePlay();
      return;
    }

    if (REF.UI.currentScreen() || REF.Game.paused || REF.UI.decisionOpen()) return;

    if (k === 'space') { REF.Ref.jump(); }
    else if (k === 'e') {
      var open = !document.getElementById('toolbox').classList.contains('on');
      REF.UI.openToolbox(open);
      if (open) { REF.Audio.click(); REF.Game.tutMark('toolbox'); }
    } else if (k === 't') {
      var p = REF.Game.nearPlayer();
      if (p) REF.Game.talk(p);
      else REF.UI.flash('No player close enough to talk to');
    } else if (k === '1') { REF.UI.selectTool('whistle'); REF.Ref.doWhistle(); }
    else if (k === '2') { REF.UI.selectTool('yellow'); REF.Game.tutMark('toolbox'); }
    else if (k === '3') { REF.UI.selectTool('red'); REF.Game.tutMark('toolbox'); }
    else if (k === '4') { REF.UI.selectTool('paint'); REF.Game.tutMark('toolbox'); }
    else if (k === '5') { REF.UI.selectTool('book'); REF.Game.tutMark('toolbox'); }
    else if (k === '6') { REF.Game.varReview(); }
  }

  function onKeyUp(e) {
    keys[keyName(e)] = false;
  }

  function pickPlayer(clientX, clientY) {
    if (!REF.Game.match) return null;
    if (!raycaster) {
      raycaster = new THREE.Raycaster();
      pointerNDC = new THREE.Vector2();
    }
    pointerNDC.x = (clientX / window.innerWidth) * 2 - 1;
    pointerNDC.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, REF.Engine.camera);

    var groups = [];
    var list = REF.Game.match.players;
    for (var i = 0; i < list.length; i++) if (list[i].active) groups.push(list[i].ch.group);

    var hits = raycaster.intersectObjects(groups, true);
    if (hits.length) {
      var obj = hits[0].object;
      while (obj) {
        if (obj.userData && obj.userData.player) return obj.userData.player;
        obj = obj.parent;
      }
    }

    /* forgiving fallback: nearest player to the cursor in screen space */
    var cam = REF.Engine.camera;
    var best = null, bestD = 58;
    var v = new THREE.Vector3();
    for (var k = 0; k < list.length; k++) {
      var q = list[k];
      if (!q.active) continue;
      v.set(q.pos.x, 1.0, q.pos.z);
      var dist3 = v.distanceTo(cam.position);
      if (dist3 > 46) continue;
      v.project(cam);
      if (v.z > 1 || v.z < -1) continue;
      var sx = (v.x * 0.5 + 0.5) * window.innerWidth;
      var sy = (-v.y * 0.5 + 0.5) * window.innerHeight;
      var dd = Math.sqrt((sx - clientX) * (sx - clientX) + (sy - clientY) * (sy - clientY));
      if (dd < bestD) { bestD = dd; best = q; }
    }
    return best;
  }

  /* where the cursor meets the grass */
  function pickGround(clientX, clientY) {
    if (!raycaster) {
      raycaster = new THREE.Raycaster();
      pointerNDC = new THREE.Vector2();
    }
    pointerNDC.x = (clientX / window.innerWidth) * 2 - 1;
    pointerNDC.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, REF.Engine.camera);
    var plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    var hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hit)) return null;
    if (Math.abs(hit.x) > 58 || Math.abs(hit.z) > 40) return null;
    return hit;
  }

  /* what a click/tap does at a point on the pitch — shared by the mouse
     (locked, aim from the centre) and the touchscreen (aim where you tap) */
  function actAt(px, py, locked) {
    var m = REF.Game.match;
    var frozen = !!(m && m.frozen);
    /* a free kick waiting on the whistle is the referee's to mark: the cursor
       has to stay free so he can spray the spot and walk the wall out */
    var markable = !!(m && m.awaiting && m.restart && m.restart.kind === 'free-kick');

    var tool = REF.UI.tool();
    if (tool === 'paint') {
      if (!m) return;
      if (!m.frozen && !markable) {
        REF.UI.flash(m.awaiting ? 'Nothing to mark here — the paint is for free kicks'
          : 'Stop play first — blow the whistle, then paint the mark');
        return;
      }
      var gp = pickGround(px, py);
      if (!gp) {
        REF.UI.flash('Aim at the pitch');
        return;
      }
      /* second click: the referee chooses where the wall stands */
      if (m.wallPlacing) {
        var w = m.placeWall(gp);
        REF.UI.selectTool(null);
        REF.UI.setPrompt(w ? 'Wall set — blow the whistle to restart' : 'No free kick to set a wall for');
        REF.Audio.kick(0.3);
        return;
      }
      m.paintFreeKick(gp);
      REF.UI.setPrompt('Spot sprayed — now click where the wall should stand');
      REF.Audio.kick(0.3);
      return;
    }

    if (tool === 'yellow' || tool === 'red') {
      var p = (locked && REF.Game.aimPlayer) ? REF.Game.aimPlayer : pickPlayer(px, py);
      if (!p) {
        REF.UI.flash(locked ? 'Nothing under the crosshair — line him up' : 'No player there — click directly on a player');
        return;
      }
      REF.Ref.doCard(p, tool);
      REF.UI.selectTool(null);
      return;
    }
    /* a second whistle while play is stopped would do nothing */
    if (frozen) return;
    REF.Ref.doWhistle();
  }

  function onPointerDown(e) {
    if (e.target !== REF.Engine.renderer.domElement) return;
    /* the touchscreen owns its own gestures */
    if (REF.Touch && REF.Touch.active()) return;
    REF.Audio.resume();
    if (REF.UI.currentScreen() || REF.Game.paused || REF.UI.decisionOpen()) return;

    var locked = REF.Pointer.isLocked();

    if (e.button === 2) {
      if (locked) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      return;
    }
    if (e.button !== 0) return;

    var m = REF.Game.match;
    var frozen = !!(m && m.frozen);
    var markable = !!(m && m.awaiting && m.restart && m.restart.kind === 'free-kick');
    var painting = REF.UI.tool() === 'paint' && (frozen || markable);

    /* the first click just takes the mouse back — unless play is stopped,
       where the free cursor is the whole point */
    if (!locked && !REF.Pointer.failed && !painting) {
      REF.Pointer.lock();
      return;
    }

    var px = locked ? window.innerWidth / 2 : e.clientX;
    var py = locked ? window.innerHeight / 2 : e.clientY;
    actAt(px, py, locked);
  }

  function onPointerMove(e) {
    /* mouse look while the pointer is captured */
    if (REF.Pointer.isLocked()) {
      if (!REF.Game.match || REF.Game.paused || REF.UI.currentScreen()) return;
      var mx = e.movementX || 0, my = e.movementY || 0;
      if (!mx && !my) return;
      REF.Game.cam.yaw -= mx * 0.0026;
      REF.Game.cam.pitch = U.clamp(REF.Game.cam.pitch + my * 0.0019, 0.04, 1.15);
      REF.Game.cam.dragT = 1.5;
      return;
    }
    if (!dragging) return;
    var dx = e.clientX - lastX;
    var dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    REF.Game.cam.yaw -= dx * 0.005;
    REF.Game.cam.pitch = U.clamp(REF.Game.cam.pitch + dy * 0.004, 0.05, 1.15);
    REF.Game.cam.dragT = 1.6;
  }

  function onPointerUp() { dragging = false; }

  function onWheel(e) {
    if (REF.UI.currentScreen()) return;
    e.preventDefault();
    REF.Game.cam.dist = U.clamp(REF.Game.cam.dist + e.deltaY * 0.012, 5, 20);
  }

  /* ------------------------------------------------------------- camera */
  function updateCamera(dt) {
    var cam = REF.Game.cam;
    var camera = REF.Engine.camera;

    if (!REF.Game.match) {
      var a = performance.now() * 0.00007;
      camera.position.set(Math.cos(a) * 78, 44, Math.sin(a) * 78);
      camera.lookAt(0, 0, 0);
      return;
    }

    /* VAR replay: a broadcast camera, three angles, no referee in the way */
    var rp = REF.Game.match.replay;
    if (rp) {
      var b = rp.ball;
      var end = rp.team === 0 ? 1 : -1;
      var goalX = end * (REF.FIELD.L / 2);
      var px, py, pz;
      if (rp.angle === 0) {
        px = goalX + end * 10; py = 7.2; pz = b.z * 0.4 + 8;
      } else if (rp.angle === 1) {
        var side = b.z >= 0 ? 1 : -1;
        px = b.x - end * 10; py = 8.4; pz = b.z + side * 20;
      } else {
        px = b.x - end * 15; py = 17; pz = b.z + 12;
      }
      var rk = 1 - Math.exp(-5.5 * dt);
      camera.position.x += (px - camera.position.x) * rk;
      camera.position.y += (py - camera.position.y) * rk;
      camera.position.z += (pz - camera.position.z) * rk;
      camera.lookAt(b.x, Math.max(0.5, b.y * 0.6), b.z);
      if (REF.Ref.vm) REF.Ref.vm.visible = false;
      var cross = document.getElementById('crosshair');
      if (cross) cross.classList.remove('on');
      return;
    }

    if (cam.dragT > 0) cam.dragT -= dt;

    var moving = Math.abs(REF.Ref.vel.x) + Math.abs(REF.Ref.vel.z) > 1.2;
    if (moving && !dragging && cam.dragT <= 0 && !cam.fp) {
      cam.yaw = U.angleDamp(cam.yaw, REF.Ref.facing + Math.PI, 1.5, dt);
    }

    if (cam.fp) {
      /* first person: the referee's own eyes, a whisker above the turf */
      var eye = 1.66 + REF.Ref.y;
      camera.position.set(REF.Ref.pos.x, eye, REF.Ref.pos.z);
      var look = 0.5 - cam.pitch;
      var cp = Math.cos(look), sp = Math.sin(look);
      camera.lookAt(
        REF.Ref.pos.x - Math.sin(cam.yaw) * cp * 10,
        eye + sp * 10,
        REF.Ref.pos.z - Math.cos(cam.yaw) * cp * 10
      );
      return;
    }

    var cy = Math.cos(cam.pitch), sy = Math.sin(cam.pitch);
    var tx = REF.Ref.pos.x + Math.sin(cam.yaw) * cam.dist * cy;
    var tz = REF.Ref.pos.z + Math.cos(cam.yaw) * cam.dist * cy;
    var ty = cam.dist * sy + 1.6 + REF.Ref.y * 0.6;

    var k = 1 - Math.exp(-9 * dt);
    camera.position.x += (tx - camera.position.x) * k;
    camera.position.y += (ty - camera.position.y) * k;
    camera.position.z += (tz - camera.position.z) * k;
    if (camera.position.y < 0.7) camera.position.y = 0.7;

    var lookX = REF.Ref.pos.x - Math.sin(cam.yaw) * 2.2;
    var lookZ = REF.Ref.pos.z - Math.cos(cam.yaw) * 2.2;
    camera.lookAt(lookX, 1.35 + REF.Ref.y * 0.6, lookZ);
  }

  /* ------------------------------------------------------------- crosshair */
  var aimTick = 0;

  function updateAim() {
    var cross = document.getElementById('crosshair');
    if (!cross) return;
    /* no crosshair on a touchscreen: you aim by tapping the man himself */
    if (REF.Touch && REF.Touch.on) {
      cross.classList.remove('on');
      cross.classList.remove('hot');
      REF.Game.aimPlayer = null;
      return;
    }
    var tool = REF.UI.tool();
    var armed = tool === 'yellow' || tool === 'red';
    var live = REF.Pointer.isLocked() && !!REF.Game.match && !REF.Game.paused &&
      !REF.Game.match.decision;
    var hot = false;
    if (armed && live) {
      var p = pickPlayer(window.innerWidth / 2, window.innerHeight / 2);
      hot = !!p;
      REF.Game.aimPlayer = p;
    } else {
      REF.Game.aimPlayer = null;
    }
    cross.classList.toggle('on', live);
    cross.classList.toggle('hot', hot);
  }

  /* --------------------------------------------------------------- loop */
  function frame(now) {
    requestAnimationFrame(frame);
    var rawDt = (now - clockLast) / 1000;
    var dt = rawDt;
    clockLast = now;
    if (!isFinite(dt) || dt <= 0) dt = 0.016;
    if (dt > 0.05) dt = 0.05;

    var t = now / 1000;

    if (!REF.Game.paused) {
      if (REF.Game.match && !REF.Game.match.ended) {
        if (REF.Game.match.replay) {
          /* real elapsed time: a slow machine must not turn a short replay
             into a two-minute slideshow */
          REF.Game.match.replayTick(Math.min(0.25, Math.max(0, rawDt)));
        } else {
          REF.Game.match.update(dt);
          REF.Ref.update(dt);
        }
      }
    }

    updateCamera(dt);

    if (REF.Ref.ch) REF.Actors.animate(REF.Ref.ch, dt, t);
    if (REF.Game.match) REF.UI.updateHUD(REF.Game.match, REF.Ref);

    if (now - aimTick > 90) {
      aimTick = now;
      updateAim();
      REF.Pointer.refresh();
      if (REF.Touch) REF.Touch.sync();
    }

    REF.Engine.renderer.render(REF.Engine.scene, REF.Engine.camera);
  }

  /* --------------------------------------------------------------- boot */
  function boot() {
    if (!window.THREE) {
      document.getElementById('boot-error').classList.add('on');
      return;
    }

    REF.Save.load();
    REF.Engine.init();
    REF.Game.scene = REF.Engine.scene;

    /* the touchscreen: no pointer lock, its own stick/buttons/drag-look */
    REF.Touch.init();
    REF.Touch.tap = function (x, y) { actAt(x, y, false); };

    var assets = REF.World.build(REF.Engine.scene);
    REF.Game.ballMesh = assets.ball;
    REF.Game.ballMesh.visible = false;

    REF.Ref.build(REF.Engine.scene);
    REF.Ref.buildView();
    REF.Ref.reset();

    REF.UI.init();

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () { keys = {}; dragging = false; });

    var dom = REF.Engine.renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    var hint = document.getElementById('lockhint');
    if (hint) {
      hint.addEventListener('click', function () {
        REF.Audio.resume();
        REF.Pointer.lock();
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.hidden && REF.Game.match && !REF.Game.match.ended) REF.Game.pause();
    });

    document.getElementById('boot').classList.add('done');

    clockLast = performance.now();
    requestAnimationFrame(frame);
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(boot, 0);
  } else {
    window.addEventListener('DOMContentLoaded', boot);
  }
})();
