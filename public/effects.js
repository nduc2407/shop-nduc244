(function () {
  /* 1. Top loading progress bar (Pace-style) */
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

  /* 2. Hoa Mai & Hoa Dao roi toan man hinh (giong shopvanhkho.net) */
  var canvas = document.getElementById('ff-flower-canvas');
  var fxToggle = document.getElementById('btn-fx-toggle');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fxEnabled = !reducedMotion;
  try {
    if (localStorage.getItem('ff_fx') === '0') fxEnabled = false;
  } catch (e) {}

  var flowerCtrl = null;
  if (canvas) {
    var ctx = canvas.getContext('2d');
    var isMobile = window.innerWidth < 640;
    var SETTINGS = {
      count: isMobile ? 20 : 32,
      minSize: 7,
      maxSize: 14,
      speed: 1.05,
      wind: 0.7,
      opacity: 0.92,
      petalRatio: 0.28,
    };

    var width = 0;
    var height = 0;
    var flowers = [];
    var rafId = null;

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function createFlower(randomY) {
      var size = SETTINGS.minSize + Math.random() * (SETTINGS.maxSize - SETTINGS.minSize);
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -28,
        size: size,
        type: Math.random() > 0.5 ? 'mai' : 'dao',
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.032,
        speed: (0.45 + Math.random() * 0.8) * SETTINGS.speed,
        wind: (Math.random() - 0.5) * SETTINGS.wind,
        swing: Math.random() * 6,
        swingSpeed: 0.015 + Math.random() * 0.025,
        opacity: 0.55 + Math.random() * 0.45,
        isPetal: Math.random() < SETTINGS.petalRatio,
      };
    }

    function drawFlower(f) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rotation);
      ctx.globalAlpha = f.opacity * SETTINGS.opacity;
      var s = f.size;
      var isMai = f.type === 'mai';

      if (f.isPetal) {
        ctx.fillStyle = isMai ? '#FFD34E' : '#F59ABB';
        ctx.beginPath();
        ctx.ellipse(0, 0, s * 0.42, s * 0.85, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      var petalColor = isMai ? '#FFD447' : '#F7A1BD';
      var petalLight = isMai ? '#FFF0A6' : '#FFD4E1';
      var centerColor = isMai ? '#E99516' : '#D94F83';

      for (var i = 0; i < 5; i++) {
        ctx.save();
        ctx.rotate(((Math.PI * 2) / 5) * i);
        ctx.beginPath();
        ctx.ellipse(0, -s * 0.48, s * 0.31, s * 0.53, 0, 0, Math.PI * 2);
        var grad = ctx.createLinearGradient(0, -s, 0, 0);
        grad.addColorStop(0, petalLight);
        grad.addColorStop(1, petalColor);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = isMai ? 'rgba(225,155,25,0.35)' : 'rgba(215,90,140,0.3)';
        ctx.lineWidth = 0.5;
        ctx.stroke();
        ctx.restore();
      }

      ctx.beginPath();
      ctx.arc(0, 0, s * 0.15, 0, Math.PI * 2);
      ctx.fillStyle = centerColor;
      ctx.fill();

      for (var j = 0; j < 6; j++) {
        var ang = (j * Math.PI * 2) / 6;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(ang) * s * 0.24, Math.sin(ang) * s * 0.24);
        ctx.strokeStyle = centerColor;
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }

      ctx.restore();
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);
      for (var i = 0; i < flowers.length; i++) {
        var f = flowers[i];
        f.y += f.speed;
        f.swing += f.swingSpeed;
        f.x += f.wind + Math.sin(f.swing) * 0.55;
        f.rotation += f.rotationSpeed;

        if (f.y > height + 30) {
          flowers[i] = createFlower(false);
        } else if (f.x < -30) {
          f.x = width + 25;
        } else if (f.x > width + 30) {
          f.x = -25;
        }
        drawFlower(flowers[i]);
      }
      rafId = requestAnimationFrame(tick);
    }

    function start() {
      if (rafId || document.hidden || !fxEnabled) return;
      canvas.style.display = 'block';
      resize();
      if (!flowers.length) {
        for (var i = 0; i < SETTINGS.count; i++) flowers.push(createFlower(true));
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

    flowerCtrl = { start: start, stop: stop };
    if (fxEnabled) start();
    else canvas.style.display = 'none';
  }

  function updateFxLabel() {
    if (!fxToggle) return;
    fxToggle.innerHTML = fxEnabled
      ? '<i class="fa-solid fa-sparkles"></i> Tắt hoa rơi'
      : '<i class="fa-solid fa-sparkles"></i> Bật hoa rơi';
  }
  updateFxLabel();

  if (fxToggle) {
    fxToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      fxEnabled = !fxEnabled;
      try { localStorage.setItem('ff_fx', fxEnabled ? '1' : '0'); } catch (err) {}
      if (flowerCtrl) {
        if (fxEnabled) flowerCtrl.start();
        else flowerCtrl.stop();
      }
      updateFxLabel();
    });
  }

  /* 3. Click sparkle burst nhe nhang khi cham/click */
  if (!reducedMotion) {
    var colors = ['#ef4444', '#facc15', '#fb7185', '#38bdf8', '#fde047'];
    document.addEventListener('pointerdown', function (e) {
      if (!fxEnabled) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;
      for (var i = 0; i < 6; i++) {
        var sp = document.createElement('span');
        sp.className = 'fx-spark';
        var ang = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.5;
        var dist = 18 + Math.random() * 20;
        sp.style.left = e.clientX + 'px';
        sp.style.top = e.clientY + 'px';
        sp.style.background = colors[i % colors.length];
        sp.style.setProperty('--tx', (Math.cos(ang) * dist).toFixed(1) + 'px');
        sp.style.setProperty('--ty', (Math.sin(ang) * dist).toFixed(1) + 'px');
        document.body.appendChild(sp);
        setTimeout((function (el) { return function () { el.remove(); }; })(sp), 520);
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
