(function () {
  /* 1. Thanh tien trinh tai trang (Pace-style) */
  var bar = document.getElementById('ff-top-progress');
  if (bar) {
    bar.style.width = '72%';
    window.addEventListener('load', function () {
      bar.style.width = '100%';
      setTimeout(function () {
        bar.style.opacity = '0';
        setTimeout(function () { bar.style.width = '0%'; }, 320);
      }, 220);
    });
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('javascript:') || a.target === '_blank') return;
      bar.style.opacity = '1';
      bar.style.width = '65%';
    });
  }

  /* 2. Hieu ung Giang Sinh: Bong tuyet 6 canh + Hat tuyet + Sao vang roi toan man hinh */
  var canvas = document.getElementById('ff-flower-canvas');
  var fxToggle = document.getElementById('btn-fx-toggle');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fxEnabled = !reducedMotion;
  try {
    if (localStorage.getItem('ff_fx') === '0') fxEnabled = false;
  } catch (e) {}

  var snowCtrl = null;
  if (canvas) {
    var ctx = canvas.getContext('2d');
    var isMobile = window.innerWidth < 640;
    var SETTINGS = {
      count: isMobile ? 34 : 56,
      minSize: 3.5,
      maxSize: 11.5,
      speed: 1.0,
      wind: 0.55,
    };

    var width = 0;
    var height = 0;
    var flakes = [];
    var rafId = null;

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function createFlake(randomY) {
      var r = Math.random();
      // 45% bong tuyet 6 canh, 43% hat tuyet mem, 12% sao vang Giang Sinh
      var kind = r < 0.45 ? 'crystal' : r < 0.88 ? 'dot' : 'star';
      var size = kind === 'dot'
        ? 2.2 + Math.random() * 4.2
        : kind === 'star'
          ? 5.5 + Math.random() * 5.0
          : SETTINGS.minSize + 2.5 + Math.random() * (SETTINGS.maxSize - SETTINGS.minSize);

      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -24,
        size: size,
        kind: kind,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.025,
        speed: (0.45 + Math.random() * 0.85) * SETTINGS.speed,
        wind: (Math.random() - 0.5) * SETTINGS.wind,
        swing: Math.random() * 6,
        swingSpeed: 0.012 + Math.random() * 0.02,
        opacity: 0.55 + Math.random() * 0.45,
        twinkle: Math.random() * Math.PI * 2,
      };
    }

    function drawCrystal(s) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1, s * 0.13);
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.85)';
      ctx.shadowBlur = 6;

      for (var i = 0; i < 6; i++) {
        ctx.save();
        ctx.rotate((Math.PI / 3) * i);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -s);
        // Nhanh phu nho tao hinh bong tuyet sac net
        ctx.moveTo(0, -s * 0.55);
        ctx.lineTo(-s * 0.28, -s * 0.78);
        ctx.moveTo(0, -s * 0.55);
        ctx.lineTo(s * 0.28, -s * 0.78);
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawStar(s) {
      ctx.fillStyle = '#fde047';
      ctx.shadowColor = 'rgba(250, 204, 21, 0.9)';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      for (var i = 0; i < 4; i++) {
        var a = (i * Math.PI) / 2;
        var a2 = a + Math.PI / 4;
        if (i === 0) ctx.moveTo(Math.cos(a) * s, Math.sin(a) * s);
        else ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
        ctx.lineTo(Math.cos(a2) * s * 0.28, Math.sin(a2) * s * 0.28);
      }
      ctx.closePath();
      ctx.fill();
    }

    function drawFlake(f) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rotation);
      var alpha = f.opacity * (0.78 + 0.22 * Math.sin(f.twinkle));
      ctx.globalAlpha = alpha;

      if (f.kind === 'dot') {
        var grad = ctx.createRadialGradient(0, 0, 0, 0, 0, f.size);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
        grad.addColorStop(0.55, 'rgba(224, 242, 254, 0.85)');
        grad.addColorStop(1, 'rgba(186, 230, 253, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, f.size, 0, Math.PI * 2);
        ctx.fill();
      } else if (f.kind === 'star') {
        drawStar(f.size);
      } else {
        drawCrystal(f.size);
      }
      ctx.restore();
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.speed;
        f.swing += f.swingSpeed;
        f.twinkle += 0.05;
        f.x += f.wind + Math.sin(f.swing) * 0.5;
        f.rotation += f.rotationSpeed;

        if (f.y > height + 26) {
          flakes[i] = createFlake(false);
        } else if (f.x < -26) {
          f.x = width + 22;
        } else if (f.x > width + 26) {
          f.x = -22;
        }
        drawFlake(flakes[i]);
      }
      rafId = requestAnimationFrame(tick);
    }

    function start() {
      if (rafId || document.hidden || !fxEnabled) return;
      canvas.style.display = 'block';
      resize();
      if (!flakes.length) {
        for (var i = 0; i < SETTINGS.count; i++) flakes.push(createFlake(true));
      }
      rafId = requestAnimationFrame(tick);
    }

    function stop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      ctx.clearRect(0, 0, width, height);
      canvas.style.display = 'none';
    }

    window.addEventListener('resize', function () {
      if (fxEnabled) resize();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      } else if (fxEnabled) {
        start();
      }
    });

    snowCtrl = { start: start, stop: stop };
    if (fxEnabled) start();
    else canvas.style.display = 'none';
  }

  function updateFxLabel() {
    if (!fxToggle) return;
    fxToggle.innerHTML = fxEnabled
      ? '<i class="fa-solid fa-snowflake"></i> Tắt tuyết rơi'
      : '<i class="fa-solid fa-snowflake"></i> Bật tuyết rơi';
  }
  updateFxLabel();

  if (fxToggle) {
    fxToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      fxEnabled = !fxEnabled;
      try { localStorage.setItem('ff_fx', fxEnabled ? '1' : '0'); } catch (err) {}
      if (snowCtrl) {
        if (fxEnabled) snowCtrl.start();
        else snowCtrl.stop();
      }
      updateFxLabel();
    });
  }

  /* 3. Hat tuyet & sao Giang Sinh ban ra khi cham/click */
  if (!reducedMotion) {
    var colors = ['#ffffff', '#38bdf8', '#fde047', '#ef4444', '#bae6fd'];
    document.addEventListener('pointerdown', function (e) {
      if (!fxEnabled) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
      for (var i = 0; i < 7; i++) {
        var sp = document.createElement('span');
        sp.className = 'fx-spark';
        var ang = (Math.PI * 2 * i) / 7 + (Math.random() - 0.5) * 0.45;
        var dist = 18 + Math.random() * 22;
        sp.style.left = e.clientX + 'px';
        sp.style.top = e.clientY + 'px';
        sp.style.background = colors[i % colors.length];
        sp.style.setProperty('--tx', (Math.cos(ang) * dist).toFixed(1) + 'px');
        sp.style.setProperty('--ty', (Math.sin(ang) * dist).toFixed(1) + 'px');
        document.body.appendChild(sp);
        setTimeout((function (el) { return function () { el.remove(); }; })(sp), 540);
      }
    });
  }

  /* 4. Scroll fade-up reveal cho danh muc & the acc */
  var revealItems = document.querySelectorAll('.ff-cat-card, .ff-acc-card, .gdv-card');
  if (revealItems.length && 'IntersectionObserver' in window && !reducedMotion) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-in');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );
    revealItems.forEach(function (el, idx) {
      el.classList.add('fx-reveal');
      el.style.transitionDelay = Math.min((idx % 4) * 55, 180) + 'ms';
      io.observe(el);
    });
  }

  /* 5. Popup Thong Bao Moi kieu SweetAlert2 khi vao trang chu */
  var modal = document.getElementById('ff-welcome-modal');
  if (modal) {
    var seen = false;
    try { seen = sessionStorage.getItem('ff_welcome_seen') === '1'; } catch (e) {}
    function closeModal() {
      modal.classList.remove('is-open');
      setTimeout(function () { modal.hidden = true; }, 220);
      try { sessionStorage.setItem('ff_welcome_seen', '1'); } catch (e) {}
    }
    if (!seen) {
      setTimeout(function () {
        modal.hidden = false;
        requestAnimationFrame(function () { modal.classList.add('is-open'); });
      }, 380);
    }
    modal.querySelectorAll('[data-close-welcome]').forEach(function (btn) {
      btn.addEventListener('click', closeModal);
    });
    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.hidden) closeModal();
    });
  }
})();
