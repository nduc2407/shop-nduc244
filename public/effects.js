(function () {
  /* 1. Thanh tien trinh tai trang (Pace-style, tong bien ngoc) */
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

  /* 2. Hieu ung Bien Nuoc: Bong bong nuoc bay len + Anh sang mat nuoc lap lanh */
  var canvas = document.getElementById('ff-flower-canvas');
  var fxToggle = document.getElementById('btn-fx-toggle');
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var fxEnabled = !reducedMotion;
  try {
    if (localStorage.getItem('ff_fx') === '0') fxEnabled = false;
  } catch (e) {}

  var waterCtrl = null;
  if (canvas) {
    var ctx = canvas.getContext('2d');
    var isMobile = window.innerWidth < 640;
    var COUNT = isMobile ? 26 : 42;
    var width = 0;
    var height = 0;
    var particles = [];
    var rafId = null;

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function createParticle(randomY) {
      var isGlint = Math.random() < 0.28;
      var radius = isGlint ? 3.5 + Math.random() * 4.5 : 4 + Math.random() * 11;
      return {
        kind: isGlint ? 'glint' : 'bubble',
        x: Math.random() * width,
        y: randomY ? Math.random() * height : height + radius + 12,
        r: radius,
        vy: isGlint ? 0.35 + Math.random() * 0.55 : 0.45 + Math.random() * 0.95,
        swayPhase: Math.random() * Math.PI * 2,
        swaySpeed: 0.015 + Math.random() * 0.025,
        swayAmp: 0.35 + Math.random() * 0.65,
        opacity: isGlint ? 0.55 + Math.random() * 0.45 : 0.35 + Math.random() * 0.42,
        twinkle: Math.random() * Math.PI * 2,
      };
    }

    function drawBubble(p) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = p.opacity;

      // Vong bong bong trong suot anh xanh bien
      var grad = ctx.createRadialGradient(-p.r * 0.3, -p.r * 0.3, p.r * 0.1, 0, 0, p.r);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(0.35, 'rgba(186, 230, 253, 0.28)');
      grad.addColorStop(0.82, 'rgba(14, 165, 233, 0.22)');
      grad.addColorStop(1, 'rgba(56, 189, 248, 0.65)');

      ctx.beginPath();
      ctx.arc(0, 0, p.r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Diem phan chieu anh sang tren bong bong
      ctx.beginPath();
      ctx.ellipse(-p.r * 0.32, -p.r * 0.32, p.r * 0.24, p.r * 0.14, -Math.PI / 4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.fill();
      ctx.restore();
    }

    function drawGlint(p) {
      ctx.save();
      ctx.translate(p.x, p.y);
      var pulse = 0.45 + 0.55 * Math.sin(p.twinkle);
      ctx.globalAlpha = p.opacity * pulse;
      var s = p.r * (0.8 + 0.3 * pulse);

      ctx.fillStyle = '#e0f2fe';
      ctx.shadowColor = 'rgba(56, 189, 248, 0.95)';
      ctx.shadowBlur = 9;
      ctx.beginPath();
      for (var i = 0; i < 4; i++) {
        var a = (i * Math.PI) / 2;
        var a2 = a + Math.PI / 4;
        if (i === 0) ctx.moveTo(Math.cos(a) * s, Math.sin(a) * s);
        else ctx.lineTo(Math.cos(a) * s, Math.sin(a) * s);
        ctx.lineTo(Math.cos(a2) * s * 0.24, Math.sin(a2) * s * 0.24);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function tick() {
      ctx.clearRect(0, 0, width, height);
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        p.y -= p.vy;
        p.swayPhase += p.swaySpeed;
        p.twinkle += 0.06;
        p.x += Math.sin(p.swayPhase) * p.swayAmp;

        if (p.y < -p.r - 16) {
          particles[i] = createParticle(false);
        } else if (p.x < -20) {
          p.x = width + 16;
        } else if (p.x > width + 20) {
          p.x = -16;
        }
        if (particles[i].kind === 'glint') drawGlint(particles[i]);
        else drawBubble(particles[i]);
      }
      rafId = requestAnimationFrame(tick);
    }

    function start() {
      if (rafId || document.hidden || !fxEnabled) return;
      canvas.style.display = 'block';
      resize();
      if (!particles.length) {
        for (var i = 0; i < COUNT; i++) particles.push(createParticle(true));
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

    waterCtrl = { start: start, stop: stop };
    if (fxEnabled) start();
    else canvas.style.display = 'none';
  }

  function updateFxLabel() {
    if (!fxToggle) return;
    fxToggle.innerHTML = fxEnabled
      ? '<i class="fa-solid fa-water"></i> Tắt hiệu ứng nước'
      : '<i class="fa-solid fa-water"></i> Bật hiệu ứng nước';
  }
  updateFxLabel();

  if (fxToggle) {
    fxToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      fxEnabled = !fxEnabled;
      try { localStorage.setItem('ff_fx', fxEnabled ? '1' : '0'); } catch (err) {}
      if (waterCtrl) {
        if (fxEnabled) waterCtrl.start();
        else waterCtrl.stop();
      }
      updateFxLabel();
    });
  }

  /* 3. Song nuoc lan toa (Water Ripple) + Bot bien ban ra khi cham/click */
  if (!reducedMotion) {
    var dropColors = ['#ffffff', '#bae6fd', '#38bdf8', '#22d3ee', '#7dd3fc'];
    document.addEventListener('pointerdown', function (e) {
      if (!fxEnabled) return;
      if (e.target && e.target.closest && e.target.closest('input, textarea, select')) return;

      var ripple = document.createElement('span');
      ripple.className = 'fx-water-ripple';
      ripple.style.left = e.clientX + 'px';
      ripple.style.top = e.clientY + 'px';
      document.body.appendChild(ripple);
      setTimeout(function () { ripple.remove(); }, 620);

      for (var i = 0; i < 6; i++) {
        var sp = document.createElement('span');
        sp.className = 'fx-spark';
        var ang = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.5;
        var dist = 16 + Math.random() * 20;
        sp.style.left = e.clientX + 'px';
        sp.style.top = e.clientY + 'px';
        sp.style.background = dropColors[i % dropColors.length];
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

  /* 6. Chia se bai dang acc (Native Share + Modal Facebook/Zalo/Copy link + Toast) */
  var toastEl = document.getElementById('ff-toast');
  var toastTimer = null;
  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    requestAnimationFrame(function () { toastEl.classList.add('is-show'); });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-show');
      setTimeout(function () { toastEl.hidden = true; }, 220);
    }, 2400);
  }

  function copyText(text, okMsg) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { showToast(okMsg || '✓ Đã sao chép link bài đăng!'); },
        function () { fallbackCopy(text, okMsg); }
      );
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    ta.remove();
    showToast(okMsg || '✓ Đã sao chép link bài đăng!');
  }

  function triggerZaloShare(url, title, text) {
    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      navigator.share({ title: title, text: text, url: url }).catch(function () {});
      return;
    }
    copyText(url, '✓ Đã sao chép link! Dán vào Zalo để gửi cho bạn bè nhé.');
    window.open('https://chat.zalo.me/', '_blank', 'noopener');
  }

  var shareModal = document.getElementById('ff-share-modal');
  var shareState = { url: '', title: '', text: '' };

  function openShareModal(url, title, text) {
    if (!shareModal) return copyText(url);
    shareState = { url: url, title: title, text: text };
    var tEl = document.getElementById('ff-share-preview-title');
    var iEl = document.getElementById('ff-modal-url-input');
    var fbEl = document.getElementById('ff-modal-fb');
    var natEl = document.getElementById('ff-modal-native');
    if (tEl) tEl.textContent = title || url;
    if (iEl) iEl.value = url;
    if (fbEl) fbEl.href = 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url);
    if (natEl) natEl.style.display = navigator.share ? 'inline-flex' : 'none';
    shareModal.hidden = false;
    requestAnimationFrame(function () { shareModal.classList.add('is-open'); });
  }

  function closeShareModal() {
    if (!shareModal) return;
    shareModal.classList.remove('is-open');
    setTimeout(function () { shareModal.hidden = true; }, 220);
  }

  if (shareModal) {
    shareModal.querySelectorAll('[data-close-share]').forEach(function (b) {
      b.addEventListener('click', closeShareModal);
    });
    shareModal.addEventListener('click', function (e) {
      if (e.target === shareModal) closeShareModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !shareModal.hidden) closeShareModal();
    });
    var mNat = document.getElementById('ff-modal-native');
    var mZalo = document.getElementById('ff-modal-zalo');
    var mCopy = document.getElementById('ff-modal-copy');
    var mCopyIco = document.getElementById('ff-modal-copy-ico');
    if (mNat) {
      mNat.addEventListener('click', function () {
        if (navigator.share) {
          navigator.share({ title: shareState.title, text: shareState.text, url: shareState.url }).catch(function () {});
        } else {
          copyText(shareState.url);
        }
      });
    }
    if (mZalo) mZalo.addEventListener('click', function () { triggerZaloShare(shareState.url, shareState.title, shareState.text); });
    if (mCopy) mCopy.addEventListener('click', function () { copyText(shareState.url); });
    if (mCopyIco) mCopyIco.addEventListener('click', function () { copyText(shareState.url); });
  }

  document.addEventListener('click', function (e) {
    var shareBtn = e.target && e.target.closest ? e.target.closest('[data-share-trigger]') : null;
    if (shareBtn) {
      e.preventDefault();
      var u = shareBtn.getAttribute('data-share-url') || window.location.href;
      var t = shareBtn.getAttribute('data-share-title') || document.title;
      var txt = shareBtn.getAttribute('data-share-text') || t;
      if (shareBtn.getAttribute('data-share-native') === '1' && navigator.share) {
        navigator.share({ title: t, text: txt, url: u }).catch(function () {});
      } else {
        openShareModal(u, t, txt);
      }
      return;
    }

    var zaloBtn = e.target && e.target.closest ? e.target.closest('[data-share-zalo]') : null;
    if (zaloBtn) {
      e.preventDefault();
      triggerZaloShare(
        zaloBtn.getAttribute('data-share-zalo') || window.location.href,
        zaloBtn.getAttribute('data-share-title') || document.title,
        zaloBtn.getAttribute('data-share-text') || ''
      );
      return;
    }

    var copyBtn = e.target && e.target.closest ? e.target.closest('[data-copy-link]') : null;
    if (copyBtn) {
      e.preventDefault();
      copyText(copyBtn.getAttribute('data-copy-link') || window.location.href);
    }
  });
})();
