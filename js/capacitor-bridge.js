/**
 * Capacitor Native Bridge & Mobile Controls for Koteshwar Ghat Nirman
 * Works seamlessly inside Capacitor Android WebView and gracefully degrades on mobile/desktop web.
 */
(function (global) {
  'use strict';

  const VERCEL_ORIGIN = 'https://koteshwar-ghat-nirman.vercel.app';
  const OFFLINE_QUEUE_KEY = 'koteshwar_offline_sync_queue';
  let lastBackPressAt = 0;
  let lastPausedAt = 0;
  let isOnlineState = typeof navigator !== 'undefined' ? navigator.onLine : true;
  let isFlushingQueue = false;

  function getCapacitor() {
    return global.Capacitor || null;
  }

  function isNativeApp() {
    const cap = getCapacitor();
    return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  }

  function getPlugins() {
    const cap = getCapacitor();
    return (cap && cap.Plugins) ? cap.Plugins : {};
  }

  /**
   * Returns the full Vercel origin when running inside Capacitor or local file mode
   * so /api/* calls reach production serverless functions instead of https://localhost.
   */
  function getApiUrl(path) {
    const cleanPath = path.startsWith('/') ? path : '/' + path;
    const loc = global.location;
    const isLocalHost = loc.hostname === 'localhost' || loc.hostname === '127.0.0.1';
    const isLocalProto = loc.protocol === 'file:' || loc.protocol === 'capacitor:';
    if (isNativeApp() || isLocalHost || isLocalProto || (loc.port && loc.port !== '443')) {
      return VERCEL_ORIGIN + cleanPath;
    }
    return cleanPath;
  }

  /** Trigger light native haptic feedback when supported. */
  async function hapticTap(style) {
    try {
      const { Haptics } = getPlugins();
      if (Haptics && typeof Haptics.impact === 'function') {
        await Haptics.impact({ style: style || 'LIGHT' });
      }
    } catch (_) {}
  }

  /** Trigger success haptic pattern when saving records. */
  async function hapticSuccess() {
    try {
      const { Haptics } = getPlugins();
      if (Haptics && typeof Haptics.notification === 'function') {
        await Haptics.notification({ type: 'SUCCESS' });
      }
    } catch (_) {}
  }

  /** Show a native Android toast or non-blocking banner fallback. */
  async function showToast(text, duration) {
    try {
      const { Toast } = getPlugins();
      if (Toast && typeof Toast.show === 'function') {
        await Toast.show({ text: String(text), duration: duration || 'short', position: 'bottom' });
        return;
      }
    } catch (_) {}

    let el = document.getElementById('koteshwarNativeToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'koteshwarNativeToast';
      el.style.cssText = [
        'position:fixed', 'left:50%', 'bottom:76px', 'transform:translateX(-50%)',
        'background:rgba(10,36,38,0.94)', 'color:#fff', 'padding:9px 16px',
        'border-radius:20px', 'font-size:12.5px', 'font-weight:600',
        'z-index:99999', 'box-shadow:0 4px 14px rgba(0,0,0,0.28)',
        'max-width:88vw', 'text-align:center', 'pointer-events:none',
        'transition:opacity 0.25s ease'
      ].join(';');
      document.body.appendChild(el);
    }
    el.textContent = String(text);
    el.style.opacity = '1';
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => { el.style.opacity = '0'; }, 2400);
  }

  /* ==================== OFFLINE QUEUE & NETWORK MONITOR ==================== */
  function readOfflineQueue() {
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeOfflineQueue(items) {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items || []));
    } catch (_) {}
    renderNetworkBanner();
  }

  function enqueueOfflineAction(action, data) {
    const queue = readOfflineQueue();
    queue.push({
      id: Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      action: action,
      data: data,
      queuedAt: new Date().toISOString()
    });
    writeOfflineQueue(queue);
    showToast('ऑफ़लाइन मोड: प्रविष्टि सुरक्षित, इंटरनेट आते ही सिंक होगी');
  }

  async function flushOfflineQueue(webhookUrl) {
    if (isFlushingQueue || !isOnlineState) return { synced: 0, remaining: readOfflineQueue().length };
    const queue = readOfflineQueue();
    if (queue.length === 0) return { synced: 0, remaining: 0 };

    const activeWebhook = webhookUrl ||
      localStorage.getItem('koteshwar_webhook_url') ||
      'https://script.google.com/macros/s/AKfycbwS98khdbLX3wgfZWUgA5Qkb5OiKjbXOkB6g1uIGWGNWuDwP2WJp_K95wj5_TyE9wt9kw/exec';

    isFlushingQueue = true;
    const remaining = [];
    let syncedCount = 0;

    for (const entry of queue) {
      try {
        await fetch(activeWebhook, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: entry.action, data: entry.data })
        });
        fetch(getApiUrl('/api/turso-transaction'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: entry.action, data: entry.data })
        }).catch(() => {});
        syncedCount++;
      } catch (_) {
        remaining.push(entry);
      }
    }

    writeOfflineQueue(remaining);
    isFlushingQueue = false;

    if (syncedCount > 0) {
      hapticSuccess();
      showToast(`✅ ${syncedCount} ऑफ़लाइन प्रविष्टि Google Sheet में सिंक हुई`);
      if (typeof global.refreshPortalData === 'function') {
        try { global.refreshPortalData(true); } catch (_) {}
      }
    }
    return { synced: syncedCount, remaining: remaining.length };
  }

  function renderNetworkBanner() {
    const queue = readOfflineQueue();
    let bar = document.getElementById('koteshwarNativeNetBar');
    if (isOnlineState && queue.length === 0) {
      if (bar) bar.style.display = 'none';
      return;
    }

    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'koteshwarNativeNetBar';
      bar.style.cssText = [
        'position:sticky', 'top:0', 'z-index:9500', 'padding:7px 14px',
        'font-size:12px', 'font-weight:700', 'display:flex',
        'align-items:center', 'justify-content:space-between', 'gap:8px',
        'box-shadow:0 2px 6px rgba(0,0,0,0.12)'
      ].join(';');
      document.body.insertBefore(bar, document.body.firstChild);
    }

    if (!isOnlineState) {
      bar.style.display = 'flex';
      bar.style.background = '#FEF3C7';
      bar.style.color = '#92400E';
      bar.style.borderBottom = '1px solid #F59E0B';
      bar.innerHTML =
        '<span><i class="fa-solid fa-wifi-slash"></i> ऑफ़लाइन मोड — कैश्ड डेटा दिख रहा है' +
        (queue.length > 0 ? ` (${queue.length} प्रविष्टि प्रतीक्षारत)` : '') +
        '</span>';
    } else if (queue.length > 0) {
      bar.style.display = 'flex';
      bar.style.background = '#DBEAFE';
      bar.style.color = '#1E40AF';
      bar.style.borderBottom = '1px solid #60A5FA';
      bar.innerHTML =
        `<span><i class="fa-solid fa-cloud-arrow-up"></i> ${queue.length} ऑफ़लाइन प्रविष्टि सिंक के लिए तैयार</span>` +
        '<button type="button" id="btnNativeSyncNow" style="background:#1E40AF;color:#fff;border:none;border-radius:6px;padding:4px 10px;font-size:11.5px;font-weight:700;cursor:pointer;">अभी सिंक करें</button>';
      const btn = document.getElementById('btnNativeSyncNow');
      if (btn) {
        btn.onclick = () => {
          hapticTap();
          flushOfflineQueue();
        };
      }
    }
  }

  /* ==================== NATIVE SHARE SHEET & PNG RECEIPT ==================== */
  async function shareText(title, text) {
    hapticTap();
    try {
      const { Share } = getPlugins();
      if (Share && typeof Share.share === 'function') {
        await Share.share({
          title: title || 'माँ नर्मदा घाट निर्माण',
          text: text,
          dialogTitle: title || 'पावती / विवरण साझा करें'
        });
        return true;
      }
    } catch (_) {}

    if (navigator.share) {
      try {
        await navigator.share({ title: title || 'माँ नर्मदा घाट निर्माण', text: text });
        return true;
      } catch (_) {}
    }
    return false;
  }

  /**
   * Renders a clean, high-contrast PNG receipt/honor card using Canvas and shares it
   * via Capacitor Share + Filesystem (so WhatsApp receives an actual image card).
   */
  function drawReceiptCardCanvas(opts) {
    const canvas = document.createElement('canvas');
    const width = 900;
    const height = 1040;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Outer Ivory card background
    ctx.fillStyle = '#F5F0E6';
    ctx.fillRect(0, 0, width, height);

    // Inner white sheet
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(28, 28, width - 56, height - 56);

    // Double ornamental border
    ctx.strokeStyle = '#123F42';
    ctx.lineWidth = 5;
    ctx.strokeRect(32, 32, width - 64, height - 64);
    ctx.strokeStyle = '#D19A50';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 42, width - 84, height - 84);

    // Header band
    ctx.fillStyle = '#123F42';
    ctx.fillRect(42, 42, width - 84, 175);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#E8BF83';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('॥ नर्मदे हर ॥', width / 2, 86);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('श्री कोटेश्वर नर्मदा बहुउद्देशीय सेवा संस्थान', width / 2, 134);

    ctx.fillStyle = '#DCECEB';
    ctx.font = '600 21px sans-serif';
    ctx.fillText('माँ नर्मदा घाट निर्माण सेवा महाअभियान • कोटेश्वर तीर्थ, कोठड़ा', width / 2, 178);

    // Title Pill
    ctx.fillStyle = '#F9F3E8';
    ctx.fillRect(140, 238, width - 280, 54);
    ctx.strokeStyle = '#D19A50';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(140, 238, width - 280, 54);
    ctx.fillStyle = '#8B263E';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText(opts.heading || 'आधिकारिक धन प्राप्ति पावती', width / 2, 273);

    // Metadata grid
    ctx.textAlign = 'left';
    const leftX = 76;
    const rightX = width - 76;
    let y = 342;
    const lineGap = 58;

    const rows = [
      ['रसीद क्रमांक:', opts.receiptNo || '-'],
      ['दिनांक:', opts.date || '-'],
      ['दानदाता श्री:', opts.name || '-'],
      ['ग्राम / नगर:', opts.city || '-'],
      ['माध्यम:', opts.paymentMode || '-']
    ];

    rows.forEach(([label, val]) => {
      ctx.fillStyle = '#5B6768';
      ctx.font = '600 23px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(label, leftX, y);

      ctx.fillStyle = '#0F2E2E';
      ctx.font = 'bold 25px sans-serif';
      ctx.textAlign = 'right';
      const valStr = String(val).length > 36 ? String(val).slice(0, 35) + '…' : String(val);
      ctx.fillText(valStr, rightX, y);

      ctx.strokeStyle = '#ECE5D8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(leftX, y + 16);
      ctx.lineTo(rightX, y + 16);
      ctx.stroke();
      y += lineGap;
    });

    // Highlight Amount Box
    y += 14;
    ctx.fillStyle = '#ECFDF5';
    ctx.fillRect(72, y, width - 144, 140);
    ctx.strokeStyle = '#2E7D32';
    ctx.lineWidth = 2;
    ctx.strokeRect(72, y, width - 144, 140);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#1E5B22';
    ctx.font = '600 22px sans-serif';
    ctx.fillText(opts.amountLabel || 'प्राप्त सहयोग राशि', width / 2, y + 40);

    ctx.fillStyle = '#0A2426';
    ctx.font = 'bold 52px sans-serif';
    ctx.fillText(opts.amountText || '₹0', width / 2, y + 105);

    y += 180;
    if (opts.pledgeSummary) {
      ctx.fillStyle = '#334155';
      ctx.font = '600 21px sans-serif';
      ctx.fillText(opts.pledgeSummary, width / 2, y);
      y += 42;
    }

    if (opts.collector) {
      ctx.fillStyle = '#123F42';
      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('अधिकृत प्राप्तकर्ता: ' + opts.collector, width / 2, y);
    }

    // Footer blessing
    ctx.fillStyle = '#8B263E';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText('माँ रेवा की कृपा आप एवं आपके परिवार पर सदैव बनी रहे • ॥ नर्मदे हर ॥', width / 2, height - 74);

    return canvas;
  }

  async function shareReceiptImage(opts, fallbackText) {
    hapticTap('MEDIUM');
    try {
      const { Share, Filesystem } = getPlugins();
      if (Share && Filesystem) {
        const canvas = drawReceiptCardCanvas(opts);
        const dataUrl = canvas.toDataURL('image/png');
        const base64Data = dataUrl.split(',')[1];
        const safeName = 'koteshwar_receipt_' + Date.now() + '.png';
        const written = await Filesystem.writeFile({
          path: safeName,
          data: base64Data,
          directory: 'CACHE'
        });
        await Share.share({
          title: opts.heading || 'कोटेश्वर घाट रसीद',
          text: fallbackText || '',
          files: [written.uri],
          dialogTitle: 'पावती इमेज साझा करें (WhatsApp / अन्य)'
        });
        return true;
      }
    } catch (err) {
      console.warn('Native image share fallback:', err);
    }
    return shareText(opts.heading || 'कोटेश्वर घाट पावती', fallbackText || '');
  }

  /**
   * Exports text/CSV/JSON cleanly inside Android WebView using Capacitor Filesystem + Share.
   * Returns true if handled natively, false on standard browsers.
   */
  async function exportFileNative(content, filename) {
    const { Share, Filesystem } = getPlugins();
    if (!isNativeApp() || !Filesystem || !Share) return false;

    try {
      const utf8Bytes = new TextEncoder().encode('\uFEFF' + content);
      let binary = '';
      for (let i = 0; i < utf8Bytes.length; i++) {
        binary += String.fromCharCode(utf8Bytes[i]);
      }
      const base64 = btoa(binary);
      const written = await Filesystem.writeFile({
        path: filename,
        data: base64,
        directory: 'CACHE'
      });
      await Share.share({
        title: filename,
        files: [written.uri],
        dialogTitle: 'फ़ाइल सहेजें या साझा करें'
      });
      hapticSuccess();
      return true;
    } catch (err) {
      console.warn('Native export error:', err);
      return false;
    }
  }

  /* ==================== HARDWARE BACK BUTTON CONTROLLER ==================== */
  function tryCloseOpenModals() {
    // Index & Karyakarta modals using `.modal-backdrop.open`
    const modalClosingFns = [
      { id: 'modalEditColl', fn: 'closeEditCollModal' },
      { id: 'modalEditDecl', fn: 'closeEditDeclModal' },
      { id: 'modalMobileKeySync', fn: 'closeMobileSyncModal' },
      { id: 'receiptModalBackdrop', fn: 'closeReceiptModal' },
      { id: 'expenseDetailModalBackdrop', fn: 'closeExpenseDetailModal' },
      { id: 'certModalBackdrop', fn: 'closeCertModal' },
      { id: 'photoZoomModal', fn: 'closePhotoModal' }
    ];

    for (const m of modalClosingFns) {
      const el = document.getElementById(m.id);
      if (!el) continue;
      const isOpen = el.classList.contains('open') ||
        el.classList.contains('active') ||
        (el.style.display && el.style.display !== 'none');
      if (isOpen) {
        if (typeof global[m.fn] === 'function') {
          global[m.fn]();
        } else {
          el.classList.remove('open', 'active');
          el.style.display = 'none';
        }
        return true;
      }
    }
    return false;
  }

  function handleAndroidBackButton() {
    if (tryCloseOpenModals()) {
      hapticTap();
      return;
    }

    const isKaryakarta = global.location.pathname.includes('karyakarta');
    if (isKaryakarta) {
      const activePane = document.querySelector('.portal-pane.active');
      const activeId = activePane ? activePane.id : '';
      if (activeId && activeId !== 'pane-new-declaration' && typeof global.switchPortalTab === 'function') {
        global.switchPortalTab('new-declaration');
        global.scrollTo({ top: 0, behavior: 'smooth' });
        syncBottomNavActive();
        hapticTap();
        return;
      }
      if (global.history && global.history.length > 1) {
        global.history.back();
        return;
      }
      global.location.href = 'index.html';
      return;
    }

    // Dashboard (index.html): if scrolled down to Donors/Accounting, scroll back to top first
    if (global.scrollY > 280) {
      if (typeof global.navigateBottomAppTab === 'function') {
        global.navigateBottomAppTab('home');
      } else {
        global.scrollTo({ top: 0, behavior: 'smooth' });
      }
      hapticTap();
      return;
    }

    const now = Date.now();
    if (now - lastBackPressAt < 2000) {
      const { App } = getPlugins();
      if (App && typeof App.exitApp === 'function') App.exitApp();
      return;
    }
    lastBackPressAt = now;
    showToast('ऐप बंद करने के लिए फिर से Back दबाएं');
  }

  /* ==================== MOBILE APP BOTTOM NAV SYNC ==================== */
  function syncBottomNavActive(forcedKey) {
    if (typeof forcedKey !== 'string') forcedKey = null;
    const nav = document.getElementById('koteshwarBottomNav');
    if (!nav) return;

    const isKaryakarta = global.location.pathname.includes('karyakarta');
    if (isKaryakarta) {
      const authOverlay = document.getElementById('authOverlay');
      const authOpen = authOverlay && global.getComputedStyle(authOverlay).display !== 'none';
      nav.style.visibility = authOpen ? 'hidden' : 'visible';

      const buttons = nav.querySelectorAll('.k-bnav-item');
      buttons.forEach(b => b.classList.remove('active'));
      const activePane = document.querySelector('.portal-pane.active');
      const paneId = activePane ? activePane.id.replace('pane-', '') : 'new-declaration';
      const match = nav.querySelector(`[data-tab="${paneId}"]`);
      if (match) match.classList.add('active');
      return;
    }

    if (!forcedKey && global._kBottomNavLockUntil && Date.now() < global._kBottomNavLockUntil) {
      return;
    }

    const buttons = nav.querySelectorAll('.k-bnav-item');
    buttons.forEach(b => b.classList.remove('active'));

    if (forcedKey) {
      const forcedBtn = nav.querySelector(`[data-nav="${forcedKey}"]`);
      if (forcedBtn) forcedBtn.classList.add('active');
      return;
    }

    const secAcc = document.getElementById('section-accounting');
    const secCamp = document.getElementById('section-campaign');
    const accVisible = secAcc && secAcc.offsetParent !== null;
    const campVisible = secCamp && secCamp.offsetParent !== null;
    const accTop = accVisible ? secAcc.getBoundingClientRect().top : Infinity;
    const campTop = campVisible ? secCamp.getBoundingClientRect().top : Infinity;

    if (accVisible && (!campVisible || accTop <= 240)) {
      const accBtn = nav.querySelector('[data-nav="accounting"]');
      if (accBtn) accBtn.classList.add('active');
    } else if (campVisible && campTop <= 240) {
      const donorBtn = nav.querySelector('[data-nav="donors"]');
      if (donorBtn) donorBtn.classList.add('active');
    } else {
      const homeBtn = nav.querySelector('[data-nav="home"]');
      if (homeBtn) homeBtn.classList.add('active');
    }
  }

  /* ==================== INITIALIZATION ==================== */
  async function initCapacitorBridge() {
    if (isNativeApp()) {
      document.documentElement.classList.add('is-capacitor-app');
      document.body.classList.add('is-capacitor-android');
    }

    const { StatusBar, App, Network } = getPlugins();

    // 1. Style Android StatusBar to match header (#123F42)
    if (StatusBar) {
      try {
        await StatusBar.setOverlaysWebView({ overlay: false });
        await StatusBar.setBackgroundColor({ color: '#123F42' });
        await StatusBar.setStyle({ style: 'DARK' });
      } catch (_) {}
    }

    // 2. Intercept internal links using target="_blank" so they stay in-app
    document.addEventListener('click', (evt) => {
      const link = evt.target && evt.target.closest ? evt.target.closest('a[target="_blank"]') : null;
      if (!link || !isNativeApp()) return;
      const href = link.getAttribute('href') || '';
      if (href.startsWith('karyakarta.html') || href.startsWith('index.html')) {
        evt.preventDefault();
        hapticTap();
        global.location.href = href;
      }
    });

    // 3. Hardware Back Button & App Resume auto-refresh
    if (App && typeof App.addListener === 'function') {
      App.addListener('backButton', handleAndroidBackButton);
      App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive) {
          lastPausedAt = Date.now();
          return;
        }
        const awayMs = lastPausedAt ? (Date.now() - lastPausedAt) : 0;
        if (awayMs > 45000) {
          if (typeof global.fetchGoogleSheetData === 'function') {
            global.fetchGoogleSheetData(false);
          } else if (typeof global.refreshPortalData === 'function') {
            global.refreshPortalData(false);
          }
        }
        if (isOnlineState) flushOfflineQueue();
      });
    }

    // 4. Network Listener + Offline Sync Auto-Flush
    if (Network && typeof Network.getStatus === 'function') {
      try {
        const status = await Network.getStatus();
        isOnlineState = Boolean(status.connected);
        renderNetworkBanner();
        if (isOnlineState) flushOfflineQueue();
      } catch (_) {}

      Network.addListener('networkStatusChange', (status) => {
        const wasOffline = !isOnlineState;
        isOnlineState = Boolean(status.connected);
        renderNetworkBanner();
        if (isOnlineState && wasOffline) {
          showToast('इंटरनेट पुनः जुड़ा — डेटा सिंक हो रहा है...');
          flushOfflineQueue();
        }
      });
    } else {
      global.addEventListener('online', () => {
        isOnlineState = true;
        renderNetworkBanner();
        flushOfflineQueue();
      });
      global.addEventListener('offline', () => {
        isOnlineState = false;
        renderNetworkBanner();
      });
      renderNetworkBanner();
    }

    // 5. Keep bottom nav synced with scroll / tab changes
    const authOverlay = document.getElementById('authOverlay');
    if (authOverlay && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => syncBottomNavActive());
      obs.observe(authOverlay, { attributes: true, attributeFilter: ['style'] });
    }
    global.addEventListener('scroll', () => syncBottomNavActive(), { passive: true });
    setTimeout(syncBottomNavActive, 300);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCapacitorBridge);
  } else {
    initCapacitorBridge();
  }

  global.KoteshwarNative = {
    isNativeApp,
    isOnline: () => isOnlineState,
    getApiUrl,
    hapticTap,
    hapticSuccess,
    showToast,
    enqueueOfflineAction,
    flushOfflineQueue,
    getOfflineQueueCount: () => readOfflineQueue().length,
    shareText,
    shareReceiptImage,
    exportFileNative,
    syncBottomNavActive
  };
})(window);
