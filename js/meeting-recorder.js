/* ==========================================================================
   مسجل الاجتماع الذكي المدمج — الإصدار الثاني المحصّن مع معالج الإعداد وفحص الصوت
   - متاح من الشريط العلوي ومن لوحة الملقي ومن نافذة الأرشيف
   - نافذة إعداد تفاعلية واضحة: اختيار الوضع + فحص صلاحية الميكروفون + اختيار الجهاز + مؤشر تردد حي قبل البدء
   - مسار تسجيل أصلي مباشر للميكروفون متوافق ١٠٠٪ مع سفاري الآيفون وكروم وإيدج
   - تخزين ثنائي الطبقة (مصفوفات ثنائية في IndexedDB + نسخة ذاكرة حية احتياطية للتصفح الخاص)
   - رسائل تشخيصية صريحة وحلول خطوة بخطوة لكل حالة حظر أو نقص صلاحية (بدون أي فشل صامت)
   ========================================================================== */

(function () {
  const arDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  function toAr(n) {
    return String(n).replace(/\d/g, function (d) { return arDigits[Number(d)]; });
  }
  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, '0');
  }
  function pad6(n) {
    return String(Math.max(0, Math.floor(n))).padStart(6, '0');
  }
  function fmtTimeAr(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const raw = hrs > 0 ? (pad2(hrs) + ':' + pad2(mins) + ':' + pad2(rem)) : (pad2(mins) + ':' + pad2(rem));
    return toAr(raw);
  }
  function fmtTimePlain(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    return hrs > 0 ? (pad2(hrs) + ':' + pad2(mins) + ':' + pad2(rem)) : (pad2(mins) + ':' + pad2(rem));
  }
  function fmtSizeAr(bytes) {
    if (!bytes || bytes <= 0) return '٠ ك.ب';
    if (bytes < 1024 * 1024) return toAr(Math.max(1, Math.round(bytes / 1024))) + ' ك.ب';
    return toAr((bytes / (1024 * 1024)).toFixed(1)) + ' م.ب';
  }
  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==================== التخزين المحلي المحصّن (IndexedDB v2 + ذاكرة احتياطية) ====================
  const DB_NAME = 'StudioMeetingRecordingsDB';
  const DB_VERSION = 2;
  const STORE_META = 'recordings';
  const STORE_CHUNKS = 'audio_chunks';
  const PREF_MIC_KEY = 'studio_preferred_mic_id';
  const PREF_MODE_KEY = 'studio_preferred_rec_mode';

  // نسخة احتياطية في الذاكرة الحية لضمان عمل المسجل حتى في وضع التصفح الخاص على الآيفون
  const memoryMetaMap = new Map();
  const memoryChunksMap = new Map();

  function openRecDb() {
    return new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          const st = db.createObjectStore(STORE_META, { keyPath: 'id' });
          st.createIndex('startedAt', 'startedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
          const cst = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
          cst.createIndex('sessionId', 'sessionId', { unique: false });
        }
      };
      req.onsuccess = function (ev) { resolve(ev.target.result); };
      req.onerror = function (ev) { reject(ev.target.error || new Error('DB open failed')); };
    });
  }

  async function dbSaveMeta(sessionMeta) {
    const cleanCopy = {
      id: sessionMeta.id,
      deckCode: sessionMeta.deckCode,
      deckTitle: sessionMeta.deckTitle,
      modeLabel: sessionMeta.modeLabel,
      mimeType: sessionMeta.mimeType,
      startedAt: sessionMeta.startedAt,
      durationSec: sessionMeta.durationSec || 0,
      totalBytes: sessionMeta.totalBytes || 0,
      status: sessionMeta.status || 'recording',
      markers: Array.isArray(sessionMeta.markers) ? sessionMeta.markers.slice() : []
    };
    memoryMetaMap.set(cleanCopy.id, cleanCopy);
    try {
      const db = await openRecDb();
      return await new Promise(function (resolve) {
        const tx = db.transaction(STORE_META, 'readwrite');
        tx.objectStore(STORE_META).put(cleanCopy);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    } catch (_) {
      return false;
    }
  }

  async function dbAppendChunk(sessionId, seq, blob) {
    if (!memoryChunksMap.has(sessionId)) memoryChunksMap.set(sessionId, []);
    memoryChunksMap.get(sessionId).push(blob);
    try {
      const arrayBuffer = await blob.arrayBuffer();
      const db = await openRecDb();
      return await new Promise(function (resolve) {
        const tx = db.transaction(STORE_CHUNKS, 'readwrite');
        tx.objectStore(STORE_CHUNKS).put({
          id: sessionId + '_' + pad6(seq),
          sessionId: sessionId,
          seq: seq,
          buffer: arrayBuffer
        });
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
    } catch (_) {
      return false;
    }
  }

  async function dbListSessions() {
    const merged = new Map();
    memoryMetaMap.forEach(function (val, key) { merged.set(key, val); });
    try {
      const db = await openRecDb();
      const fromDb = await new Promise(function (resolve) {
        const tx = db.transaction(STORE_META, 'readonly');
        const req = tx.objectStore(STORE_META).getAll();
        req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
        req.onerror = function () { resolve([]); };
      });
      fromDb.forEach(function (item) { merged.set(item.id, item); });
    } catch (_) {}

    const arr = Array.from(merged.values());
    arr.sort(function (a, b) {
      return String(b.startedAt || '').localeCompare(String(a.startedAt || ''));
    });
    return arr;
  }

  async function dbGetSessionMeta(id) {
    try {
      const db = await openRecDb();
      const res = await new Promise(function (resolve) {
        const tx = db.transaction(STORE_META, 'readonly');
        const req = tx.objectStore(STORE_META).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
      if (res) return res;
    } catch (_) {}
    return memoryMetaMap.get(id) || null;
  }

  async function dbAssembleAudioBlob(recMeta) {
    const mime = (recMeta && recMeta.mimeType) ? recMeta.mimeType : 'audio/webm';
    // ١. إذا كانت القطع في الذاكرة الحية للجلسة الحالية
    if (memoryChunksMap.has(recMeta.id) && memoryChunksMap.get(recMeta.id).length > 0) {
      return new Blob(memoryChunksMap.get(recMeta.id), { type: mime });
    }
    // ٢. التوافق مع أي تسجيل قديم من الإصدار الأول
    if (Array.isArray(recMeta.chunks) && recMeta.chunks.length > 0) {
      return new Blob(recMeta.chunks, { type: mime });
    }
    // ٣. تجميع المصفوفات الثنائية من مخزن المقاطع في IndexedDB
    try {
      const db = await openRecDb();
      const rows = await new Promise(function (resolve) {
        const tx = db.transaction(STORE_CHUNKS, 'readonly');
        const store = tx.objectStore(STORE_CHUNKS);
        if (store.indexNames.contains('sessionId')) {
          const req = store.index('sessionId').getAll(recMeta.id);
          req.onsuccess = function () { resolve(Array.isArray(req.result) ? req.result : []); };
          req.onerror = function () { resolve([]); };
        } else {
          resolve([]);
        }
      });
      rows.sort(function (a, b) { return (a.seq || 0) - (b.seq || 0); });
      const parts = rows.map(function (r) { return r.buffer; }).filter(Boolean);
      return new Blob(parts, { type: mime });
    } catch (_) {
      return new Blob([], { type: mime });
    }
  }

  async function dbDeleteSession(id) {
    memoryMetaMap.delete(id);
    memoryChunksMap.delete(id);
    try {
      const db = await openRecDb();
      await new Promise(function (resolve) {
        const tx = db.transaction([STORE_META, STORE_CHUNKS], 'readwrite');
        tx.objectStore(STORE_META).delete(id);
        const cStore = tx.objectStore(STORE_CHUNKS);
        if (cStore.indexNames.contains('sessionId')) {
          const req = cStore.index('sessionId').openKeyCursor(IDBKeyRange.only(id));
          req.onsuccess = function (ev) {
            const cursor = ev.target.result;
            if (cursor) {
              cStore.delete(cursor.primaryKey);
              cursor.continue();
            }
          };
        }
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { resolve(false); };
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  // ==================== إنشاء المسجل ومركز الإعداد التفاعلي ====================
  window.initStudioMeetingRecorder = function initStudioMeetingRecorder(appBridge) {
    let localStatus = 'idle'; // 'idle' | 'recording' | 'paused'
    let activeSession = null;
    let activeChunkSeq = 0;
    let mediaRecorder = null;
    let rawStreams = [];
    let audioCtx = null;
    let analyser = null;
    let meterRaf = null;
    let tickTimer = null;

    const MAX_PART_SECONDS = 2400; // 40 دقيقة (~76,800 رمز صوتي) لضمان القبول المضمون تحت سقف 98,304 رمز في أدوات التفريغ
    const TARGET_VOICE_BITRATE = 40000; // 40 كيلوبت/ثانية (~18 ميجا للساعة الواحدة فقط مع نقاء كلام ممتاز)

    let startedEpochMs = 0;
    let accumulatedMs = 0;
    let partStartedEpochMs = 0;
    let partAccumulatedMs = 0;
    let currentPartNumber = 1;
    let activeStreamToRecord = null;
    let activeBaseModeLabel = '';
    let firstPartSessionId = null;
    let activeMeetingPartIds = [];
    let isRotatingHourlyPart = false;
    let lastSlideSig = '';
    const BRIDGE_BASE = 'http://127.0.0.1:47831';
    const bridgeUiStateBySession = new Map();
    const isFirefox = /Firefox\//i.test(navigator.userAgent);
    let nativeBridgeAvailable = false;
    let nativeDevicesInfo = null;
    let nativeSelectedRenderId = '';
    let nativeSelectedMicId = '';
    let nativeMonitorTimer = null;
    let isNativeBridgeRecording = false;
    let nativeBridgeSessionId = null;
    let nativeLiveBarsTimer = null;

    // حالة نافذة الإعداد وفحص الصوت قبل التسجيل
    let setupOpen = false;
    let selectedMode = 'mic'; // 'mic' | 'full' | 'remote'
    let preferredMicId = '';
    let micPermissionState = 'prompt'; // 'prompt' | 'granted' | 'denied' | 'unsupported'
    let stagedMicStream = null;
    let stagedSysStream = null;
    let setupAudioCtx = null;
    let setupAnalyser = null;
    let setupMeterRaf = null;
    let voiceDetectedOnce = false;

    // حالة التحكم المشترك عن بُعد
    let remoteStatus = null;
    let selectedVaultId = null;
    let vaultFilterStarsOnly = false;
    let activeBlobUrl = null;

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isMobileDevice = isIOS || /Android|Mobile/i.test(navigator.userAgent) || window.innerWidth <= 820;
    const canCaptureSystemAudio = Boolean(
      !isMobileDevice && navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'
    );

    try {
      preferredMicId = localStorage.getItem(PREF_MIC_KEY) || '';
      const savedMode = localStorage.getItem(PREF_MODE_KEY) || '';
      if (savedMode === 'full' && canCaptureSystemAudio) selectedMode = 'full';
      else selectedMode = 'mic';
    } catch (_) {}

    function getLocalElapsedSec() {
      if (localStatus === 'idle') return 0;
      const liveDelta = localStatus === 'recording' ? (Date.now() - startedEpochMs) : 0;
      return Math.max(0, Math.floor((accumulatedMs + liveDelta) / 1000));
    }

    function getPartElapsedSec() {
      if (localStatus === 'idle') return 0;
      const liveDelta = localStatus === 'recording' ? (Date.now() - partStartedEpochMs) : 0;
      return Math.max(0, Math.floor((partAccumulatedMs + liveDelta) / 1000));
    }

    function getRemoteElapsedSec() {
      if (!remoteStatus || !remoteStatus.active) return 0;
      if (remoteStatus.paused) return Math.max(0, Math.floor(remoteStatus.elapsedSec || 0));
      const driftSec = Math.max(0, Math.floor((Date.now() - (remoteStatus.updatedAt || Date.now())) / 1000));
      return Math.max(0, Math.floor((remoteStatus.elapsedSec || 0) + driftSec));
    }

    function isRemoteActive() {
      if (localStatus !== 'idle') return false;
      if (!remoteStatus || !remoteStatus.active) return false;
      if (Date.now() - (remoteStatus.updatedAt || 0) > 120000) return false;
      return true;
    }

    function createSafeMediaRecorder(stream) {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('UNSUPPORTED_MEDIARECORDER');
      }
      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus'
      ];
      for (let i = 0; i < candidates.length; i++) {
        try {
          if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidates[i])) {
            return new MediaRecorder(stream, { mimeType: candidates[i], audioBitsPerSecond: TARGET_VOICE_BITRATE });
          }
        } catch (_) {}
        try {
          if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidates[i])) {
            return new MediaRecorder(stream, { mimeType: candidates[i] });
          }
        } catch (_) {}
      }
      try {
        return new MediaRecorder(stream, { audioBitsPerSecond: TARGET_VOICE_BITRATE });
      } catch (_) {
        return new MediaRecorder(stream);
      }
    }

    function describeMediaError(err, sourceKind) {
      const name = (err && err.name) ? err.name : '';
      if (!window.isSecureContext) {
        return {
          title: 'الاتصال غير آمن لتشغيل الميكروفون',
          steps: ['افتح المنصة عبر الرابط الآمن الرسمي ليسمح المتصفح بتشغيل الميكروفون.']
        };
      }
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return {
          title: 'هذا المتصفح لا يدعم التسجيل الصوتي المباشر',
          steps: [
            isIOS
              ? 'افتح الرابط في متصفح سفاري الحديث على الآيفون (تجنب فتحه داخل متصفح مدمج داخل تطبيق محادثة).'
              : 'افتح الرابط في متصفح كروم أو إيدج الحديث لتشغيل المسجل بكامل ميزاته.'
          ]
        };
      }
      if (sourceKind === 'system') {
        if (name === 'NotAllowedError' || name === 'AbortError') {
          return {
            title: 'تم إلغاء نافذة مشاركة صوت الاجتماع',
            steps: [
              'اضغط مجدداً على زر «ربط صوت تبويب الاجتماع».',
              'اختر تبويب المتصفح المفتوح فيه الاجتماع (أو الشاشة الكاملة).',
              'فعّل خيار «مشاركة صوت التبويب» في أسفل النافذة ثم اضغط مشاركة.'
            ]
          };
        }
        return {
          title: 'تعذر التقاط صوت النظام من هذه النافذة',
          steps: [
            'تأكد من اختيار «تبويب المتصفح» أو «الشاشة الكاملة» وليس نافذة برنامج منفردة.',
            'أو اختر وضع «الميكروفون المباشر» للتسجيل فوراً دون مشاركة شاشة.'
          ]
        };
      }

      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        micPermissionState = 'denied';
        if (isIOS) {
          return {
            title: 'صلاحية الميكروفون محظورة حالياً في سفاري على الآيفون',
            steps: [
              'اضغط على أيقونة «ع ع» أو رمز إعدادات الموقع في شريط عنوان سفاري.',
              'اختر «إعدادات موقع الويب» ثم غيّر «الميكروفون» من حظر إلى «سماح».',
              'اضغط زر «إعادة فحص الميكروفون الآن ↻» بالأسفل.'
            ]
          };
        }
        return {
          title: 'المتصفح يمنع الوصول إلى الميكروفون حالياً',
          steps: [
            'اضغط على أيقونة القفل أو ضبط الموقع بجانب رابط الصفحة في أعلى المتصفح.',
            'فعّل خيار «الميكروفون» إلى «سماح».',
            'اضغط زر «إعادة فحص الميكروفون الآن ↻» بالأسفل ليبدأ المؤشر بالتحرك فوراً.'
          ]
        };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return {
          title: 'لم يعثر الجهاز على أي ميكروفون متصل',
          steps: [
            'تأكد من توصيل السماعة أو الميكروفون بالحاسوب بشكل صحيح.',
            'اضغط «إعادة فحص الميكروفون الآن ↻» بعد توصيله.'
          ]
        };
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        return {
          title: 'الميكروفون مشغول أو مقفل من برنامج آخر في النظام',
          steps: [
            'جرّب اختيار جهاز ميكروفون آخر من القائمة المنسدلة بالأسفل.',
            'أو تأكد من السماح للمتصفح بالوصول للميكروفون من إعدادات الخصوصية في نظام التشغيل.'
          ]
        };
      }
      return {
        title: 'تعذر تفعيل مصدر الصوت (' + (name || 'خطأ غير متوقع') + ')',
        steps: [
          'اضغط «إعادة فحص الميكروفون الآن ↻» أو جرّب اختيار وضع «الميكروفون المباشر».'
        ]
      };
    }

    async function queryMicPermissionQuietly() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        micPermissionState = 'unsupported';
        return;
      }
      if (navigator.permissions && navigator.permissions.query) {
        try {
          const st = await navigator.permissions.query({ name: 'microphone' });
          micPermissionState = st.state || 'prompt';
          st.onchange = function () {
            micPermissionState = st.state || 'prompt';
            renderRecorderUi();
          };
        } catch (_) {}
      }
    }

    // ==================== إدارة نافذة الإعداد وفحص الصوت الحي ====================
    function stopSetupPreviews(keepStreamsForRecording) {
      if (setupMeterRaf) {
        cancelAnimationFrame(setupMeterRaf);
        setupMeterRaf = null;
      }
      if (setupAudioCtx) {
        try { setupAudioCtx.close(); } catch (_) {}
        setupAudioCtx = null;
      }
      setupAnalyser = null;

      if (!keepStreamsForRecording) {
        if (stagedMicStream) {
          try { stagedMicStream.getTracks().forEach(function (t) { t.stop(); }); } catch (_) {}
          stagedMicStream = null;
        }
        if (stagedSysStream) {
          try { stagedSysStream.getTracks().forEach(function (t) { t.stop(); }); } catch (_) {}
          stagedSysStream = null;
        }
      }
    }

    function showSetupDiagnostic(diagObj) {
      const box = document.getElementById('rec-setup-diag');
      if (!box) return;
      if (!diagObj) {
        box.hidden = true;
        box.innerHTML = '';
        return;
      }
      const stepsHtml = (diagObj.steps || []).map(function (s, idx) {
        return `<li><strong>${toAr(idx + 1)}.</strong> ${esc(s)}</li>`;
      }).join('');
      box.innerHTML = `
        <div class="setup-diag-title">⚠ ${esc(diagObj.title)}</div>
        <ul class="setup-diag-list">${stepsHtml}</ul>
      `;
      box.hidden = false;
    }

    function startSetupSoundCheckMeter() {
      if (setupMeterRaf) cancelAnimationFrame(setupMeterRaf);
      if (setupAudioCtx) {
        try { setupAudioCtx.close(); } catch (_) {}
        setupAudioCtx = null;
      }

      const barsWrap = document.getElementById('setup-meter-bars');
      const feedbackEl = document.getElementById('setup-meter-feedback');
      if (!barsWrap) return;

      const activeTracks = [];
      if (stagedMicStream && stagedMicStream.getAudioTracks().length) {
        activeTracks.push(stagedMicStream);
      }
      if (stagedSysStream && stagedSysStream.getAudioTracks().length) {
        activeTracks.push(new MediaStream(stagedSysStream.getAudioTracks()));
      }
      if (!activeTracks.length) return;

      try {
        const AudioContextCls = window.AudioContext || window.webkitAudioContext;
        setupAudioCtx = new AudioContextCls();
        if (setupAudioCtx.state === 'suspended') {
          setupAudioCtx.resume().catch(function () {});
        }
        setupAnalyser = setupAudioCtx.createAnalyser();
        setupAnalyser.fftSize = 64;

        activeTracks.forEach(function (st) {
          const src = setupAudioCtx.createMediaStreamSource(st);
          src.connect(setupAnalyser);
        });

        const bars = barsWrap.querySelectorAll('span');
        const dataArr = new Uint8Array(setupAnalyser.frequencyBinCount);
        voiceDetectedOnce = false;
        let lastTs = 0;

        function tick(ts) {
          if (!setupOpen || !setupAnalyser) return;
          setupMeterRaf = requestAnimationFrame(tick);
          if (ts - lastTs < 65) return;
          lastTs = ts;

          setupAnalyser.getByteFrequencyData(dataArr);
          let peak = 0;
          for (let i = 0; i < 16 && i < dataArr.length; i++) {
            const v = dataArr[i];
            if (v > peak) peak = v;
            if (bars[i]) {
              const pct = Math.max(14, Math.min(100, Math.round((v / 200) * 100)));
              bars[i].style.height = pct + '%';
              bars[i].classList.toggle('hot', v > 28);
            }
          }
          if (peak > 26 && !voiceDetectedOnce) {
            voiceDetectedOnce = true;
            if (feedbackEl) {
              feedbackEl.textContent = '✓ ممتاز! الصوت واصل بوضوح والمؤشر يستجيب لصوتك الآن';
              feedbackEl.className = 'setup-meter-feedback ok';
            }
          }
        }
        setupMeterRaf = requestAnimationFrame(tick);
      } catch (_) {
        if (feedbackEl) {
          feedbackEl.textContent = '✓ الميكروفون متصل وجاهز لبدء التسجيل';
          feedbackEl.className = 'setup-meter-feedback ok';
        }
      }
    }

    async function populateMicSelectList() {
      const sel = document.getElementById('rec-setup-mic-select');
      if (!sel || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const mics = devices.filter(function (d) { return d.kind === 'audioinput'; });
        if (!mics.length) return;

        sel.innerHTML = mics.map(function (m, idx) {
          const lbl = m.label || ('ميكروفون الجهاز ' + toAr(idx + 1));
          const isSel = (preferredMicId && m.deviceId === preferredMicId) ? 'selected' : '';
          return `<option value="${esc(m.deviceId)}" ${isSel}>${esc(lbl)}</option>`;
        }).join('');

        if (stagedMicStream) {
          const curTrack = stagedMicStream.getAudioTracks()[0];
          const settings = curTrack && curTrack.getSettings ? curTrack.getSettings() : {};
          if (settings.deviceId) {
            sel.value = settings.deviceId;
          }
        }
      } catch (_) {}
    }

    async function requestAndTestMicrophone(specificDeviceId) {
      showSetupDiagnostic(null);
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showSetupDiagnostic(describeMediaError(null, 'mic'));
        renderSetupModalState();
        return false;
      }

      if (stagedMicStream) {
        try { stagedMicStream.getTracks().forEach(function (t) { t.stop(); }); } catch (_) {}
        stagedMicStream = null;
      }

      const targetDev = specificDeviceId !== undefined ? specificDeviceId : preferredMicId;
      const baseConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 24000 }
      };
      if (targetDev) {
        baseConstraints.deviceId = { ideal: targetDev };
      }

      try {
        stagedMicStream = await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
        micPermissionState = 'granted';
        const track = stagedMicStream.getAudioTracks()[0];
        const st = (track && track.getSettings) ? track.getSettings() : {};
        if (st.deviceId) {
          preferredMicId = st.deviceId;
          try { localStorage.setItem(PREF_MIC_KEY, preferredMicId); } catch (_) {}
        }
        await populateMicSelectList();
        renderSetupModalState();
        renderRecorderUi();
        startSetupSoundCheckMeter();
        return true;
      } catch (err) {
        // محاولة احتياطية بقيود صوتية أساسية تماماً في حال رفض جهاز قديم القيود المتقدمة
        if (targetDev || (err && err.name === 'OverconstrainedError')) {
          try {
            stagedMicStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            micPermissionState = 'granted';
            await populateMicSelectList();
            renderSetupModalState();
            renderRecorderUi();
            startSetupSoundCheckMeter();
            return true;
          } catch (err2) {
            showSetupDiagnostic(describeMediaError(err2, 'mic'));
            renderSetupModalState();
            renderRecorderUi();
            return false;
          }
        }
        showSetupDiagnostic(describeMediaError(err, 'mic'));
        renderSetupModalState();
        renderRecorderUi();
        return false;
      }
    }

    async function requestAndTestSystemAudio() {
      showSetupDiagnostic(null);
      if (!canCaptureSystemAudio) {
        showSetupDiagnostic({
          title: 'مشاركة صوت النظام متاحة من متصفح الحاسوب فقط',
          steps: ['استخدم وضع «الميكروفون المباشر» على هذا الجهاز، أو شغّل التسجيل على الحاسوب وتحكم به من هنا.']
        });
        return false;
      }

      if (stagedSysStream) {
        try { stagedSysStream.getTracks().forEach(function (t) { t.stop(); }); } catch (_) {}
        stagedSysStream = null;
      }

      try {
        const sys = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
          systemAudio: 'include'
        });

        const audioTracks = sys.getAudioTracks();
        if (audioTracks.length === 0) {
          // المستخدم اختار نافذة بدون صوت أو نسي تفعيل مربع مشاركة الصوت
          try { sys.getTracks().forEach(function (t) { t.stop(); }); } catch (_) {}
          stagedSysStream = null;
          showSetupDiagnostic({
            title: 'انتبه: اخترت الشاشة ولكن لم تفعّل خيار «مشاركة الصوت»!',
            steps: [
              'اضغط مجدداً على زر «ربط صوت تبويب الاجتماع» بالأسفل.',
              'اختر «تبويب المتصفح» أو «الشاشة الكاملة» (وليس نافذة منفردة).',
              'فعّل مفتاح «مشاركة صوت التبويب / النظام» في أسفل النافذة قبل الضغط على مشاركة.'
            ]
          });
          renderSetupModalState();
          return false;
        }

        stagedSysStream = sys;
        const vidTrack = sys.getVideoTracks()[0];
        if (vidTrack) {
          vidTrack.addEventListener('ended', function () {
            if (localStatus !== 'idle') {
              stopAndFinalizeRecording();
            } else {
              stagedSysStream = null;
              if (setupOpen) renderSetupModalState();
            }
          });
        }

        renderSetupModalState();
        startSetupSoundCheckMeter();
        return true;
      } catch (err) {
        showSetupDiagnostic(describeMediaError(err, 'system'));
        renderSetupModalState();
        return false;
      }
    }

    function renderSetupModalState() {
      const cardNative = document.getElementById('setup-mode-native');
      const cardMic = document.getElementById('setup-mode-mic');
      const cardFull = document.getElementById('setup-mode-full');
      const cardRemote = document.getElementById('setup-mode-remote');
      const nativeStepBox = document.getElementById('setup-step-native-box');
      const sysStepBox = document.getElementById('setup-step-sys-box');
      const micStepBox = document.getElementById('setup-step-mic-box');
      const remoteStepBox = document.getElementById('setup-step-remote-box');

      if (!cardMic) return;

      if (cardNative) cardNative.hidden = !nativeBridgeAvailable;
      if (cardFull) cardFull.hidden = !canCaptureSystemAudio || nativeBridgeAvailable;
      if (cardRemote) cardRemote.hidden = canCaptureSystemAudio;

      if (cardNative) cardNative.classList.toggle('selected', selectedMode === 'native');
      cardMic.classList.toggle('selected', selectedMode === 'mic');
      if (cardFull) cardFull.classList.toggle('selected', selectedMode === 'full');
      if (cardRemote) cardRemote.classList.toggle('selected', selectedMode === 'remote');

      const isNativeChoice = (selectedMode === 'native') && nativeBridgeAvailable;
      const isRemoteChoice = (selectedMode === 'remote');
      if (nativeStepBox) nativeStepBox.hidden = !isNativeChoice;
      if (micStepBox) micStepBox.hidden = isRemoteChoice || isNativeChoice;
      if (sysStepBox) sysStepBox.hidden = (selectedMode !== 'full') || !canCaptureSystemAudio || nativeBridgeAvailable;
      if (remoteStepBox) remoteStepBox.hidden = !isRemoteChoice;

      // حالة الميكروفون
      const micBadge = document.getElementById('setup-mic-badge');
      const micTestBtn = document.getElementById('btn-setup-test-mic');
      const micReadyArea = document.getElementById('setup-mic-ready-area');
      const micReady = Boolean(stagedMicStream && stagedMicStream.getAudioTracks().length > 0);

      if (micReady) {
        micBadge.textContent = '✓ متصل ويعمل';
        micBadge.className = 'setup-status-pill ok';
        micTestBtn.textContent = 'إعادة فحص الميكروفون ↻';
        micTestBtn.className = 'icon-act-btn';
        micReadyArea.hidden = false;
      } else if (micPermissionState === 'denied') {
        micBadge.textContent = 'محظور من المتصفح';
        micBadge.className = 'setup-status-pill err';
        micTestBtn.textContent = 'إعادة فحص الميكروفون الآن ↻';
        micTestBtn.className = 'btn-create-deck-go';
        micReadyArea.hidden = true;
      } else {
        micBadge.textContent = 'بانتظار التفعيل';
        micBadge.className = 'setup-status-pill warn';
        micTestBtn.textContent = '١. تفعيل الميكروفون واختبار الصوت الآن';
        micTestBtn.className = 'btn-create-deck-go';
        micReadyArea.hidden = true;
      }

      // حالة صوت النظام في وضع الاجتماع الكامل
      const sysBadge = document.getElementById('setup-sys-badge');
      const sysBtn = document.getElementById('btn-setup-link-sys');
      const sysReady = Boolean(stagedSysStream && stagedSysStream.getAudioTracks().length > 0);
      if (sysBadge && sysBtn) {
        if (sysReady) {
          sysBadge.textContent = '✓ تم ربط صوت المتحدثين';
          sysBadge.className = 'setup-status-pill ok';
          sysBtn.textContent = 'تغيير التبويب المشارك ↻';
          sysBtn.className = 'icon-act-btn';
        } else {
          sysBadge.textContent = 'خطوة مطلوبة لصوت الحضور';
          sysBadge.className = 'setup-status-pill warn';
          sysBtn.textContent = '٢. اختيار تبويب الاجتماع وتفعيل مشاركة الصوت';
          sysBtn.className = 'btn-add-mini';
        }
      }

      // زر الانطلاق الرئيسي في أسفل النافذة
      const goBtn = document.getElementById('btn-setup-start-now');
      if (goBtn) {
        if (isNativeChoice) {
          goBtn.textContent = '● ابدأ تسجيل الاجتماع الشامل الآن (سيجنال + الميكروفون)';
        } else if (selectedMode === 'remote') {
          goBtn.textContent = '● إرسال أمر بدء التسجيل إلى الحاسوب المفتوح';
        } else if (selectedMode === 'full') {
          goBtn.textContent = (micReady && sysReady)
            ? '● ابدأ تسجيل الاجتماع الكامل الآن'
            : '● تفعيل الصوت وبدء تسجيل الاجتماع الآن';
        } else {
          goBtn.textContent = micReady
            ? '● ابدأ تسجيل الاجتماع الآن (الميكروفون جاهز ✓)'
            : '● السماح بالميكروفون وبدء التسجيل الآن';
        }
      }
    }

    function applyBarsLevel(barsId, peak) {
      const wrap = document.getElementById(barsId);
      if (!wrap) return;
      const bars = wrap.querySelectorAll('span');
      const norm = Math.min(1, Math.sqrt(Math.max(0, peak || 0)) * 1.45);
      for (let i = 0; i < bars.length; i++) {
        const wave = 0.45 + 0.55 * Math.abs(Math.sin((i + 1) * 0.65));
        const pct = Math.max(14, Math.min(100, Math.round(14 + norm * wave * 86)));
        bars[i].style.height = pct + '%';
        bars[i].classList.toggle('hot', norm > 0.14);
      }
    }

    function stopNativeMonitorPolling(notifyServer) {
      if (nativeMonitorTimer) {
        clearInterval(nativeMonitorTimer);
        nativeMonitorTimer = null;
      }
      if (notifyServer && nativeBridgeAvailable) {
        fetch(BRIDGE_BASE + '/api/native-rec/stop-monitor', { method: 'POST' }).catch(function () {});
      }
    }

    function startNativeMonitorPolling() {
      stopNativeMonitorPolling(false);
      if (!nativeBridgeAvailable || !setupOpen || selectedMode !== 'native') return;

      let sysSeen = false;
      let micSeen = false;

      nativeMonitorTimer = setInterval(async function () {
        if (!setupOpen || selectedMode !== 'native' || !nativeBridgeAvailable) {
          stopNativeMonitorPolling(false);
          return;
        }
        try {
          const res = await fetch(BRIDGE_BASE + '/api/native-rec/levels?monitor=1');
          if (!res.ok) return;
          const d = await res.json();
          applyBarsLevel('native-sys-bars', d.sysPeak || 0);
          applyBarsLevel('native-mic-bars', d.micPeak || 0);

          const sysHint = document.getElementById('native-sys-hint');
          const micHint = document.getElementById('native-mic-hint');
          if ((d.sysPeak || 0) > 0.008 && !sysSeen) {
            sysSeen = true;
            if (sysHint) {
              sysHint.textContent = '✓ ممتاز! صوت الحاضرين من الجهاز واصل بوضوح الآن';
              sysHint.className = 'setup-meter-feedback ok';
            }
          }
          if ((d.micPeak || 0) > 0.012 && !micSeen) {
            micSeen = true;
            if (micHint) {
              micHint.textContent = '✓ ممتاز! صوت الميكروفون واصل بوضوح الآن';
              micHint.className = 'setup-meter-feedback ok';
            }
          }
        } catch (_) {}
      }, 240);
    }

    async function probeNativeBridgeDevices(reqRenderId, reqMicId) {
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 1800) : null;
        const qs = [];
        if (reqRenderId) qs.push('renderId=' + encodeURIComponent(reqRenderId));
        if (reqMicId) qs.push('micId=' + encodeURIComponent(reqMicId));
        const url = BRIDGE_BASE + '/api/native-rec/devices' + (qs.length ? ('?' + qs.join('&')) : '');
        const res = await fetch(url, ctrl ? { signal: ctrl.signal } : {});
        if (timer) clearTimeout(timer);
        if (!res.ok) return false;
        const data = await res.json();
        if (!data || !data.ok) return false;

        nativeBridgeAvailable = true;
        nativeDevicesInfo = data;
        nativeSelectedRenderId = reqRenderId || data.defaultRenderId || '';
        nativeSelectedMicId = reqMicId || data.defaultMicId || '';

        const spkSel = document.getElementById('rec-setup-native-speaker');
        if (spkSel && Array.isArray(data.renders)) {
          spkSel.innerHTML = data.renders.map(function (r) {
            const sel = r.id === nativeSelectedRenderId ? 'selected' : '';
            return `<option value="${esc(r.id)}" ${sel}>${esc(r.displayName)}</option>`;
          }).join('');
        }

        const micSel = document.getElementById('rec-setup-native-mic');
        if (micSel && Array.isArray(data.mics)) {
          micSel.innerHTML = data.mics.map(function (m) {
            const sel = m.id === nativeSelectedMicId ? 'selected' : '';
            return `<option value="${esc(m.id)}" ${sel}>${esc(m.displayName)}</option>`;
          }).join('');
        }
        return true;
      } catch (_) {
        nativeBridgeAvailable = false;
        return false;
      }
    }

    async function openSetupModal() {
      if (localStatus !== 'idle' || isRemoteActive()) {
        if (appBridge.ensurePresenterView) appBridge.ensurePresenterView();
        return;
      }
      setupOpen = true;
      showSetupDiagnostic(null);
      const modal = document.getElementById('rec-setup-modal');
      if (modal) modal.hidden = false;

      const feedbackEl = document.getElementById('setup-meter-feedback');
      if (feedbackEl) {
        feedbackEl.textContent = 'تحدث الآن بصوتك الطبيعي للتأكد من تحرك المؤشر الأخضر...';
        feedbackEl.className = 'setup-meter-feedback';
      }

      if (!isMobileDevice) {
        const hasNative = await probeNativeBridgeDevices(nativeSelectedRenderId, nativeSelectedMicId);
        if (hasNative) {
          selectedMode = 'native';
          stopSetupPreviews(false);
          renderSetupModalState();
          startNativeMonitorPolling();
          return;
        }
      }

      await queryMicPermissionQuietly();
      renderSetupModalState();

      // إذا كان المستخدم قد منح صلاحية الميكروفون سابقاً، نشغّل اختبار الصوت تلقائياً فور فتح النافذة!
      if (micPermissionState === 'granted' && selectedMode !== 'remote' && selectedMode !== 'native') {
        await requestAndTestMicrophone(preferredMicId);
      }
    }

    function closeSetupModal(keepStreams) {
      setupOpen = false;
      stopNativeMonitorPolling(!keepStreams);
      stopSetupPreviews(Boolean(keepStreams));
      const modal = document.getElementById('rec-setup-modal');
      if (modal) modal.hidden = true;
    }

    // ==================== بدء التسجيل الفعلي المحصّن ====================
    async function startVerifiedRecording() {
      if (localStatus !== 'idle') return;

      if (selectedMode === 'native' && nativeBridgeAvailable) {
        showSetupDiagnostic(null);
        try {
          const deckMeta = appBridge.getDeckMeta();
          const spkSel = document.getElementById('rec-setup-native-speaker');
          const micSel = document.getElementById('rec-setup-native-mic');
          const cloakChk = document.getElementById('chk-native-cloak');

          nativeSelectedRenderId = spkSel ? spkSel.value : nativeSelectedRenderId;
          nativeSelectedMicId = micSel ? micSel.value : nativeSelectedMicId;
          const enableCloak = cloakChk ? Boolean(cloakChk.checked) : false;

          const startRes = await fetch(BRIDGE_BASE + '/api/native-rec/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              deckCode: deckMeta.code,
              deckTitle: deckMeta.title || deckMeta.code,
              renderId: nativeSelectedRenderId,
              micId: nativeSelectedMicId,
              includeMic: true,
              enableVoiceCloak: enableCloak
            })
          });
          const startData = await startRes.json();
          if (!startRes.ok || !startData || !startData.ok) {
            throw new Error((startData && startData.message) || 'تعذر تشغيل التسجيل الشامل من الجسر المحلي.');
          }

          closeSetupModal(true);

          isNativeBridgeRecording = true;
          nativeBridgeSessionId = startData.sessionId;
          currentPartNumber = 1;
          firstPartSessionId = startData.sessionId;
          activeMeetingPartIds = [startData.sessionId];
          startedEpochMs = Date.now();
          accumulatedMs = 0;
          partStartedEpochMs = Date.now();
          partAccumulatedMs = 0;

          const firstMarker = buildCurrentSlideMarker('slide', '');
          firstMarker.sec = 0;
          const sessionObj = {
            id: startData.sessionId,
            deckCode: deckMeta.code,
            deckTitle: deckMeta.title || deckMeta.code,
            modeLabel: 'يسجّل (سيجنال/الجهاز + صوتي)',
            mimeType: startData.mimeType || 'audio/mpeg',
            startedAt: new Date().toISOString(),
            durationSec: 0,
            totalBytes: 0,
            status: 'recording',
            markers: [firstMarker]
          };

          memoryChunksMap.set(sessionObj.id, []);
          activeSession = sessionObj;
          const ctxNow = appBridge.getCurrentSlideContext();
          lastSlideSig = ctxNow.flatIndex + ':' + ctxNow.revealedCount;
          localStatus = 'recording';

          await dbSaveMeta(sessionObj);
          await refreshSavedBadgeCount();

          if (nativeLiveBarsTimer) clearInterval(nativeLiveBarsTimer);
          nativeLiveBarsTimer = setInterval(async function () {
            if (!isNativeBridgeRecording || localStatus === 'idle') return;
            try {
              const r = await fetch(BRIDGE_BASE + '/api/native-rec/levels');
              if (!r.ok) return;
              const lv = await r.json();
              const bars = document.querySelectorAll('#rec-level-bars span');
              if (bars.length) {
                if (localStatus === 'paused') {
                  bars.forEach(function (b) { b.style.height = '4px'; });
                } else {
                  const combined = Math.max(lv.sysPeak || 0, lv.micPeak || 0);
                  const norm = Math.min(1, Math.sqrt(combined) * 1.45);
                  const factors = [0.55, 1.0, 0.8, 0.6];
                  bars.forEach(function (b, idx) {
                    const h = Math.max(4, Math.round(4 + norm * 14 * factors[idx % 4]));
                    b.style.height = h + 'px';
                  });
                }
              }
            } catch (_) {}
          }, 320);

          tickTimer = setInterval(function () {
            renderRecorderUi();
            if (getLocalElapsedSec() % 5 === 0) {
              broadcastLocalStatus();
            }
          }, 1000);

          const autoGoPres = document.getElementById('chk-setup-go-presenter');
          if ((!autoGoPres || autoGoPres.checked) && appBridge.ensurePresenterView) {
            appBridge.ensurePresenterView();
          }

          broadcastLocalStatus();
          renderRecorderUi();
          appBridge.showToast('● بدأ التسجيل الشامل لسيجنال والميكروفون والفهرسة التلقائية بنجاح');
          return;
        } catch (err) {
          showSetupDiagnostic({
            title: 'تعذر بدء التسجيل الشامل من الجسر المحلي',
            steps: [
              (err && err.message) ? err.message : 'تحقق من تشغيل الخدمة الجانبية في أنتي جرافيتي.',
              'أو اختر وضع «الميكروفون المباشر» للتسجيل الفوري.'
            ]
          });
          return;
        }
      }

      if (selectedMode === 'remote') {
        const cl = appBridge.getCloud();
        if (cl && cl.pushRecorderCommand) {
          cl.pushRecorderCommand('start_mic');
          closeSetupModal(false);
          if (appBridge.ensurePresenterView) appBridge.ensurePresenterView();
          appBridge.showToast('تم إرسال أمر بدء التسجيل إلى الحاسوب المفتوح');
        } else {
          showSetupDiagnostic({
            title: 'تعذر الاتصال السحابي بالحاسوب حالياً',
            steps: ['تأكد من اتصال الإنترنت ومن فتح نفس الأجندة على الحاسوب، أو اختر «الميكروفون المباشر» للتسجيل على هذا الجهاز.']
          });
        }
        return;
      }

      showSetupDiagnostic(null);

      // ١. التأكد من جاهزية الميكروفون
      if (!stagedMicStream || stagedMicStream.getAudioTracks().length === 0) {
        const okMic = await requestAndTestMicrophone(preferredMicId);
        if (!okMic && (!stagedSysStream || stagedSysStream.getAudioTracks().length === 0)) {
          return; // يبقى داخل نافذة الإعداد مع عرض سبب المشكلة وخطوات الحل بوضوح
        }
      }

      // ٢. في وضع الاجتماع الكامل، التأكد من ربط صوت النظام إن لم يكن مربوطاً بعد
      if (selectedMode === 'full' && canCaptureSystemAudio) {
        if (!stagedSysStream || stagedSysStream.getAudioTracks().length === 0) {
          const okSys = await requestAndTestSystemAudio();
          if (!okSys) {
            return; // يعرض التنبيه داخل نافذة الإعداد ليفعّل مشاركة الصوت أو يختار الميكروفون فقط
          }
        }
      }

      try {
        try { localStorage.setItem(PREF_MODE_KEY, selectedMode); } catch (_) {}

        const useMic = stagedMicStream && stagedMicStream.getAudioTracks().length > 0 ? stagedMicStream : null;
        const useSys = (selectedMode === 'full' && stagedSysStream && stagedSysStream.getAudioTracks().length > 0)
          ? stagedSysStream
          : null;

        // نقل ملكية المسارات الصوتية من نافذة الإعداد إلى جلسة التسجيل النشطة
        stagedMicStream = null;
        stagedSysStream = null;
        closeSetupModal(true);

        rawStreams = [];
        if (useMic) rawStreams.push(useMic);
        if (useSys) rawStreams.push(useSys);

        let streamToRecord = null;
        let modeLabel = 'يسجّل (الميكروفون)';

        const AudioContextCls = window.AudioContext || window.webkitAudioContext;

        if (useMic && useSys && AudioContextCls) {
          // دمج صوت الميكروفون + صوت المتحدثين في مسار واحد
          audioCtx = new AudioContextCls();
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume();
          }
          const dest = audioCtx.createMediaStreamDestination();
          try { dest.channelCount = 1; } catch (_) {}
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 64;

          const micSrc = audioCtx.createMediaStreamSource(useMic);
          micSrc.connect(dest);
          micSrc.connect(analyser);

          const sysAudioOnly = new MediaStream(useSys.getAudioTracks());
          const sysSrc = audioCtx.createMediaStreamSource(sysAudioOnly);
          sysSrc.connect(dest);
          sysSrc.connect(analyser);

          streamToRecord = new MediaStream(dest.stream.getAudioTracks());
          modeLabel = 'يسجّل (صوتي + الحضور)';
        } else {
          // التسجيل المباشر الأصلي من المسار الصوتي بدون أي مسار فيديو
          const pureAudioTracks = (useMic ? useMic.getAudioTracks() : useSys.getAudioTracks());
          streamToRecord = new MediaStream(pureAudioTracks);
          modeLabel = useMic ? 'يسجّل (الميكروفون)' : 'يسجّل (صوت الحضور)';

          if (AudioContextCls) {
            try {
              audioCtx = new AudioContextCls();
              if (audioCtx.state === 'suspended') {
                audioCtx.resume().catch(function () {});
              }
              analyser = audioCtx.createAnalyser();
              analyser.fftSize = 64;
              const meterSrc = audioCtx.createMediaStreamSource(streamToRecord);
              meterSrc.connect(analyser);
            } catch (_) {
              analyser = null;
            }
          }
        }

        activeStreamToRecord = streamToRecord;
        activeBaseModeLabel = modeLabel;
        currentPartNumber = 1;
        firstPartSessionId = null;
        activeMeetingPartIds = [];
        isRotatingHourlyPart = false;
        startedEpochMs = Date.now();
        accumulatedMs = 0;

        await launchRecorderForPart(1);
        startLiveBarMeter();

        tickTimer = setInterval(function () {
          if (localStatus === 'recording' && !isRotatingHourlyPart && getPartElapsedSec() >= MAX_PART_SECONDS) {
            rotateToNextHourlyWebPart();
          }
          renderRecorderUi();
          if (getLocalElapsedSec() % 5 === 0) {
            broadcastLocalStatus();
          }
        }, 1000);

        const autoGoPres = document.getElementById('chk-setup-go-presenter');
        if ((!autoGoPres || autoGoPres.checked) && appBridge.ensurePresenterView) {
          appBridge.ensurePresenterView();
        }

        broadcastLocalStatus();
        renderRecorderUi();
        appBridge.showToast('● بدأ التسجيل والفهرسة التلقائية للشرائح بنجاح');
      } catch (err) {
        cleanupMediaResources();
        localStatus = 'idle';
        renderRecorderUi();
        setupOpen = true;
        const modal = document.getElementById('rec-setup-modal');
        if (modal) modal.hidden = false;
        showSetupDiagnostic(describeMediaError(err, 'mic'));
        renderSetupModalState();
      }
    }

    // ==================== وظائف التسجيل الحي والمزامنة ====================
    function broadcastLocalStatus() {
      const cl = appBridge.getCloud();
      if (!cl || !cl.pushRecorderStatus) return;
      if (localStatus === 'idle') {
        cl.pushRecorderStatus({
          active: false,
          paused: false,
          elapsedSec: 0,
          starsCount: 0,
          modeLabel: ''
        });
      } else {
        const stars = activeSession ? activeSession.markers.filter(function (m) { return m.kind === 'star'; }).length : 0;
        cl.pushRecorderStatus({
          active: true,
          paused: localStatus === 'paused',
          elapsedSec: getLocalElapsedSec(),
          starsCount: stars,
          modeLabel: activeSession ? activeSession.modeLabel : ''
        });
      }
    }

    async function launchRecorderForPart(partNum) {
      const recInstance = createSafeMediaRecorder(activeStreamToRecord);
      const deckMeta = appBridge.getDeckMeta();
      partStartedEpochMs = Date.now();
      partAccumulatedMs = 0;

      const firstMarker = buildCurrentSlideMarker('slide', '');
      firstMarker.sec = 0;

      const sessionId = 'rec-' + Date.now() + '-p' + partNum + '-' + Math.random().toString(36).slice(2, 6);
      if (partNum === 1) firstPartSessionId = sessionId;
      activeMeetingPartIds.push(sessionId);

      const titleWithPart = partNum > 1
        ? ((deckMeta.title || deckMeta.code) + ' — الجزء ' + toAr(partNum))
        : (deckMeta.title || deckMeta.code);

      const labelWithPart = partNum > 1
        ? (activeBaseModeLabel + ' • ج' + toAr(partNum))
        : activeBaseModeLabel;

      const sessionObj = {
        id: sessionId,
        deckCode: deckMeta.code,
        deckTitle: titleWithPart,
        modeLabel: labelWithPart,
        mimeType: recInstance.mimeType || (isIOS ? 'audio/mp4' : 'audio/webm'),
        startedAt: new Date().toISOString(),
        durationSec: 0,
        totalBytes: 0,
        status: 'recording',
        markers: [firstMarker]
      };

      let localSeq = 0;
      memoryChunksMap.set(sessionId, []);
      activeSession = sessionObj;
      activeChunkSeq = 0;
      mediaRecorder = recInstance;

      const ctxNow = appBridge.getCurrentSlideContext();
      lastSlideSig = ctxNow.flatIndex + ':' + ctxNow.revealedCount;
      localStatus = 'recording';

      await dbSaveMeta(sessionObj);
      await refreshSavedBadgeCount();

      recInstance.ondataavailable = async function (ev) {
        if (ev.data && ev.data.size > 0) {
          localSeq += 1;
          sessionObj.totalBytes = (sessionObj.totalBytes || 0) + ev.data.size;
          if (activeSession && activeSession.id === sessionObj.id) {
            sessionObj.durationSec = getPartElapsedSec();
          }
          await dbAppendChunk(sessionObj.id, localSeq, ev.data);
          await dbSaveMeta(sessionObj);
        }
      };

      recInstance.onstop = async function () {
        sessionObj.status = 'completed';
        await dbSaveMeta(sessionObj);
        await refreshSavedBadgeCount();

        // إذا كان الإيقاف نهائياً من المستخدم وليس تدوير الساعة التلقائي
        if (!sessionObj._rotatedSilently) {
          const savedId = sessionObj.id;
          const completedParts = activeMeetingPartIds.length ? activeMeetingPartIds.slice() : [savedId];
          activeMeetingPartIds = [];
          activeSession = null;
          localStatus = 'idle';
          cleanupMediaResources();
          broadcastLocalStatus();
          renderRecorderUi();
          appBridge.showToast('✓ تم حفظ تسجيل الاجتماع والفهرس الزمني — جاري بدء التفريغ الآلي...');
          openVaultModal(savedId);
          sendRecordingToAntigravity(completedParts, sessionObj, true);
        }
      };

      recInstance.start(3000);
    }

    async function rotateToNextHourlyWebPart() {
      if (isRotatingHourlyPart || localStatus !== 'recording' || !activeStreamToRecord) return;
      isRotatingHourlyPart = true;
      try {
        const finishedPart = currentPartNumber;
        const finishedSession = activeSession;
        const oldRecorder = mediaRecorder;

        if (finishedPart === 1 && firstPartSessionId && finishedSession) {
          const deckMeta = appBridge.getDeckMeta();
          finishedSession.deckTitle = (deckMeta.title || deckMeta.code) + ' — الجزء ١';
        }
        if (finishedSession) {
          finishedSession.durationSec = Math.max(finishedSession.durationSec || 1, getPartElapsedSec());
          finishedSession._rotatedSilently = true;
        }

        currentPartNumber = finishedPart + 1;
        await launchRecorderForPart(currentPartNumber);

        try {
          if (oldRecorder && oldRecorder.state !== 'inactive') {
            oldRecorder.stop();
          }
        } catch (_) {}

        renderRecorderUi();
        appBridge.showToast('✓ تم حفظ الجزء ' + toAr(finishedPart) + ' تلقائياً للتفريغ وبدأ الجزء ' + toAr(currentPartNumber));
      } finally {
        isRotatingHourlyPart = false;
      }
    }

    function buildCurrentSlideMarker(kind, customNote) {
      const ctx = appBridge.getCurrentSlideContext();
      return {
        id: 'mk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        sec: getPartElapsedSec(),
        kind: kind,
        slideIndex: ctx.flatIndex,
        sectionLabel: ctx.sectionLabel || '',
        slideTitle: ctx.slideTitle || '',
        itemTitle: ctx.activeItemTitle || '',
        note: customNote || ''
      };
    }

    async function refreshSavedBadgeCount() {
      const list = await dbListSessions();
      const countTxt = toAr(list.length);
      const topBtn = document.getElementById('top-recordings-count');
      const barBtn = document.getElementById('bar-recordings-count');
      if (topBtn) topBtn.textContent = countTxt;
      if (barBtn) barBtn.textContent = countTxt;
    }

    function renderRecorderUi() {
      const idleWrap = document.getElementById('rec-bar-idle');
      const activeWrap = document.getElementById('rec-bar-active');
      const bottomBar = document.querySelector('.presenter-bottom-bar');
      const quickStarBtn = document.getElementById('btn-p-quick-star');
      const topRecBtn = document.getElementById('btn-open-rec-setup-top');
      const topRecLabel = document.getElementById('top-rec-btn-label');
      const topLivePill = document.getElementById('top-live-rec-pill');
      const topLiveText = document.getElementById('top-live-rec-text');
      const idleReadiness = document.getElementById('rec-idle-readiness');
      const quickMicBtn = document.getElementById('btn-rec-quick-mic');

      const remoteOn = isRemoteActive();
      const anyActive = (localStatus !== 'idle') || remoteOn;

      if (topLivePill && topLiveText) {
        topLivePill.hidden = !anyActive;
        if (localStatus !== 'idle') {
          topLiveText.textContent = (localStatus === 'paused' ? 'متوقف ' : 'يسجّل ') + fmtTimeAr(getLocalElapsedSec());
        } else if (remoteOn) {
          topLiveText.textContent = 'يسجّل ' + fmtTimeAr(getRemoteElapsedSec());
        }
      }

      if (topRecBtn && topRecLabel) {
        topRecBtn.classList.toggle('is-live', anyActive);
        if (localStatus !== 'idle') {
          const p = localStatus === 'paused';
          topRecLabel.textContent = (p ? 'متوقف مؤقتاً • ' : 'التسجيل جارٍ الآن • ') + fmtTimeAr(getLocalElapsedSec());
        } else if (remoteOn) {
          topRecLabel.textContent = 'يسجّل على الحاسوب • ' + fmtTimeAr(getRemoteElapsedSec());
        } else {
          topRecLabel.textContent = 'تسجيل الاجتماع وفحص الصوت';
        }
      }

      if (!idleWrap || !activeWrap) return;

      idleWrap.hidden = anyActive;
      activeWrap.hidden = !anyActive;

      if (idleReadiness) {
        if (micPermissionState === 'granted') {
          idleReadiness.textContent = '✓ الميكروفون جاهز • يفهرس الشرائح تلقائياً';
          idleReadiness.className = 'rec-idle-hint ready';
        } else if (micPermissionState === 'denied') {
          idleReadiness.textContent = '⚠ الميكروفون محظور — اضغط «إعداد وبدء التسجيل» لطريقة التفعيل';
          idleReadiness.className = 'rec-idle-hint denied';
        } else {
          idleReadiness.textContent = 'اضغط «إعداد وبدء التسجيل» لاختبار الميكروفون وضبط الصوت قبل البدء';
          idleReadiness.className = 'rec-idle-hint';
        }
      }

      if (quickMicBtn) {
        quickMicBtn.hidden = (micPermissionState !== 'granted');
      }

      if (bottomBar && quickStarBtn) {
        quickStarBtn.hidden = !anyActive;
        bottomBar.classList.toggle('has-star-btn', anyActive);
      }

      if (!anyActive) return;

      const dotEl = document.getElementById('rec-live-dot');
      const statusLbl = document.getElementById('rec-live-label');
      const timerEl = document.getElementById('rec-live-timer');
      const pauseBtn = document.getElementById('btn-rec-pause');
      const meterWrap = document.getElementById('rec-level-bars');

      if (localStatus !== 'idle') {
        const isPaused = localStatus === 'paused';
        dotEl.classList.toggle('paused', isPaused);
        statusLbl.textContent = isPaused ? 'متوقف مؤقتاً' : (activeSession.modeLabel || 'يسجّل الآن');
        timerEl.textContent = fmtTimeAr(getLocalElapsedSec());
        pauseBtn.textContent = isPaused ? '● استئناف' : '❚❚ مؤقت';
        if (meterWrap) meterWrap.hidden = isPaused;
      } else if (remoteOn) {
        const isPaused = Boolean(remoteStatus.paused);
        dotEl.classList.toggle('paused', isPaused);
        statusLbl.textContent = isPaused ? 'متوقف على الحاسوب' : 'يسجّل على الحاسوب';
        timerEl.textContent = fmtTimeAr(getRemoteElapsedSec());
        pauseBtn.textContent = isPaused ? '● استئناف' : '❚❚ مؤقت';
        if (meterWrap) meterWrap.hidden = true;
      }
    }

    function startLiveBarMeter() {
      const bars = document.querySelectorAll('#rec-level-bars span');
      if (!analyser || !bars.length) return;
      const dataArr = new Uint8Array(analyser.frequencyBinCount);
      let lastDraw = 0;

      function loop(ts) {
        if (localStatus === 'idle') return;
        meterRaf = requestAnimationFrame(loop);
        if (ts - lastDraw < 85) return;
        lastDraw = ts;
        if (localStatus === 'paused') {
          bars.forEach(function (b) { b.style.height = '4px'; });
          return;
        }
        analyser.getByteFrequencyData(dataArr);
        let sum = 0;
        for (let i = 0; i < 20 && i < dataArr.length; i++) sum += dataArr[i];
        const avg = sum / 20;
        const norm = Math.min(1, avg / 90);
        const factors = [0.55, 1.0, 0.8, 0.6];
        bars.forEach(function (b, idx) {
          const h = Math.max(4, Math.round(4 + norm * 14 * factors[idx % 4]));
          b.style.height = h + 'px';
        });
      }
      meterRaf = requestAnimationFrame(loop);
    }

    function cleanupMediaResources() {
      if (meterRaf) {
        cancelAnimationFrame(meterRaf);
        meterRaf = null;
      }
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      rawStreams.forEach(function (st) {
        try {
          st.getTracks().forEach(function (t) { t.stop(); });
        } catch (_) {}
      });
      rawStreams = [];
      if (audioCtx) {
        try { audioCtx.close(); } catch (_) {}
        audioCtx = null;
      }
      activeStreamToRecord = null;
      analyser = null;
      mediaRecorder = null;
    }

    async function togglePauseResume() {
      if (isNativeBridgeRecording && localStatus !== 'idle') {
        const wantPause = (localStatus === 'recording');
        try {
          await fetch(BRIDGE_BASE + '/api/native-rec/' + (wantPause ? 'pause' : 'resume'), { method: 'POST' });
          const now = Date.now();
          if (wantPause) {
            accumulatedMs += (now - startedEpochMs);
            partAccumulatedMs += (now - partStartedEpochMs);
            localStatus = 'paused';
            appBridge.showToast('❚❚ تم إيقاف التسجيل مؤقتاً');
          } else {
            startedEpochMs = now;
            partStartedEpochMs = now;
            localStatus = 'recording';
            appBridge.showToast('● استؤنف التسجيل');
          }
          broadcastLocalStatus();
          renderRecorderUi();
        } catch (_) {}
        return;
      }

      if (localStatus === 'recording' && mediaRecorder) {
        try {
          if (mediaRecorder.state === 'recording') {
            mediaRecorder.pause();
            const now = Date.now();
            accumulatedMs += (now - startedEpochMs);
            partAccumulatedMs += (now - partStartedEpochMs);
            localStatus = 'paused';
            broadcastLocalStatus();
            renderRecorderUi();
            appBridge.showToast('❚❚ تم إيقاف التسجيل مؤقتاً');
          }
        } catch (_) {}
      } else if (localStatus === 'paused' && mediaRecorder) {
        try {
          if (mediaRecorder.state === 'paused') {
            mediaRecorder.resume();
            const now = Date.now();
            startedEpochMs = now;
            partStartedEpochMs = now;
            localStatus = 'recording';
            broadcastLocalStatus();
            renderRecorderUi();
            appBridge.showToast('● استؤنف التسجيل');
          }
        } catch (_) {}
      } else if (isRemoteActive()) {
        const cl = appBridge.getCloud();
        if (cl && cl.pushRecorderCommand) {
          cl.pushRecorderCommand(remoteStatus.paused ? 'resume' : 'pause');
        }
      }
    }

    async function stopAndFinalizeRecording() {
      if (isNativeBridgeRecording && localStatus !== 'idle') {
        if (nativeLiveBarsTimer) {
          clearInterval(nativeLiveBarsTimer);
          nativeLiveBarsTimer = null;
        }
        if (tickTimer) {
          clearInterval(tickTimer);
          tickTimer = null;
        }
        if (localStatus === 'recording') {
          const now = Date.now();
          accumulatedMs += (now - startedEpochMs);
          partAccumulatedMs += (now - partStartedEpochMs);
        }

        const finalizedSession = activeSession;
        const savedId = finalizedSession ? finalizedSession.id : nativeBridgeSessionId;
        if (finalizedSession) {
          finalizedSession.durationSec = Math.max(finalizedSession.durationSec || 1, Math.floor(accumulatedMs / 1000));
          finalizedSession.status = 'completed';
        }

        isNativeBridgeRecording = false;
        nativeBridgeSessionId = null;
        activeSession = null;
        localStatus = 'idle';
        broadcastLocalStatus();
        renderRecorderUi();
        appBridge.showToast('✓ تم إيقاف التسجيل — جاري حفظ الصوت وتجهيز التفريغ الفوري...');

        try {
          const stopRes = await fetch(BRIDGE_BASE + '/api/native-rec/stop', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sessionId: savedId,
              deckCode: finalizedSession ? finalizedSession.deckCode : '',
              deckTitle: finalizedSession ? finalizedSession.deckTitle : 'اجتماع استوديو العروض',
              startedAt: finalizedSession ? finalizedSession.startedAt : new Date().toISOString(),
              durationSec: finalizedSession ? finalizedSession.durationSec : 1,
              markers: finalizedSession ? finalizedSession.markers : []
            })
          });
          const stopData = await stopRes.json();

          if (finalizedSession && stopData && stopData.ok) {
            const partsCnt = Math.max(1, stopData.partsCount || 1);
            let totalBytes = 0;
            for (let p = 0; p < partsCnt; p++) {
              try {
                const audioRes = await fetch(BRIDGE_BASE + '/api/native-rec/audio/' + encodeURIComponent(stopData.sessionId) + '?part=' + p);
                if (audioRes.ok) {
                  const blob = await audioRes.blob();
                  if (blob && blob.size > 0) {
                    totalBytes += blob.size;
                    await dbAppendChunk(finalizedSession.id, p + 1, blob);
                  }
                }
              } catch (_) {}
            }
            if (totalBytes > 0) finalizedSession.totalBytes = totalBytes;
            if (stopData.mimeType) finalizedSession.mimeType = stopData.mimeType;
            await dbSaveMeta(finalizedSession);
            await refreshSavedBadgeCount();
          }

          openVaultModal(savedId);
          if (stopData && stopData.jobId) {
            setBridgeUiState(savedId, {
              tone: 'info',
              title: 'جاري التفريغ وإعداد المحضر تلقائياً...',
              message: 'تم تأمين الصوت محلياً ويجري الآن إتمام التفريغ النصي واستدعاء وكيل أنتي جرافيتي.'
            });
            pollBridgeJobStatus(savedId, stopData.jobId, [savedId], finalizedSession);
          }
        } catch (_) {
          if (finalizedSession) await dbSaveMeta(finalizedSession);
          openVaultModal(savedId);
          setBridgeUiState(savedId, {
            tone: 'warn',
            title: 'تم حفظ التسجيل داخل مجلد التسجيلات المؤمنة',
            message: 'تعذر استرجاع معاينة المتصفح اللحظية، لكن الملف الصوتي محفوظ بأمان في مجلد التسجيلات على جهازك.'
          });
        }
        return;
      }

      if (localStatus !== 'idle' && mediaRecorder) {
        if (localStatus === 'recording') {
          const now = Date.now();
          accumulatedMs += (now - startedEpochMs);
          partAccumulatedMs += (now - partStartedEpochMs);
        }
        if (activeSession) {
          activeSession.durationSec = Math.max(activeSession.durationSec || 1, getPartElapsedSec());
          activeSession._rotatedSilently = false;
        }
        try {
          if (mediaRecorder.state !== 'inactive') {
            mediaRecorder.stop();
          } else {
            localStatus = 'idle';
            cleanupMediaResources();
            renderRecorderUi();
          }
        } catch (_) {
          localStatus = 'idle';
          cleanupMediaResources();
          renderRecorderUi();
        }
      } else if (isRemoteActive()) {
        const cl = appBridge.getCloud();
        if (cl && cl.pushRecorderCommand) {
          cl.pushRecorderCommand('stop');
          appBridge.showToast('تم إرسال أمر إنهاء وحفظ التسجيل للحاسوب');
        }
      }
    }

    async function addImportantStarBookmark(optionalNote) {
      if (localStatus !== 'idle' && activeSession) {
        const starMk = buildCurrentSlideMarker('star', optionalNote || '');
        activeSession.markers.push(starMk);
        activeSession.durationSec = getPartElapsedSec();
        await dbSaveMeta(activeSession);
        broadcastLocalStatus();
        appBridge.showToast('★ تم تثبيت علامة مهمة عند ' + fmtTimeAr(starMk.sec));
        showQuickNoteInlineForMarker(starMk.id);
      } else if (isRemoteActive()) {
        const cl = appBridge.getCloud();
        if (cl && cl.pushRecorderCommand) {
          cl.pushRecorderCommand('star', { note: optionalNote || '' });
          appBridge.showToast('★ تم إرسال علامة لحظة مهمة لتسجيل الحاسوب');
        }
      }
    }

    let quickNoteHideTimer = null;
    function showQuickNoteInlineForMarker(markerId) {
      const box = document.getElementById('rec-quick-note-wrap');
      const inp = document.getElementById('inp-rec-quick-note');
      if (!box || !inp) return;
      box.hidden = false;
      inp.value = '';
      inp.setAttribute('data-mk-id', markerId);
      if (quickNoteHideTimer) clearTimeout(quickNoteHideTimer);
      quickNoteHideTimer = setTimeout(function () {
        if (document.activeElement !== inp) box.hidden = true;
      }, 7000);
    }

    async function notifySlideStateChanged() {
      if (localStatus !== 'recording' || !activeSession) return;
      const ctx = appBridge.getCurrentSlideContext();
      const sig = ctx.flatIndex + ':' + ctx.revealedCount;
      if (sig === lastSlideSig) return;

      const prevParts = lastSlideSig.split(':');
      const prevFlatIdx = Number(prevParts[0]);
      lastSlideSig = sig;

      const isNewSlide = (ctx.flatIndex !== prevFlatIdx);
      const kind = isNewSlide ? 'slide' : 'item';
      const newMk = buildCurrentSlideMarker(kind, '');

      const mks = activeSession.markers;
      const lastMk = mks.length > 0 ? mks[mks.length - 1] : null;
      if (lastMk && lastMk.kind !== 'star' && (newMk.sec - lastMk.sec) < 2) {
        mks[mks.length - 1] = newMk;
      } else {
        mks.push(newMk);
      }
      await dbSaveMeta(activeSession);
    }

    function handleIncomingRecSignal(pkt) {
      if (!pkt || !pkt.data) return;
      if (pkt.kind === 'status') {
        remoteStatus = pkt.data;
        renderRecorderUi();
      } else if (pkt.kind === 'cmd') {
        const act = pkt.data.action;
        if (localStatus !== 'idle') {
          if (act === 'star') addImportantStarBookmark(pkt.data.note || '');
          else if (act === 'pause' && localStatus === 'recording') togglePauseResume();
          else if (act === 'resume' && localStatus === 'paused') togglePauseResume();
          else if (act === 'stop') stopAndFinalizeRecording();
        } else if (act === 'start_mic') {
          selectedMode = 'mic';
          startVerifiedRecording();
        }
      }
    }

    function setBridgeUiState(sessionId, stateObj) {
      if (!sessionId) return;
      bridgeUiStateBySession.set(sessionId, stateObj);
      if (selectedVaultId === sessionId) {
        renderBridgeBoxIntoDom(sessionId);
      }
    }

    function renderBridgeBoxIntoDom(sessionId) {
      const box = document.getElementById('vault-agy-bridge-box');
      if (!box) return;
      const st = bridgeUiStateBySession.get(sessionId);
      if (!st) {
        box.hidden = true;
        box.innerHTML = '';
        return;
      }

      box.hidden = false;
      box.className = 'vault-agy-bridge-box is-' + (st.tone || 'info');

      let extraHtml = '';
      if (st.needsApiKey) {
        extraHtml = `
          <div class="vault-agy-key-row">
            <input id="inp-vault-agy-key" type="password" class="ed-input" dir="ltr" placeholder="أدخل مفتاح التفريغ السحابي لمرة واحدة..." />
            <button id="btn-vault-agy-save-key" type="button" class="btn-create-deck-go">حفظ واستكمال التفريغ ✓</button>
          </div>
        `;
      } else if (st.canRetry) {
        extraHtml = `
          <div class="vault-agy-key-row">
            <button id="btn-vault-agy-retry" type="button" class="btn-add-mini">إعادة المحاولة ↻</button>
          </div>
        `;
      }

      box.innerHTML = `
        <div class="vault-agy-head">
          <strong>${esc(st.title || 'ربط التفريغ وصياغة المحضر التلقائي')}</strong>
        </div>
        <p class="vault-agy-msg">${esc(st.message || '')}</p>
        ${st.transcriptPath ? `<div class="vault-agy-path">مسار التفريغ المحفوظ: <span>${esc(st.transcriptPath)}</span></div>` : ''}
        ${extraHtml}
      `;

      const saveKeyBtn = document.getElementById('btn-vault-agy-save-key');
      if (saveKeyBtn) {
        saveKeyBtn.addEventListener('click', async function () {
          const inp = document.getElementById('inp-vault-agy-key');
          const keyVal = inp ? inp.value.trim() : '';
          if (!keyVal) {
            appBridge.showToast('يرجى إدخال المفتاح أولاً');
            return;
          }
          saveKeyBtn.disabled = true;
          saveKeyBtn.textContent = 'جاري الفحص...';
          try {
            const cfgRes = await fetch(BRIDGE_BASE + '/api/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ geminiApiKey: keyVal, autoInvokeAntigravity: true })
            });
            const cfgData = await cfgRes.json();
            if (!cfgData.valid) {
              setBridgeUiState(sessionId, {
                tone: 'err',
                title: 'المفتاح غير مقبول',
                message: cfgData.message || 'تأكد من صحة المفتاح وأعد المحاولة.',
                needsApiKey: true,
                partIds: st.partIds,
                primaryRec: st.primaryRec,
                jobId: st.jobId
              });
              return;
            }
            if (st.jobId) {
              setBridgeUiState(sessionId, {
                tone: 'info',
                title: 'جاري التفريغ وإعداد المحضر تلقائياً...',
                message: 'تم اعتماد المفتاح، ويجري الآن تفريغ الصوت وفتح وكيل أنتي جرافيتي.'
              });
              pollBridgeJobStatus(sessionId, st.jobId, st.partIds, st.primaryRec);
            } else {
              sendRecordingToAntigravity(st.partIds || [sessionId], st.primaryRec, false);
            }
          } catch (_) {
            setBridgeUiState(sessionId, {
              tone: 'err',
              title: 'تعذر إرسال المفتاح إلى الجسر المحلي',
              message: 'تأكد من استمرار عمل جسر التفريغ على جهازك ثم أعد المحاولة.',
              canRetry: true,
              partIds: st.partIds,
              primaryRec: st.primaryRec
            });
          }
        });
      }

      const retryBtn = document.getElementById('btn-vault-agy-retry');
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          sendRecordingToAntigravity(st.partIds || [sessionId], st.primaryRec, false);
        });
      }
    }

    async function pollBridgeJobStatus(primaryId, jobId, partIds, primaryRec) {
      for (let i = 0; i < 180; i++) {
        await new Promise(function (r) { setTimeout(r, 2000); });
        try {
          const res = await fetch(BRIDGE_BASE + '/api/job/' + encodeURIComponent(jobId));
          if (!res.ok) continue;
          const data = await res.json();

          if (data.status === 'waiting_for_api_key') {
            setBridgeUiState(primaryId, {
              tone: 'warn',
              title: 'مطلوب إدخال مفتاح التفريغ لمرة واحدة فقط',
              message: 'تم حفظ صوت الاجتماع بأمان؛ أدخل مفتاح جيميني ليُحفظ محلياً على حاسوبك فقط ويبدأ التفريغ فوراً.',
              needsApiKey: true,
              jobId: jobId,
              partIds: partIds,
              primaryRec: primaryRec
            });
            return;
          }

          if (data.status === 'completed') {
            setBridgeUiState(primaryId, {
              tone: 'ok',
              title: '✓ اكتمل التفريغ النصي واستدعاء وكيل المحاضر في أنتي جرافيتي',
              message: data.statusAr || 'تم حفظ التفريغ النصي وفتح جلسة إعداد المحضر في أنتي جرافيتي تلقائياً.',
              transcriptPath: data.transcriptPath || ''
            });
            appBridge.showToast('✓ اكتمل التفريغ واستدعاء وكيل المحاضر في أنتي جرافيتي!');
            return;
          }

          if (data.status === 'failed') {
            setBridgeUiState(primaryId, {
              tone: 'err',
              title: 'تعذر إتمام التفريغ التلقائي',
              message: data.statusAr || data.error || 'حدث خطأ غير متوقع أثناء التفريغ.',
              canRetry: true,
              partIds: partIds,
              primaryRec: primaryRec
            });
            return;
          }

          setBridgeUiState(primaryId, {
            tone: 'info',
            title: 'جاري التفريغ وإعداد المحضر تلقائياً...',
            message: data.statusAr || 'يتم الآن رفع وتفريغ صوت الاجتماع...'
          });
        } catch (_) {}
      }
    }

    async function sendRecordingToAntigravity(partIds, primaryRec, isAutoTrigger) {
      const ids = Array.isArray(partIds) && partIds.length ? partIds : (primaryRec ? [primaryRec.id] : []);
      if (!ids.length) return;
      const primaryId = ids[0];

      setBridgeUiState(primaryId, {
        tone: 'info',
        title: 'جاري الاتصال بجسر أنتي جرافيتي المحلي...',
        message: 'يتم الآن التحقق من جاهزية خدمة التفريغ التلقائي على جهازك.'
      });

      try {
        const healthRes = await fetch(BRIDGE_BASE + '/health', { method: 'GET' });
        if (!healthRes.ok) throw new Error('BRIDGE_UNAVAILABLE');
      } catch (_) {
        setBridgeUiState(primaryId, {
          tone: 'warn',
          title: 'جسر أنتي جرافيتي المحلي غير مشغّل حالياً على هذا الحاسوب',
          message: 'فعّل الخدمة الجانبية من تبويب الأتمتة داخل أنتي جرافيتي، أو شغّل ملف الجسر من مجلد البرامج على حاسوبك ثم اضغط إعادة المحاولة.',
          canRetry: true,
          partIds: ids,
          primaryRec: primaryRec
        });
        return;
      }

      try {
        const form = new FormData();
        const combinedMarkers = [];
        let offsetSec = 0;
        let totalDurationSec = 0;
        let resolvedMeta = primaryRec || null;
        let appendedCount = 0;

        for (let i = 0; i < ids.length; i++) {
          const recItem = await dbGetSessionMeta(ids[i]);
          if (!recItem) continue;
          if (!resolvedMeta) resolvedMeta = recItem;

          const blob = await dbAssembleAudioBlob(recItem);
          if (blob && blob.size > 0) {
            const ext = (recItem.mimeType && recItem.mimeType.indexOf('mp4') >= 0) ? 'm4a' : 'webm';
            form.append('audio_' + i, blob, 'part_' + (i + 1) + '.' + ext);
            appendedCount++;
          }

          (recItem.markers || []).forEach(function (mk) {
            combinedMarkers.push(Object.assign({}, mk, {
              sec: (mk.sec || 0) + offsetSec
            }));
          });

          const partDur = recItem.durationSec || 0;
          offsetSec += partDur;
          totalDurationSec += partDur;
        }

        if (appendedCount === 0) {
          setBridgeUiState(primaryId, {
            tone: 'err',
            title: 'لا توجد بيانات صوتية متاحة للإرسال',
            message: 'تعذر تجميع الملف الصوتي لهذا التسجيل.',
            canRetry: true,
            partIds: ids,
            primaryRec: primaryRec
          });
          return;
        }

        const metaPayload = {
          sessionId: primaryId,
          deckCode: (resolvedMeta && resolvedMeta.deckCode) || '',
          deckTitle: (resolvedMeta && resolvedMeta.deckTitle) || 'اجتماع استوديو العروض',
          startedAt: (resolvedMeta && resolvedMeta.startedAt) || new Date().toISOString(),
          durationSec: totalDurationSec || (resolvedMeta && resolvedMeta.durationSec) || 0,
          markers: combinedMarkers
        };
        form.append('meta', JSON.stringify(metaPayload));

        setBridgeUiState(primaryId, {
          tone: 'info',
          title: 'جاري إرسال التسجيل للتفريغ الفوري...',
          message: 'يتم الآن إرسال المقاطع الصوتية وفهرس الشرائح إلى خدمة التفريغ المحلية.'
        });

        const postRes = await fetch(BRIDGE_BASE + '/api/finalize-web-meeting', {
          method: 'POST',
          body: form
        });
        const postData = await postRes.json();
        if (!postRes.ok || !postData.ok || !postData.jobId) {
          throw new Error(postData.message || 'فشل إرسال التسجيل للجسر المحلي.');
        }

        pollBridgeJobStatus(primaryId, postData.jobId, ids, resolvedMeta);
      } catch (err) {
        setBridgeUiState(primaryId, {
          tone: 'err',
          title: 'تعذر بدء التفريغ التلقائي',
          message: (err && err.message) ? err.message : 'حدث خطأ أثناء إرسال التسجيل.',
          canRetry: true,
          partIds: ids,
          primaryRec: primaryRec
        });
      }
    }

    // ==================== أرشيف التسجيلات والمشغل التفاعلي بالفصول ====================
    function buildMarkdownSummary(rec) {
      const dateStr = new Date(rec.startedAt).toLocaleString('ar-EG');
      const lines = [
        '# فهرس تسجيل الاجتماع: ' + (rec.deckTitle || rec.deckCode),
        '- **رمز الأجندة:** `' + (rec.deckCode || '') + '`',
        '- **تاريخ التسجيل:** ' + dateStr,
        '- **المدة الإجمالية:** ' + fmtTimePlain(rec.durationSec || 0),
        '- **وضع الالتقاط:** ' + (rec.modeLabel || ''),
        '',
        '---',
        ''
      ];

      const stars = (rec.markers || []).filter(function (m) { return m.kind === 'star'; });
      if (stars.length > 0) {
        lines.push('## ★ اللحظات والقرارات المهمة المعلَّمة أثناء الاجتماع');
        stars.forEach(function (s, idx) {
          const where = s.itemTitle ? (s.slideTitle + ' — ' + s.itemTitle) : s.slideTitle;
          const notePart = s.note ? (' — **ملاحظة:** ' + s.note) : '';
          lines.push((idx + 1) + '. `[' + fmtTimePlain(s.sec) + ']` **' + where + '**' + notePart);
        });
        lines.push('');
        lines.push('---');
        lines.push('');
      }

      lines.push('## الفهرس الزمني الكامل حسب شرائح وبنود الأجندة');
      (rec.markers || []).forEach(function (m) {
        if (m.kind === 'slide') {
          lines.push('- **`[' + fmtTimePlain(m.sec) + ']` شريحة: ' + (m.slideTitle || 'بدون عنوان') + '**' + (m.sectionLabel ? (' *(' + m.sectionLabel + ')*') : ''));
        } else if (m.kind === 'item' && m.itemTitle) {
          lines.push('  - `[' + fmtTimePlain(m.sec) + ']` بند: ' + m.itemTitle);
        } else if (m.kind === 'star') {
          lines.push('  - ★ `[' + fmtTimePlain(m.sec) + ']` لحظة مهمة' + (m.note ? (': ' + m.note) : ''));
        }
      });

      return lines.join('\n');
    }

    function downloadBlob(blob, filename) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }

    async function renderVaultDetail(sessionId) {
      const detailMount = document.getElementById('vault-detail-mount');
      if (!sessionId) {
        detailMount.innerHTML = `
          <div class="vault-empty-state">
            <strong>لا توجد تسجيلات مختارة بعد</strong>
            <p>اضغط على زر «+ إعداد وبدء تسجيل جديد» لضبط الميكروفون وتسجيل اجتماعك الأول مفهرساً بالشرائح تلقائياً.</p>
            <button type="button" id="btn-vault-empty-start" class="btn-create-deck-go">● إعداد وبدء تسجيل جديد</button>
          </div>
        `;
        const emptyBtn = document.getElementById('btn-vault-empty-start');
        if (emptyBtn) {
          emptyBtn.addEventListener('click', function () {
            closeVaultModal();
            openSetupModal();
          });
        }
        return;
      }

      const rec = await dbGetSessionMeta(sessionId);
      if (!rec) {
        detailMount.innerHTML = `<div class="vault-empty-msg">لم يُعثر على هذا التسجيل.</div>`;
        return;
      }

      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
        activeBlobUrl = null;
      }

      const fullBlob = await dbAssembleAudioBlob(rec);
      activeBlobUrl = URL.createObjectURL(fullBlob);
      const ext = (rec.mimeType && rec.mimeType.indexOf('mp4') >= 0) ? 'm4a' : 'webm';
      const safeDate = String(rec.startedAt || '').slice(0, 10);
      const baseFilename = 'تسجيل_' + (rec.deckCode || 'اجتماع') + '_' + safeDate;

      const markersToRender = (rec.markers || []).filter(function (m) {
        return vaultFilterStarsOnly ? (m.kind === 'star') : true;
      });

      const markersHtml = markersToRender.map(function (m, idx) {
        const isStar = m.kind === 'star';
        const kindBadge = isStar ? '★ لحظة مهمة' : (m.kind === 'item' ? 'بند فرعي' : 'شريحة');
        const mainTitle = isStar
          ? (m.itemTitle ? (m.slideTitle + ' • ' + m.itemTitle) : m.slideTitle)
          : (m.kind === 'item' ? m.itemTitle : m.slideTitle);

        return `
          <div class="vault-mk-row ${isStar ? 'is-star-mk' : ''}" data-seek-sec="${m.sec}" data-mk-idx="${idx}">
            <button type="button" class="vault-mk-play-btn" data-jump-sec="${m.sec}">
              <span>▶ ${fmtTimeAr(m.sec)}</span>
            </button>
            <div class="vault-mk-body">
              <div class="vault-mk-top">
                <span class="vault-mk-kind ${isStar ? 'star' : ''}">${kindBadge}</span>
                <strong class="vault-mk-title">${esc(mainTitle || 'بداية التسجيل')}</strong>
              </div>
              <input type="text" class="vault-mk-note-inp" data-edit-mk-id="${esc(m.id)}" value="${esc(m.note || '')}" placeholder="أضف ملاحظة أو قراراً عند هذه اللحظة..." />
            </div>
          </div>
        `;
      }).join('');

      detailMount.innerHTML = `
        <div class="vault-player-head">
          <div>
            <h3 class="vault-rec-title">${esc(rec.deckTitle || rec.deckCode)}</h3>
            <span class="vault-rec-sub">${esc(new Date(rec.startedAt).toLocaleString('ar-EG'))} • المدة: ${fmtTimeAr(rec.durationSec || 0)} • الحجم: ${fmtSizeAr(fullBlob.size || rec.totalBytes)} • ${esc(rec.modeLabel || '')}</span>
          </div>
          <div class="vault-export-btns">
            <button id="btn-send-agy-bridge" type="button" class="btn-create-deck-go">⚡ تفريغ وصياغة محضر في أنتي جرافيتي</button>
            <button id="btn-dl-audio" type="button" class="btn-add-mini">⬇ تنزيل الصوت</button>
            <button id="btn-dl-md" type="button" class="btn-add-mini">⬇ تنزيل الفهرس الزمني</button>
            <button id="btn-copy-md" type="button" class="icon-act-btn">نسخ الفهرس</button>
          </div>
        </div>

        <div id="vault-agy-bridge-box" hidden></div>

        <audio id="vault-audio-el" class="vault-audio-el" controls src="${activeBlobUrl}"></audio>

        <div class="vault-filter-bar">
          <strong>الفهرس الزمني المرتبط بالشرائح (اضغط على أي توقيت للانتقال إليه فوراً):</strong>
          <div class="vault-filter-pills">
            <button type="button" id="flt-all-mks" class="icon-act-btn ${!vaultFilterStarsOnly ? 'active-flt' : ''}">الكل (${toAr((rec.markers || []).length)})</button>
            <button type="button" id="flt-star-mks" class="icon-act-btn ${vaultFilterStarsOnly ? 'active-flt' : ''}">★ اللحظات المهمة فقط (${toAr((rec.markers || []).filter(function (x) { return x.kind === 'star'; }).length)})</button>
          </div>
        </div>

        <div class="vault-markers-list">
          ${markersHtml || '<div class="vault-empty-msg">لا توجد علامات مسجلة في هذا الفلتر.</div>'}
        </div>
      `;

      const audioEl = document.getElementById('vault-audio-el');

      detailMount.querySelectorAll('[data-jump-sec]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const targetSec = Number(btn.getAttribute('data-jump-sec') || 0);
          const row = btn.closest('.vault-mk-row');
          const leadIn = (row && row.classList.contains('is-star-mk')) ? 2 : 0;
          audioEl.currentTime = Math.max(0, targetSec - leadIn);
          audioEl.play().catch(function () {});
        });
      });

      detailMount.querySelectorAll('[data-edit-mk-id]').forEach(function (inp) {
        inp.addEventListener('change', async function () {
          const mkId = inp.getAttribute('data-edit-mk-id');
          const latest = await dbGetSessionMeta(sessionId);
          if (!latest || !latest.markers) return;
          const found = latest.markers.find(function (x) { return x.id === mkId; });
          if (found) {
            found.note = inp.value.trim();
            await dbSaveMeta(latest);
            appBridge.showToast('تم حفظ الملاحظة على التوقيت');
          }
        });
      });

      document.getElementById('flt-all-mks').addEventListener('click', function () {
        vaultFilterStarsOnly = false;
        renderVaultDetail(sessionId);
      });
      document.getElementById('flt-star-mks').addEventListener('click', function () {
        vaultFilterStarsOnly = true;
        renderVaultDetail(sessionId);
      });

      document.getElementById('btn-send-agy-bridge').addEventListener('click', function () {
        sendRecordingToAntigravity([sessionId], rec, false);
      });
      renderBridgeBoxIntoDom(sessionId);

      document.getElementById('btn-dl-audio').addEventListener('click', function () {
        downloadBlob(fullBlob, baseFilename + '.' + ext);
      });
      document.getElementById('btn-dl-md').addEventListener('click', async function () {
        const latest = await dbGetSessionMeta(sessionId) || rec;
        const md = buildMarkdownSummary(latest);
        downloadBlob(new Blob([md], { type: 'text/markdown;charset=utf-8' }), baseFilename + '_الفهرس_الزمني.md');
      });
      document.getElementById('btn-copy-md').addEventListener('click', async function () {
        const latest = await dbGetSessionMeta(sessionId) || rec;
        const md = buildMarkdownSummary(latest);
        appBridge.copyText(md, 'تم نسخ الفهرس الزمني الكامل للحافظة');
      });
    }

    async function renderVaultSidebarList() {
      const listMount = document.getElementById('vault-sessions-list');
      const list = await dbListSessions();
      await refreshSavedBadgeCount();

      if (!list.length) {
        listMount.innerHTML = `<div class="vault-empty-msg">لا توجد تسجيلات محفوظة على هذا الجهاز بعد.</div>`;
        selectedVaultId = null;
        await renderVaultDetail(null);
        return;
      }

      if (!selectedVaultId || !list.some(function (x) { return x.id === selectedVaultId; })) {
        selectedVaultId = list[0].id;
      }

      listMount.innerHTML = list.map(function (item) {
        const isSel = item.id === selectedVaultId;
        const starsCnt = (item.markers || []).filter(function (m) { return m.kind === 'star'; }).length;
        return `
          <div class="vault-session-item ${isSel ? 'active' : ''}" data-sel-rec="${esc(item.id)}">
            <div class="vault-session-info">
              <strong>${esc(item.deckTitle || item.deckCode)}</strong>
              <span>${esc(new Date(item.startedAt).toLocaleDateString('ar-EG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))} • ${fmtTimeAr(item.durationSec || 0)} • ★ ${toAr(starsCnt)}</span>
            </div>
            <button type="button" class="icon-act-btn danger" data-del-rec="${esc(item.id)}" title="حذف التسجيل">✕</button>
          </div>
        `;
      }).join('');

      listMount.querySelectorAll('[data-sel-rec]').forEach(function (el) {
        el.addEventListener('click', function (ev) {
          if (ev.target.hasAttribute('data-del-rec')) return;
          selectedVaultId = el.getAttribute('data-sel-rec');
          renderVaultSidebarList();
        });
      });

      listMount.querySelectorAll('[data-del-rec]').forEach(function (btn) {
        btn.addEventListener('click', async function (ev) {
          ev.stopPropagation();
          const delId = btn.getAttribute('data-del-rec');
          if (!window.confirm('هل تريد حذف هذا التسجيل الصوتي نهائياً من الجهاز؟')) return;
          await dbDeleteSession(delId);
          if (selectedVaultId === delId) selectedVaultId = null;
          await renderVaultSidebarList();
        });
      });

      await renderVaultDetail(selectedVaultId);
    }

    function openVaultModal(preferSessionId) {
      if (preferSessionId) selectedVaultId = preferSessionId;
      document.getElementById('recordings-vault-modal').hidden = false;
      renderVaultSidebarList();
    }

    function closeVaultModal() {
      const audioEl = document.getElementById('vault-audio-el');
      if (audioEl) {
        try { audioEl.pause(); } catch (_) {}
      }
      document.getElementById('recordings-vault-modal').hidden = true;
    }

    // ==================== ربط جميع الأزرار ومعالج الإعداد ====================
    const topRecTrigger = document.getElementById('btn-open-rec-setup-top');
    if (topRecTrigger) {
      topRecTrigger.addEventListener('click', function () {
        if (localStatus !== 'idle' || isRemoteActive()) {
          if (appBridge.ensurePresenterView) appBridge.ensurePresenterView();
        } else {
          openSetupModal();
        }
      });
    }

    const barOpenSetupBtn = document.getElementById('btn-rec-open-start');
    if (barOpenSetupBtn) {
      barOpenSetupBtn.addEventListener('click', function () { openSetupModal(); });
    }

    const quickMicBtn = document.getElementById('btn-rec-quick-mic');
    if (quickMicBtn) {
      quickMicBtn.addEventListener('click', function () {
        selectedMode = 'mic';
        startVerifiedRecording();
      });
    }

    const vaultNewRecBtn = document.getElementById('btn-vault-new-rec');
    if (vaultNewRecBtn) {
      vaultNewRecBtn.addEventListener('click', function () {
        closeVaultModal();
        openSetupModal();
      });
    }

    // أزرار نافذة الإعداد والتشغيل
    const closeSetupBtn = document.getElementById('btn-close-rec-setup');
    const setupBackdrop = document.getElementById('rec-setup-backdrop');
    if (closeSetupBtn) closeSetupBtn.addEventListener('click', function () { closeSetupModal(false); });
    if (setupBackdrop) setupBackdrop.addEventListener('click', function () { closeSetupModal(false); });

    ['native', 'mic', 'full', 'remote'].forEach(function (mKey) {
      const card = document.getElementById('setup-mode-' + mKey);
      if (card) {
        card.addEventListener('click', function () {
          selectedMode = mKey;
          showSetupDiagnostic(null);
          renderSetupModalState();
          if (mKey === 'native') {
            stopSetupPreviews(false);
            startNativeMonitorPolling();
          } else {
            stopNativeMonitorPolling(true);
            if (mKey !== 'remote' && !stagedMicStream && micPermissionState === 'granted') {
              requestAndTestMicrophone(preferredMicId);
            }
          }
        });
      }
    });

    const nativeSpkSel = document.getElementById('rec-setup-native-speaker');
    if (nativeSpkSel) {
      nativeSpkSel.addEventListener('change', function (ev) {
        nativeSelectedRenderId = ev.target.value || '';
        probeNativeBridgeDevices(nativeSelectedRenderId, nativeSelectedMicId).then(startNativeMonitorPolling);
      });
    }

    const nativeMicSel = document.getElementById('rec-setup-native-mic');
    if (nativeMicSel) {
      nativeMicSel.addEventListener('change', function (ev) {
        nativeSelectedMicId = ev.target.value || '';
        probeNativeBridgeDevices(nativeSelectedRenderId, nativeSelectedMicId).then(startNativeMonitorPolling);
      });
    }

    const testMicBtn = document.getElementById('btn-setup-test-mic');
    if (testMicBtn) {
      testMicBtn.addEventListener('click', function () {
        requestAndTestMicrophone(preferredMicId);
      });
    }

    const micSelect = document.getElementById('rec-setup-mic-select');
    if (micSelect) {
      micSelect.addEventListener('change', function (ev) {
        preferredMicId = ev.target.value || '';
        try { localStorage.setItem(PREF_MIC_KEY, preferredMicId); } catch (_) {}
        requestAndTestMicrophone(preferredMicId);
      });
    }

    const linkSysBtn = document.getElementById('btn-setup-link-sys');
    if (linkSysBtn) {
      linkSysBtn.addEventListener('click', function () {
        requestAndTestSystemAudio();
      });
    }

    const setupGoBtn = document.getElementById('btn-setup-start-now');
    if (setupGoBtn) {
      setupGoBtn.addEventListener('click', function () {
        startVerifiedRecording();
      });
    }

    document.getElementById('btn-rec-pause').addEventListener('click', togglePauseResume);
    document.getElementById('btn-rec-stop').addEventListener('click', stopAndFinalizeRecording);
    document.getElementById('btn-rec-star').addEventListener('click', function () { addImportantStarBookmark(''); });
    document.getElementById('btn-p-quick-star').addEventListener('click', function () { addImportantStarBookmark(''); });

    const quickNoteInp = document.getElementById('inp-rec-quick-note');
    const quickNoteSaveBtn = document.getElementById('btn-save-rec-quick-note');
    if (quickNoteSaveBtn && quickNoteInp) {
      const saveQuick = async function () {
        const mkId = quickNoteInp.getAttribute('data-mk-id');
        const txt = quickNoteInp.value.trim();
        if (txt && activeSession && activeSession.markers) {
          const m = activeSession.markers.find(function (x) { return x.id === mkId; });
          if (m) {
            m.note = txt;
            await dbSaveMeta(activeSession);
            appBridge.showToast('✓ حُفظت ملاحظة العلامة');
          }
        }
        document.getElementById('rec-quick-note-wrap').hidden = true;
      };
      quickNoteSaveBtn.addEventListener('click', saveQuick);
      quickNoteInp.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          saveQuick();
        }
      });
    }

    document.getElementById('btn-open-vault-top').addEventListener('click', function () { openVaultModal(null); });
    document.getElementById('btn-open-vault-bar').addEventListener('click', function () { openVaultModal(null); });
    document.getElementById('btn-close-vault-modal').addEventListener('click', closeVaultModal);
    document.getElementById('vault-modal-backdrop').addEventListener('click', closeVaultModal);

    window.addEventListener('beforeunload', function (ev) {
      if (localStatus !== 'idle') {
        ev.preventDefault();
        ev.returnValue = '';
      }
    });

    queryMicPermissionQuietly().then(function () {
      renderRecorderUi();
    });
    refreshSavedBadgeCount();
    renderRecorderUi();

    return {
      notifySlideStateChanged: notifySlideStateChanged,
      handleIncomingRecSignal: handleIncomingRecSignal,
      openVaultModal: openVaultModal,
      openSetupModal: openSetupModal,
      refreshUi: renderRecorderUi
    };
  };
})();
