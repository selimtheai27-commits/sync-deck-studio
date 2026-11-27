/* ==========================================================================
   التطبيق الرئيسي لاستوديو العروض والاجتماعات المتزامنة
   - مضبوط بالكامل لشاشات الآيفون وسفاري (جميع الأزرار ظاهرة وثابتة)
   - ٥ هويات شاملة للعرض ككل + ٦ سمات لونية لكل شريحة مفردة
   - منطق إظهار تدريجي سليم ١٠٠٪ (تبدأ العناصر مخفية وتظهر واحداً بعد واحد بزر التالي)
   ========================================================================== */

(function () {
  const arDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  function toAr(n) {
    return String(n).replace(/\d/g, function (d) { return arDigits[Number(d)]; });
  }
  function padAr(n) {
    return toAr(String(n).padStart(2, '0'));
  }
  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function uid(prefix) {
    return prefix + '-' + Math.random().toString(36).slice(2, 8);
  }

  const urlParams = new URLSearchParams(window.location.search);
  let currentView = urlParams.get('view') || urlParams.get('mode') || 'editor';
  if (!['editor', 'presenter', 'stage'].includes(currentView)) currentView = 'editor';
  let currentCode = (urlParams.get('deck') || urlParams.get('room') || 'spine-01').trim();

  let deck = window.createDefaultMeetingDeck();
  if (!deck.deckTheme) deck.deckTheme = 'warm-ivory';
  let cloud = null;
  let recorder = null;

  let selectedNode = { kind: 'cover', axisIdx: 0, slideIdx: 0 };
  let openItemIdx = -1;

  let live = {
    flatIndex: 0,
    revealedCount: 0
  };

  let timerSec = 0;
  let timerRef = null;
  let notesRem = 1.05;
  let lastStageFlatIdx = -1;

  const editorView = document.getElementById('editor-view');
  const presenterView = document.getElementById('presenter-view');
  const stageView = document.getElementById('stage-view');
  const outlineTree = document.getElementById('outline-tree');
  const inspectorMount = document.getElementById('inspector-mount');
  const saveStatusEl = document.getElementById('save-status');
  const deckMainTitleInput = document.getElementById('deck-main-title');
  const activeDeckPillEl = document.getElementById('active-deck-pill');
  const globalThemeSelect = document.getElementById('deck-global-theme');

  function normalizeDeckStyle(rawTheme) {
    if (rawTheme === 'visual-studio' || rawTheme === 'editorial-studio' || rawTheme === 'editorial-dark') {
      return 'visual-studio';
    }
    return 'classic-text';
  }

  function applyGlobalDeckTheme() {
    const th = normalizeDeckStyle(deck.deckTheme);
    deck.deckTheme = th;
    document.body.setAttribute('data-deck-theme', th);
    if (globalThemeSelect) globalThemeSelect.value = th;
    if (activeDeckPillEl) activeDeckPillEl.textContent = currentCode;
    const topNameEl = document.getElementById('topbar-deck-name');
    if (topNameEl) topNameEl.textContent = (deck.title && deck.title.trim()) ? deck.title.trim() : currentCode;
    const segText = document.getElementById('theme-seg-text');
    const segVis = document.getElementById('theme-seg-visual');
    if (segText && segVis) {
      segText.classList.toggle('active', th !== 'visual-studio');
      segVis.classList.toggle('active', th === 'visual-studio');
    }
  }

  // ==================== تحويل الهيكل الشجري إلى مصفوفة العرض ====================
  function buildFlatSlides() {
    const list = [];

    list.push({
      kind: 'cover',
      sectionLabel: 'الغلاف الافتتاحي',
      watermark: '٠١',
      theme: deck.cover.theme || 'auto',
      layout: deck.cover.layout || 'hero',
      eyebrow: deck.cover.eyebrow || '',
      title: deck.cover.title || deck.title || '',
      subtitle: deck.cover.subtitle || '',
      footerRight: deck.cover.footerRight || deck.title || '',
      image: deck.cover.image || '',
      imageSecondary: deck.cover.imageSecondary || '',
      imagePos: deck.cover.imagePos || 'center center',
      progressive: false,
      notes: deck.cover.notes || '',
      items: []
    });

    if (deck.showAxesSlide !== false && Array.isArray(deck.axes) && deck.axes.length > 0) {
      const axSlide = deck.axesSlide || {};
      list.push({
        kind: 'axesSlide',
        sectionLabel: 'محاور الاجتماع',
        watermark: '٠٢',
        theme: axSlide.theme || 'auto',
        layout: axSlide.layout || 'rows',
        eyebrow: axSlide.eyebrow || 'خريطة الاجتماع',
        title: axSlide.title || 'محاور العرض والنقاش',
        subtitle: axSlide.subtitle || '',
        footerRight: deck.cover.footerRight || deck.title || '',
        image: axSlide.image || '',
        imageSecondary: axSlide.imageSecondary || '',
        imagePos: axSlide.imagePos || 'center center',
        progressive: Boolean(axSlide.progressive),
        notes: axSlide.notes || '',
        items: deck.axes.map(function (ax, idx) {
          return {
            id: ax.id,
            tag: 'المحور ' + padAr(idx + 1) + ' • ' + toAr((ax.slides || []).length) + ' شرائح',
            title: ax.title || ('المحور ' + toAr(idx + 1)),
            text: ax.subtitle || '',
            image: ax.image || '',
            imagePos: ax.imagePos || 'center center',
            notes: ''
          };
        })
      });
    }

    (deck.axes || []).forEach(function (ax, aIdx) {
      const axNum = padAr(aIdx + 1);
      (ax.slides || []).forEach(function (sl, sIdx) {
        list.push({
          kind: 'slide',
          axisIdx: aIdx,
          slideIdx: sIdx,
          sectionLabel: 'المحور ' + axNum + ' • ' + (ax.title || ''),
          watermark: axNum,
          theme: sl.theme || 'auto',
          layout: sl.layout || 'rows',
          eyebrow: sl.eyebrow || '',
          title: sl.title || '',
          subtitle: sl.subtitle || '',
          footerRight: deck.cover.footerRight || deck.title || '',
          image: sl.image || '',
          imageSecondary: sl.imageSecondary || '',
          imagePos: sl.imagePos || 'center center',
          progressive: Boolean(sl.progressive),
          notes: sl.notes || '',
          items: Array.isArray(sl.items) ? sl.items : []
        });
      });
    });

    return list;
  }

  function getInitialRevealedForSlide(flatSlide) {
    const total = (flatSlide.items || []).length;
    if (!flatSlide.progressive || total === 0) return total;
    return 0;
  }

  function isVisualDeckStyle() {
    return normalizeDeckStyle(deck.deckTheme) === 'visual-studio';
  }

  function isVisualLayoutName(ly) {
    return typeof ly === 'string' && ly.indexOf('vis-') === 0;
  }

  function resolveEffectiveLayout(flatSlide) {
    const items = flatSlide.items || [];
    let raw = flatSlide.layout || 'rows';
    if (raw === 'vis-panoramic') raw = 'vis-cover';
    if (isVisualLayoutName(raw)) return raw;
    if (!isVisualDeckStyle()) {
      return items.length === 0 ? 'hero' : raw;
    }
    if (flatSlide.kind === 'cover' || items.length === 0 || raw === 'hero') return 'vis-cover';
    if (flatSlide.kind === 'axesSlide' || raw === 'split' || items.length <= 2) return 'vis-split';
    if (raw === 'columns' || items.length === 3) return 'vis-columns';
    return 'vis-bento';
  }

  function resolveImageUrl(imgVal) {
    if (!imgVal) return '';
    if (
      imgVal.startsWith('http://') ||
      imgVal.startsWith('https://') ||
      imgVal.startsWith('data:image/') ||
      imgVal.startsWith('assets/')
    ) {
      return imgVal;
    }
    return 'assets/brand/' + imgVal;
  }

  const ARROW_NW_SVG = `<svg class="vp-arrow-svg" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20L8 8M8 8h10M8 8v10"/></svg>`;

  function renderPlaceholderSlot(rawImg, imgPos, slotKey, labelOverride) {
    const url = resolveImageUrl(rawImg);
    const pos = imgPos || 'center center';
    const lbl = labelOverride || 'مساحة صورة';
    if (url) {
      return `
        <div class="vp-slot has-img" data-slot-key="${esc(slotKey)}">
          <img src="${esc(url)}" alt="" style="object-position:${esc(pos)}" />
        </div>
      `;
    }
    return `
      <div class="vp-slot is-empty" data-slot-key="${esc(slotKey)}">
        <div class="vp-placeholder-ui">
          <span class="vp-corner c-tr"></span><span class="vp-corner c-tl"></span>
          <span class="vp-corner c-br"></span><span class="vp-corner c-bl"></span>
          <svg class="vp-ph-icon" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="4" y="6" width="24" height="20" rx="3.5"/>
            <circle cx="11.5" cy="13" r="2.2"/>
            <path d="M5 23l7-6.5 5 4.5 4.5-4 5.5 6"/>
          </svg>
          <span class="vp-ph-label">${esc(lbl)}</span>
        </div>
      </div>
    `;
  }

  // ==================== رسم قوالب الاستايل البصري الجديد (المصمم بمساحات الصور) ====================
  function renderVisualArchMarkup(flatSlide, effLayout, idx, totalSlides, visibleCount) {
    const items = flatSlide.items || [];
    const countLabel = padAr(idx + 1) + ' / ' + padAr(totalSlides);

    // ١. الغلاف المعماري المتوازن (vis-cover)
    if (effLayout === 'vis-cover') {
      return `
        <div class="vp-cover-shell">
          <div class="vp-cover-right">
            <div class="vp-cover-top-bar sl-anim-head">
              <span class="vp-cover-badge">
                <span class="sl-tiny-dot"></span>
                <span>${esc(flatSlide.eyebrow || flatSlide.sectionLabel || deck.title)}</span>
              </span>
              <span class="vp-cover-count">${countLabel}</span>
            </div>

            <div class="vp-cover-hero-group">
              <h1 class="vp-cover-title sl-anim-head sl-anim-d1">${esc(flatSlide.title)}</h1>
              <div class="vp-cover-accent-bar sl-anim-head sl-anim-d1"></div>
              ${flatSlide.subtitle ? `<p class="vp-cover-sub sl-anim-head sl-anim-d2">${esc(flatSlide.subtitle)}</p>` : ''}
            </div>

            <div class="vp-cover-foot-bar sl-anim-head sl-anim-d2">
              <span>${esc(flatSlide.footerRight || deck.title || '')}</span>
              ${ARROW_NW_SVG}
            </div>
          </div>

          <div class="vp-cover-left sl-anim-head sl-anim-d1">
            ${renderPlaceholderSlot(flatSlide.image, flatSlide.imagePos, 'main', 'مساحة صورة الغلاف')}
          </div>
        </div>
      `;
    }

    // ٢. الانقسام المعماري نصفين (vis-split)
    if (effLayout === 'vis-split') {
      const hasSecondSlot = Boolean(flatSlide.imageSecondary);
      const splitItemsHtml = items.length > 0 ? (`<div class="vp-split-items">` + items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="vp-split-item sl-step-el ${shownClass}" data-item-idx="${i}">
            <span class="vp-split-item-num">${padAr(i + 1)}.</span>
            <div>
              <h3 class="vp-split-item-title">${esc(it.title)}</h3>
              ${it.text ? `<p class="vp-split-item-text">${esc(it.text)}</p>` : ''}
            </div>
          </div>
        `;
      }).join('') + `</div>`) : '';

      return `
        <div class="vp-split-shell">
          <div class="vp-split-panel">
            <div class="vp-split-top">
              <span class="vp-pill-outline"><span class="sl-tiny-dot"></span> ${esc(flatSlide.eyebrow || flatSlide.sectionLabel)}</span>
              <span style="font-size:15px;opacity:0.65;">${countLabel}</span>
            </div>
            <div class="vp-split-body">
              <h1 class="vp-split-title sl-anim-head">${esc(flatSlide.title)}</h1>
              ${flatSlide.subtitle ? `<p class="vp-split-sub sl-anim-head sl-anim-d1">${esc(flatSlide.subtitle)}</p>` : ''}
              ${splitItemsHtml}
            </div>
            <div class="vp-split-foot">
              ${ARROW_NW_SVG}
              <span class="vp-giant-idx">${esc(padAr(idx + 1))}.</span>
            </div>
          </div>
          <div class="vp-split-media-col ${hasSecondSlot ? 'has-two-slots' : ''} sl-anim-head sl-anim-d1">
            ${renderPlaceholderSlot(flatSlide.image, flatSlide.imagePos, 'main', 'مساحة الصورة الرئيسية')}
            ${hasSecondSlot ? renderPlaceholderSlot(flatSlide.imageSecondary, 'center center', 'secondary', 'مساحة الصورة المساندة') : ''}
          </div>
        </div>
      `;
    }

    // ٣. الأعمدة المرقمة مع مساحة صورة سفلية لكل عمود (vis-columns)
    if (effLayout === 'vis-columns') {
      const colsHtml = items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="vp-col-unit sl-step-el ${shownClass}" data-item-idx="${i}">
            <div class="vp-col-top">
              <div class="vp-col-num-row">
                <span class="vp-col-big-num">${padAr(i + 1)}.</span>
                ${ARROW_NW_SVG}
              </div>
              ${it.tag ? `<span class="vp-col-tag">${esc(it.tag)}</span>` : ''}
              <h3 class="vp-col-title">${esc(it.title)}</h3>
              <p class="vp-col-text">${esc(it.text)}</p>
            </div>
            <div class="vp-col-img-foot">
              ${renderPlaceholderSlot(it.image, it.imagePos, 'item:' + i, 'صورة البند ' + padAr(i + 1))}
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="vp-cols-shell">
          <header class="vp-std-header">
            <div>
              ${flatSlide.eyebrow ? `<div class="vp-std-eyebrow sl-anim-head">${esc(flatSlide.eyebrow)}</div>` : ''}
              <h1 class="vp-std-title sl-anim-head sl-anim-d1">${esc(flatSlide.title)}</h1>
            </div>
            <div class="vp-std-meta">
              <span>${esc(flatSlide.sectionLabel)}</span>
              <span>•</span>
              <span>${countLabel}</span>
            </div>
          </header>
          <div class="vp-cols-grid">${colsHtml}</div>
        </div>
      `;
    }

    // ٤. شبكة البنتو البصرية — بطاقات بنود + عمود صورة متكامل (vis-bento)
    const singleColCls = items.length <= 2 ? 'single-col' : '';
    const cardsHtml = items.map(function (it, i) {
      const shownClass = i < visibleCount ? 'shown' : '';
      return `
        <div class="vp-bento-card sl-step-el ${shownClass}" data-item-idx="${i}">
          <div>
            <div class="vp-bento-card-top" style="margin-bottom:10px;">
              <span class="vp-bento-num">${padAr(i + 1)}.</span>
              ${it.tag ? `<span class="vp-col-tag">${esc(it.tag)}</span>` : ''}
            </div>
            <h3 class="vp-col-title" style="margin-bottom:6px;">${esc(it.title)}</h3>
            <p class="vp-col-text">${esc(it.text)}</p>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="vp-bento-shell">
        <header class="vp-std-header">
          <div>
            ${flatSlide.eyebrow ? `<div class="vp-std-eyebrow sl-anim-head">${esc(flatSlide.eyebrow)}</div>` : ''}
            <h1 class="vp-std-title sl-anim-head sl-anim-d1">${esc(flatSlide.title)}</h1>
          </div>
          <div class="vp-std-meta">
            <span>${esc(flatSlide.sectionLabel)}</span>
            <span>•</span>
            <span>${countLabel}</span>
          </div>
        </header>
        <div class="vp-bento-grid">
          <div class="vp-bento-cards ${singleColCls}">${cardsHtml}</div>
          <div class="vp-bento-media sl-anim-head sl-anim-d2">
            ${renderPlaceholderSlot(flatSlide.image, flatSlide.imagePos, 'main', 'مساحة الصورة المعمارية')}
          </div>
        </div>
      </div>
    `;
  }

  // ==================== رسم الشرائح النصية الصافية (الاستايلات السابقة — بدون صور نهائياً) ====================
  function renderSlideMarkup(flatSlide, idx, totalSlides, visibleCount) {
    const effLayout = resolveEffectiveLayout(flatSlide);
    if (isVisualLayoutName(effLayout)) {
      return renderVisualArchMarkup(flatSlide, effLayout, idx, totalSlides, visibleCount);
    }

    const items = flatSlide.items || [];
    const layout = (items.length === 0) ? 'hero' : effLayout;
    const progressPct = totalSlides > 1 ? (((idx + 1) / totalSlides) * 100).toFixed(1) : 100;

    const topBar = `
      <div class="sl-quiet-arc"></div>
      ${flatSlide.watermark ? `<div class="sl-watermark-num">${esc(flatSlide.watermark)}</div>` : ''}
      <header class="sl-top">
        <div class="sl-top-right">
          <span class="sl-tiny-dot"></span>
          <span>${esc(flatSlide.sectionLabel || deck.title)}</span>
        </div>
        <div class="sl-top-count">${padAr(idx + 1)} / ${padAr(totalSlides)}</div>
      </header>
    `;

    const headBlock = `
      <div class="sl-head-group ${layout === 'hero' ? 'is-centered-hero' : ''}">
        ${flatSlide.eyebrow ? `<div class="sl-eyebrow sl-anim-head">${esc(flatSlide.eyebrow)}</div>` : ''}
        <h1 class="sl-title sl-anim-head sl-anim-d1">${esc(flatSlide.title)}</h1>
        ${flatSlide.subtitle ? `<p class="sl-subtitle sl-anim-head sl-anim-d2">${esc(flatSlide.subtitle)}</p>` : ''}
      </div>
    `;

    let itemsMarkup = '';

    if (layout === 'rows' && items.length > 0) {
      itemsMarkup = `<div class="ly-rows">` + items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="ly-row-item sl-step-el ${shownClass}" data-item-idx="${i}">
            <div class="ly-item-num">${padAr(i + 1)}</div>
            <div class="ly-row-head">
              ${it.tag ? `<span class="ly-item-tag">${esc(it.tag)}</span>` : ''}
              <h3 class="ly-item-title">${esc(it.title)}</h3>
            </div>
            <p class="ly-item-text">${esc(it.text)}</p>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (layout === 'columns' && items.length > 0) {
      itemsMarkup = `<div class="ly-columns">` + items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="ly-col-item sl-step-el ${shownClass}" data-item-idx="${i}">
            <div class="ly-col-num">${padAr(i + 1)}</div>
            ${it.tag ? `<span class="ly-item-tag">${esc(it.tag)}</span>` : ''}
            <h3 class="ly-item-title">${esc(it.title)}</h3>
            <p class="ly-item-text">${esc(it.text)}</p>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (layout === 'cards' && items.length > 0) {
      const cols3 = items.length === 3 ? 'cols-3' : '';
      itemsMarkup = `<div class="ly-cards ${cols3}">` + items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="ly-card-item sl-step-el ${shownClass}" data-item-idx="${i}">
            <div class="ly-card-top">
              ${it.tag ? `<span class="ly-item-tag">${esc(it.tag)}</span>` : `<span></span>`}
              <span class="ly-item-num">${padAr(i + 1)}</span>
            </div>
            <h3 class="ly-item-title">${esc(it.title)}</h3>
            <p class="ly-item-text">${esc(it.text)}</p>
          </div>
        `;
      }).join('') + `</div>`;
    } else if (layout === 'split' && items.length > 0) {
      itemsMarkup = `<div class="ly-split">` + items.map(function (it, i) {
        const shownClass = i < visibleCount ? 'shown' : '';
        return `
          <div class="ly-split-card sl-step-el ${shownClass}" data-item-idx="${i}">
            ${it.tag ? `<span class="ly-item-tag">${esc(it.tag)}</span>` : ''}
            <h3 class="ly-item-title">${esc(it.title)}</h3>
            <p class="ly-item-text">${esc(it.text)}</p>
          </div>
        `;
      }).join('') + `</div>`;
    }

    const bottomBar = `
      <footer class="sl-bottom">
        <span>${esc(flatSlide.footerRight || '')}</span>
        <div class="sl-progress-track">
          <div class="sl-progress-fill" style="width:${progressPct}%"></div>
        </div>
      </footer>
    `;

    return topBar + `<div class="sl-middle">${headBlock}${itemsMarkup}</div>` + bottomBar;
  }

  function normalizeSlideTheme(rawTheme) {
    if (!rawTheme || rawTheme === 'auto') return 'auto';
    if (rawTheme === 'flame') return 'accent';
    return rawTheme;
  }

  function paintCanvas(canvasEl, flatSlide, idx, totalSlides, visibleCount, isPreviewMode) {
    const normTheme = normalizeSlideTheme(flatSlide.theme);
    const themeCls = normTheme !== 'auto' ? ('sl-theme-' + normTheme) : '';
    const effLayout = resolveEffectiveLayout(flatSlide);
    const visCls = isVisualLayoutName(effLayout)
      ? (' is-visual-arch' + (effLayout === 'vis-split' ? ' is-vis-split' : ''))
      : '';

    if (!isPreviewMode && lastStageFlatIdx === idx) {
      canvasEl.className = 'slide-canvas ' + themeCls + visCls + ' slide-entered';
      const stepEls = canvasEl.querySelectorAll('.sl-step-el');
      if (stepEls.length === (flatSlide.items || []).length) {
        stepEls.forEach(function (el, i) {
          el.classList.toggle('shown', i < visibleCount);
        });
        return;
      }
    }

    canvasEl.className = 'slide-canvas ' + themeCls + visCls + (isPreviewMode ? ' is-preview' : '');
    canvasEl.innerHTML = renderSlideMarkup(flatSlide, idx, totalSlides, visibleCount);

    if (isPreviewMode && canvasEl.id === 'editor-slide-canvas') {
      canvasEl.querySelectorAll('[data-slot-key]').forEach(function (slotEl) {
        slotEl.addEventListener('click', function (ev) {
          ev.stopPropagation();
          openImagePickerForSlot(slotEl.getAttribute('data-slot-key'));
        });
      });
    }
    if (!isPreviewMode) {
      lastStageFlatIdx = idx;
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          canvasEl.classList.add('slide-entered');
        });
      });
    }
  }

  function scaleStageBox(frameId, scalerId) {
    const frame = document.getElementById(frameId);
    const scaler = document.getElementById(scalerId);
    if (!frame || !scaler) return;
    const r = frame.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const sc = Math.min(r.width / 1600, r.height / 900);
    scaler.style.transform = 'translate(-50%, -50%) scale(' + sc.toFixed(4) + ')';
  }

  function refreshAllScales() {
    if (currentView === 'editor') {
      scaleStageBox('editor-preview-frame', 'editor-stage-scaler');
    } else if (currentView === 'presenter') {
      scaleStageBox('presenter-preview-frame', 'presenter-stage-scaler');
    } else if (currentView === 'stage') {
      scaleStageBox('public-stage-frame', 'public-stage-scaler');
    }
  }

  function syncViewportHeight() {
    const h = (window.visualViewport && window.visualViewport.height) ? window.visualViewport.height : window.innerHeight;
    if (h > 100) {
      document.documentElement.style.setProperty('--vvh', Math.round(h) + 'px');
    }
    refreshAllScales();
  }

  window.addEventListener('resize', syncViewportHeight);
  window.addEventListener('orientationchange', function () { setTimeout(syncViewportHeight, 120); });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', syncViewportHeight);
    window.visualViewport.addEventListener('scroll', syncViewportHeight);
  }
  syncViewportHeight();

  // ==================== ١. صفحة إعداد وتعديل الاجتماع ====================
  function getFlatIndexForSelectedNode(flatSlides) {
    if (selectedNode.kind === 'cover') return 0;
    if (selectedNode.kind === 'axesSlide') {
      const foundAx = flatSlides.findIndex(function (s) { return s.kind === 'axesSlide'; });
      return foundAx >= 0 ? foundAx : 0;
    }
    if (selectedNode.kind === 'axis') {
      const firstInAx = flatSlides.findIndex(function (s) {
        return s.kind === 'slide' && s.axisIdx === selectedNode.axisIdx;
      });
      return firstInAx >= 0 ? firstInAx : 0;
    }
    if (selectedNode.kind === 'slide') {
      const exact = flatSlides.findIndex(function (s) {
        return s.kind === 'slide' && s.axisIdx === selectedNode.axisIdx && s.slideIdx === selectedNode.slideIdx;
      });
      return exact >= 0 ? exact : 0;
    }
    return 0;
  }

  function renderEditorPreview() {
    applyGlobalDeckTheme();
    const flat = buildFlatSlides();
    const fIdx = getFlatIndexForSelectedNode(flat);
    const target = flat[fIdx] || flat[0];
    const allItemsCount = (target.items || []).length;
    const cntEl = document.getElementById('editor-preview-counter');
    if (cntEl) cntEl.textContent = padAr(fIdx + 1) + ' / ' + padAr(flat.length);
    const mobSlideLbl = document.getElementById('mobile-cur-slide-lbl');
    if (mobSlideLbl) mobSlideLbl.textContent = target.title || target.sectionLabel || 'شريحة';
    paintCanvas(document.getElementById('editor-slide-canvas'), target, fIdx, flat.length, allItemsCount, true);
    refreshAllScales();
  }

  function renderOutlineTree() {
    deckMainTitleInput.value = deck.title || '';

    let html = `
      <button type="button" class="tree-special-btn ${selectedNode.kind === 'cover' ? 'selected' : ''}" data-pick="cover">
        <span>◇ الغلاف الافتتاحي</span>
      </button>
      <button type="button" class="tree-special-btn ${selectedNode.kind === 'axesSlide' ? 'selected' : ''}" data-pick="axesSlide">
        <span>≡ شريحة فهرس المحاور</span>
        <span style="font-size:0.7rem;opacity:0.75;">${deck.showAxesSlide !== false ? 'مفعّلة' : 'مخفية'}</span>
      </button>
    `;

    (deck.axes || []).forEach(function (ax, aIdx) {
      const isAxSel = selectedNode.kind === 'axis' && selectedNode.axisIdx === aIdx;
      const slidesHtml = (ax.slides || []).map(function (sl, sIdx) {
        const isSlSel = selectedNode.kind === 'slide' && selectedNode.axisIdx === aIdx && selectedNode.slideIdx === sIdx;
        return `
          <button type="button" class="tree-slide-btn ${isSlSel ? 'selected' : ''}" data-pick="slide" data-a="${aIdx}" data-s="${sIdx}">
            <span class="tree-slide-idx">${toAr(sIdx + 1)}.</span>
            <span class="tree-slide-label">${esc(sl.title || 'شريحة بدون عنوان')}</span>
          </button>
        `;
      }).join('');

      html += `
        <div class="tree-axis-group">
          <div class="tree-axis-header ${isAxSel ? 'selected' : ''}" data-pick="axis" data-a="${aIdx}">
            <div class="tree-axis-title-wrap">
              <span class="tree-axis-num">${padAr(aIdx + 1)}</span>
              <span class="tree-axis-name">${esc(ax.title || 'محور جديد')}</span>
            </div>
            <span class="tree-axis-count">${toAr((ax.slides || []).length)} شرائح</span>
          </div>
          <div class="tree-slides-list">
            ${slidesHtml}
            <button type="button" class="btn-add-slide-in-axis" data-add-slide="${aIdx}">+ إضافة شريحة</button>
          </div>
        </div>
      `;
    });

    outlineTree.innerHTML = html;

    outlineTree.querySelectorAll('[data-pick]').forEach(function (el) {
      el.addEventListener('click', function () {
        const kind = el.getAttribute('data-pick');
        const a = Number(el.getAttribute('data-a') || 0);
        const s = Number(el.getAttribute('data-s') || 0);
        selectedNode = { kind: kind, axisIdx: a, slideIdx: s };
        openItemIdx = -1;
        editorView.classList.remove('mobile-tree-open');
        const mc = document.getElementById('mobile-tree-caret');
        if (mc) mc.textContent = 'فهرس الشرائح ▾';
        renderOutlineTree();
        renderInspector();
        renderEditorPreview();
      });
    });

    outlineTree.querySelectorAll('[data-add-slide]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const aIdx = Number(btn.getAttribute('data-add-slide'));
        deck.axes[aIdx].slides.push({
          id: uid('sl'),
          layout: 'rows',
          theme: 'auto',
          eyebrow: '',
          title: 'عنوان الشريحة الجديدة',
          subtitle: '',
          progressive: true,
          notes: '',
          items: [
            { id: uid('it'), tag: '', title: 'البند الأول', text: 'تفاصيل البند الأول للجمهور.', notes: '' }
          ]
        });
        selectedNode = { kind: 'slide', axisIdx: aIdx, slideIdx: deck.axes[aIdx].slides.length - 1 };
        onDeckMutated(true);
      });
    });
  }

  function themeOptionsHtml(current) {
    const norm = (current === 'charcoal') ? 'charcoal' : 'auto';
    const opts = [
      { v: 'auto', l: 'فاتح افتراضي' },
      { v: 'charcoal', l: 'داكن (لإبراز شريحة فاصلة أو ختامية)' }
    ];
    return opts.map(function (o) {
      return `<option value="${o.v}" ${norm === o.v ? 'selected' : ''}>${o.l}</option>`;
    }).join('');
  }

  function getArtLabel(imgVal) {
    if (!imgVal) return 'بلاس هولدر فارغ (جاهز لإضافة أي صورة)';
    if (imgVal.startsWith('data:image/')) return 'صورة مرفوعة من الجهاز';
    const list = window.STUDIO_BRAND_ART || [];
    const found = list.find(function (a) { return a.id === imgVal || ('assets/brand/' + a.id) === imgVal; });
    if (found) return found.label;
    return imgVal.length > 42 ? (imgVal.slice(0, 40) + '...') : imgVal;
  }

  function buildSlotControlBoxHtml(slotKey, titleTxt, imgVal) {
    const resolved = resolveImageUrl(imgVal);
    const thumbInner = resolved
      ? `<img src="${esc(resolved)}" alt="" />`
      : `<span>فارغ</span>`;
    return `
      <div class="ed-img-slot-box">
        <div class="ed-img-slot-thumb">${thumbInner}</div>
        <div class="ed-img-slot-info">
          <span class="ed-img-slot-title">${esc(titleTxt)}</span>
          <span class="ed-img-slot-sub">${esc(getArtLabel(imgVal))}</span>
        </div>
        <button type="button" class="btn-add-mini" data-open-slot="${esc(slotKey)}">${resolved ? 'تغيير الصورة' : '+ إضافة صورة'}</button>
      </div>
    `;
  }

  function layoutOptionsHtml(current) {
    const classicOpts = [
      { v: 'rows', l: 'صفوف متسلسلة هادئة (نصي نقي)' },
      { v: 'columns', l: 'أعمدة معمارية مفصولة (نصي نقي)' },
      { v: 'cards', l: 'بطاقات متجاورة ناعمة (نصي نقي)' },
      { v: 'split', l: 'مقارنة ثنائية متوازنة (نصي نقي)' },
      { v: 'hero', l: 'شريحة عنوانية مركزة (نصي نقي)' }
    ];
    const visualOpts = [
      { v: 'vis-cover', l: 'غلاف أو عنوان جانبي متوازن بمساحة صورة' },
      { v: 'vis-split', l: 'انقسام معماري بمساحة صورة جانبية كاملة' },
      { v: 'vis-columns', l: 'أعمدة مرقمة بمساحة صورة أسفل كل بند' },
      { v: 'vis-bento', l: 'شبكة بنتو ببطاقات ومساحة صورة عمودية' }
    ];
    return `
      <optgroup label="قوالب نصية صافية (بدون صور)">
        ${classicOpts.map(function (o) { return `<option value="${o.v}" ${current === o.v ? 'selected' : ''}>${o.l}</option>`; }).join('')}
      </optgroup>
      <optgroup label="قوالب بصرية بمساحات صور مدمجة">
        ${visualOpts.map(function (o) { return `<option value="${o.v}" ${current === o.v ? 'selected' : ''}>${o.l}</option>`; }).join('')}
      </optgroup>
    `;
  }

  function bindInspectorSlotButtons() {
    inspectorMount.querySelectorAll('[data-open-slot]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        openImagePickerForSlot(btn.getAttribute('data-open-slot'));
      });
    });
  }

  function renderInspector() {
    if (selectedNode.kind === 'cover') {
      const c = deck.cover;
      const showImgSlot = isVisualDeckStyle() || isVisualLayoutName(c.layout);
      inspectorMount.innerHTML = `
        <div class="ed-card calm-sheet">
          <div class="ed-card-header">
            <div>
              <span class="calm-crumb">البداية</span>
              <h2 class="ed-card-title">الغلاف الافتتاحي للاجتماع</h2>
            </div>
          </div>

          ${showImgSlot ? buildSlotControlBoxHtml('main', 'صورة الغلاف', c.image) : ''}

          <div class="ed-field">
            <label class="ed-label">العنوان الرئيسي للغلاف</label>
            <input id="cov-title" type="text" class="ed-input ed-input-hero" value="${esc(c.title)}" placeholder="عنوان الاجتماع الرئيسي..." />
          </div>

          <div class="ed-two-cols">
            <div class="ed-field">
              <label class="ed-label">وسم تمهيدي أعلى العنوان</label>
              <input id="cov-eyebrow" type="text" class="ed-input" value="${esc(c.eyebrow)}" placeholder="مثال: اللقاء الدوري..." />
            </div>
            <div class="ed-field">
              <label class="ed-label">التذييل السفلي</label>
              <input id="cov-foot" type="text" class="ed-input" value="${esc(c.footerRight)}" />
            </div>
          </div>

          <div class="ed-field">
            <label class="ed-label">وصف مختصر تحت العنوان</label>
            <textarea id="cov-sub" class="ed-textarea" style="min-height:60px;">${esc(c.subtitle)}</textarea>
          </div>

          <details class="calm-appearance-box">
            <summary>
              <span>تخصيص تقسيمة وألوان الغلاف</span>
              <span class="cab-meta">${c.theme === 'charcoal' ? 'داكن' : 'فاتح افتراضي'} ▾</span>
            </summary>
            <div class="calm-appearance-inner">
              <div class="ed-two-cols" style="margin-bottom:0;">
                <div class="ed-field" style="margin-bottom:0;">
                  <label class="ed-label">تقسيمة الغلاف</label>
                  <select id="cov-layout" class="ed-select">
                    <option value="hero" ${(!c.layout || c.layout === 'hero') ? 'selected' : ''}>تلقائي (يتبع نمط الأجندة)</option>
                    <option value="vis-cover" ${(c.layout === 'vis-cover' || c.layout === 'vis-panoramic') ? 'selected' : ''}>غلاف معماري متوازن بصورة</option>
                    <option value="vis-split" ${c.layout === 'vis-split' ? 'selected' : ''}>غلاف منقسم بصورة جانبية</option>
                  </select>
                </div>
                <div class="ed-field" style="margin-bottom:0;">
                  <label class="ed-label">لون الخلفية</label>
                  <select id="cov-theme" class="ed-select">${themeOptionsHtml(c.theme || 'auto')}</select>
                </div>
              </div>
            </div>
          </details>

          <details class="private-notes-details" ${c.notes ? 'open' : ''}>
            <summary>ملاحظاتي السرية عند افتتاح اللقاء (لا يراها الجمهور)</summary>
            <div class="private-notes-inner">
              <textarea id="cov-notes" placeholder="اكتب نقاط ترحيبك وتوجيهاتك الخاصة هنا...">${esc(c.notes)}</textarea>
            </div>
          </details>
        </div>
      `;

      document.getElementById('cov-layout').addEventListener('change', function (e) {
        c.layout = e.target.value;
        lastStageFlatIdx = -1;
        onDeckMutated(true);
      });
      ['cov-theme:theme', 'cov-eyebrow:eyebrow', 'cov-title:title', 'cov-sub:subtitle', 'cov-foot:footerRight', 'cov-notes:notes'].forEach(function (p) {
        const parts = p.split(':');
        const el = document.getElementById(parts[0]);
        const handler = function (e) {
          deck.cover[parts[1]] = e.target.value;
          lastStageFlatIdx = -1;
          onDeckMutated(false);
        };
        el.addEventListener('input', handler);
        el.addEventListener('change', handler);
      });
      bindInspectorSlotButtons();
      return;
    }

    if (selectedNode.kind === 'axesSlide') {
      const axS = deck.axesSlide || (deck.axesSlide = {});
      const showImgSlot = isVisualDeckStyle() || isVisualLayoutName(axS.layout);
      inspectorMount.innerHTML = `
        <div class="ed-card calm-sheet">
          <div class="ed-card-header">
            <div>
              <span class="calm-crumb">خريطة اللقاء</span>
              <h2 class="ed-card-title">شريحة فهرس المحاور</h2>
            </div>
            <label class="calm-inline-switch">
              <input id="axs-show" type="checkbox" ${deck.showAxesSlide !== false ? 'checked' : ''} />
              <span>إظهار الشريحة في العرض</span>
            </label>
          </div>

          ${showImgSlot ? buildSlotControlBoxHtml('main', 'صورة شريحة المحاور', axS.image) : ''}

          <div class="ed-two-cols">
            <div class="ed-field">
              <label class="ed-label">عنوان الشريحة</label>
              <input id="axs-title" type="text" class="ed-input" value="${esc(axS.title || 'محاور العرض والنقاش')}" />
            </div>
            <div class="ed-field">
              <label class="ed-label">وسم علوي</label>
              <input id="axs-eyebrow" type="text" class="ed-input" value="${esc(axS.eyebrow || 'خريطة الاجتماع')}" />
            </div>
          </div>

          <div class="ed-field">
            <label class="ed-label">وصف مساعد (اختياري)</label>
            <input id="axs-sub" type="text" class="ed-input" value="${esc(axS.subtitle || '')}" />
          </div>

          <details class="calm-appearance-box">
            <summary>
              <span>تخصيص مظهر الشريحة وطريقة ظهور المحاور</span>
              <span class="cab-meta">${axS.progressive ? 'إظهار تدريجي' : 'دفعة واحدة'} ▾</span>
            </summary>
            <div class="calm-appearance-inner">
              <div class="ed-two-cols">
                <div class="ed-field" style="margin-bottom:0;">
                  <label class="ed-label">تقسيمة شريحة المحاور</label>
                  <select id="axs-layout" class="ed-select">
                    <option value="rows" ${(!axS.layout || axS.layout === 'rows') ? 'selected' : ''}>تلقائي (يتبع نمط الأجندة)</option>
                    <option value="vis-split" ${axS.layout === 'vis-split' ? 'selected' : ''}>انقسام بصورة جانبية</option>
                    <option value="vis-columns" ${axS.layout === 'vis-columns' ? 'selected' : ''}>أعمدة بصورة لكل محور</option>
                  </select>
                </div>
                <div class="ed-field" style="margin-bottom:0;">
                  <label class="ed-label">لون الخلفية</label>
                  <select id="axs-theme" class="ed-select">${themeOptionsHtml(axS.theme || 'auto')}</select>
                </div>
              </div>
              <label class="progressive-toggle-row">
                <input id="axs-prog" type="checkbox" ${axS.progressive ? 'checked' : ''} />
                <div>
                  <span class="progressive-toggle-text">إظهار المحاور واحداً بعد الآخر بزر «التالي»</span>
                </div>
              </label>
            </div>
          </details>

          <details class="private-notes-details" ${axS.notes ? 'open' : ''}>
            <summary>ملاحظاتي السرية لشريحة المحاور (لا يراها الجمهور)</summary>
            <div class="private-notes-inner">
              <textarea id="axs-notes" placeholder="نقاط التمهيد للمحاور...">${esc(axS.notes || '')}</textarea>
            </div>
          </details>
        </div>
      `;

      document.getElementById('axs-show').addEventListener('change', function (e) {
        deck.showAxesSlide = e.target.checked;
        onDeckMutated(true);
      });
      document.getElementById('axs-layout').addEventListener('change', function (e) {
        axS.layout = e.target.value;
        lastStageFlatIdx = -1;
        onDeckMutated(true);
      });
      document.getElementById('axs-prog').addEventListener('change', function (e) {
        axS.progressive = e.target.checked;
        onDeckMutated(false);
      });
      ['axs-theme:theme', 'axs-eyebrow:eyebrow', 'axs-title:title', 'axs-sub:subtitle', 'axs-notes:notes'].forEach(function (pair) {
        const parts = pair.split(':');
        const el = document.getElementById(parts[0]);
        const handler = function (e) {
          axS[parts[1]] = e.target.value;
          lastStageFlatIdx = -1;
          onDeckMutated(false);
        };
        el.addEventListener('input', handler);
        el.addEventListener('change', handler);
      });
      bindInspectorSlotButtons();
      return;
    }

    if (selectedNode.kind === 'axis') {
      const aIdx = selectedNode.axisIdx;
      const ax = deck.axes[aIdx];
      if (!ax) return;

      inspectorMount.innerHTML = `
        <div class="ed-card calm-sheet">
          <div class="ed-card-header">
            <div>
              <span class="calm-crumb">قسم في الأجندة</span>
              <h2 class="ed-card-title">المحور ${padAr(aIdx + 1)}</h2>
            </div>
            <div class="ed-actions-row">
              <button id="ax-up" type="button" class="icon-act-btn" title="تحريك لأعلى" ${aIdx === 0 ? 'disabled' : ''}>↑</button>
              <button id="ax-down" type="button" class="icon-act-btn" title="تحريك لأسفل" ${aIdx === deck.axes.length - 1 ? 'disabled' : ''}>↓</button>
              <button id="ax-del" type="button" class="icon-act-btn danger" ${deck.axes.length <= 1 ? 'disabled' : ''}>حذف</button>
            </div>
          </div>
          <div class="ed-field">
            <label class="ed-label">عنوان المحور</label>
            <input id="ax-title" type="text" class="ed-input ed-input-hero" value="${esc(ax.title)}" />
          </div>
          <div class="ed-field">
            <label class="ed-label">وصف المحور المختصر</label>
            <textarea id="ax-sub" class="ed-textarea">${esc(ax.subtitle || '')}</textarea>
          </div>
        </div>
      `;

      document.getElementById('ax-title').addEventListener('input', function (e) {
        ax.title = e.target.value;
        renderOutlineTree();
        onDeckMutated(false);
      });
      document.getElementById('ax-sub').addEventListener('input', function (e) {
        ax.subtitle = e.target.value;
        onDeckMutated(false);
      });
      document.getElementById('ax-up').addEventListener('click', function () {
        if (aIdx > 0) {
          const tmp = deck.axes[aIdx - 1];
          deck.axes[aIdx - 1] = deck.axes[aIdx];
          deck.axes[aIdx] = tmp;
          selectedNode.axisIdx = aIdx - 1;
          onDeckMutated(true);
        }
      });
      document.getElementById('ax-down').addEventListener('click', function () {
        if (aIdx < deck.axes.length - 1) {
          const tmp = deck.axes[aIdx + 1];
          deck.axes[aIdx + 1] = deck.axes[aIdx];
          deck.axes[aIdx] = tmp;
          selectedNode.axisIdx = aIdx + 1;
          onDeckMutated(true);
        }
      });
      document.getElementById('ax-del').addEventListener('click', function () {
        if (deck.axes.length > 1) {
          deck.axes.splice(aIdx, 1);
          selectedNode = { kind: 'cover', axisIdx: 0, slideIdx: 0 };
          onDeckMutated(true);
        }
      });
      return;
    }

    const aIdx = selectedNode.axisIdx;
    const sIdx = selectedNode.slideIdx;
    const ax = deck.axes[aIdx];
    if (!ax || !ax.slides[sIdx]) return;
    const sl = ax.slides[sIdx];
    sl.items = Array.isArray(sl.items) ? sl.items : [];
    if (openItemIdx >= sl.items.length) openItemIdx = -1;

    const effSlideLayout = resolveEffectiveLayout({
      kind: 'slide',
      layout: sl.layout || 'rows',
      items: sl.items
    });
    const hasSlideMainSlot = (effSlideLayout === 'vis-cover' || effSlideLayout === 'vis-split' || effSlideLayout === 'vis-bento');
    const hasSlideSecondarySlot = (effSlideLayout === 'vis-split');
    const hasPerItemSlots = (effSlideLayout === 'vis-columns');

    const itemsCardsHtml = sl.items.map(function (it, i) {
      const isOpen = (i === openItemIdx);
      return `
        <div class="item-acc-card ${isOpen ? 'is-open' : ''}" data-item-card="${i}">
          <div class="item-acc-head" data-acc-toggle="${i}">
            <div class="iah-main">
              <span class="item-badge-num">${padAr(i + 1)}</span>
              <strong class="iah-title" data-it-live-title="${i}">${esc(it.title || 'بند بدون عنوان')}</strong>
              ${it.notes && it.notes.trim() ? `<span class="iah-note-dot" title="يحتوي ملاحظة خاصة">ملاحظة</span>` : ''}
            </div>
            <div class="ed-actions-row" data-stop-prop="1">
              <button type="button" class="icon-act-btn subtle" data-it-up="${i}" title="لأعلى" ${i === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" class="icon-act-btn subtle" data-it-down="${i}" title="لأسفل" ${i === sl.items.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" class="icon-act-btn danger subtle" data-it-del="${i}">حذف</button>
              <span class="iah-caret">${isOpen ? '▴' : '▾'}</span>
            </div>
          </div>

          ${isOpen ? `
            <div class="item-acc-body">
              ${hasPerItemSlots ? buildSlotControlBoxHtml('item:' + i, 'صورة البند ' + padAr(i + 1), it.image) : ''}
              <div class="ed-two-cols">
                <div class="ed-field">
                  <label class="ed-label">عنوان البند</label>
                  <input type="text" class="ed-input" data-it-field="title" data-i="${i}" value="${esc(it.title)}" />
                </div>
                <div class="ed-field">
                  <label class="ed-label">وسم صغير (اختياري)</label>
                  <input type="text" class="ed-input" data-it-field="tag" data-i="${i}" value="${esc(it.tag)}" placeholder="مثال: أولوية..." />
                </div>
              </div>
              <div class="ed-field">
                <label class="ed-label">تفاصيل البند المعروضة للجمهور</label>
                <textarea class="ed-textarea" style="min-height:56px;" data-it-field="text" data-i="${i}">${esc(it.text)}</textarea>
              </div>
              <div class="ed-field calm-private-inline">
                <label class="ed-label private-lbl">ملاحظتي السرية عند عرض هذا البند (لا يراها الجمهور)</label>
                <textarea class="ed-textarea private-ta" style="min-height:52px;" data-it-field="notes" data-i="${i}" placeholder="نقاط حديثك الخاصة لهذا البند...">${esc(it.notes)}</textarea>
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    inspectorMount.innerHTML = `
      <div class="ed-card calm-sheet">
        <div class="ed-card-header">
          <div>
            <span class="calm-crumb">${esc(ax.title || ('المحور ' + padAr(aIdx + 1)))} • الشريحة ${toAr(sIdx + 1)}</span>
            <h2 class="ed-card-title">محتوى الشريحة</h2>
          </div>
          <div class="ed-actions-row">
            <button id="sl-up" type="button" class="icon-act-btn" title="تحريك لأعلى" ${sIdx === 0 ? 'disabled' : ''}>↑</button>
            <button id="sl-down" type="button" class="icon-act-btn" title="تحريك لأسفل" ${sIdx === ax.slides.length - 1 ? 'disabled' : ''}>↓</button>
            <button id="sl-del" type="button" class="icon-act-btn danger">حذف الشريحة</button>
          </div>
        </div>

        ${hasSlideMainSlot ? buildSlotControlBoxHtml('main', 'الصورة الرئيسية في الشريحة', sl.image) : ''}
        ${hasSlideSecondarySlot ? buildSlotControlBoxHtml('secondary', 'صورة ثانية مقسومة (اختياري)', sl.imageSecondary) : ''}

        <div class="ed-field">
          <label class="ed-label">عنوان الشريحة الرئيسي</label>
          <input id="sl-title" type="text" class="ed-input ed-input-hero" value="${esc(sl.title)}" placeholder="اكتب الفكرة الرئيسية للشريحة..." />
        </div>

        <div class="ed-two-cols">
          <div class="ed-field">
            <label class="ed-label">وسم علوي قصير (اختياري)</label>
            <input id="sl-eyebrow" type="text" class="ed-input" value="${esc(sl.eyebrow)}" placeholder="مثال: المحور الأول..." />
          </div>
          <div class="ed-field">
            <label class="ed-label">سطر وصفي مختصر (اختياري)</label>
            <input id="sl-sub" type="text" class="ed-input" value="${esc(sl.subtitle)}" placeholder="توضيح مكمل للعنوان..." />
          </div>
        </div>

        <details class="calm-appearance-box">
          <summary>
            <span>تخصيص تقسيمة الشريحة وطريقة ظهور البنود</span>
            <span class="cab-meta">${sl.progressive ? 'إظهار تدريجي' : 'دفعة واحدة'} ▾</span>
          </summary>
          <div class="calm-appearance-inner">
            <div class="ed-two-cols">
              <div class="ed-field" style="margin-bottom:0;">
                <label class="ed-label">تقسيمة الشريحة</label>
                <select id="sl-layout" class="ed-select">${layoutOptionsHtml(sl.layout || 'rows')}</select>
              </div>
              <div class="ed-field" style="margin-bottom:0;">
                <label class="ed-label">لون الخلفية</label>
                <select id="sl-theme" class="ed-select">${themeOptionsHtml(sl.theme || 'auto')}</select>
              </div>
            </div>
            <label class="progressive-toggle-row">
              <input id="sl-prog" type="checkbox" ${sl.progressive ? 'checked' : ''} />
              <div>
                <span class="progressive-toggle-text">إظهار البنود تدريجياً واحداً بعد الآخر عند الضغط على «التالي»</span>
              </div>
            </label>
          </div>
        </details>

        <details class="private-notes-details" ${sl.notes ? 'open' : ''}>
          <summary>ملاحظاتي السرية العامة لهذه الشريحة (لا يراها الجمهور)</summary>
          <div class="private-notes-inner">
            <textarea id="sl-notes" placeholder="تذكير خاص لك قبل الدخول في بنود الشريحة...">${esc(sl.notes)}</textarea>
          </div>
        </details>
      </div>

      <div class="ed-card calm-sheet">
        <div class="items-section-head">
          <div>
            <span class="ed-card-title">بنود الشريحة (${toAr(sl.items.length)})</span>
            <span class="calm-sub-inline">اضغط على أي بند لفتحه وتعديله بهدوء</span>
          </div>
          <button id="btn-add-item" type="button" class="btn-add-mini">+ إضافة بند</button>
        </div>
        <div class="items-acc-list">
          ${itemsCardsHtml || '<p class="calm-empty-items">لا توجد بنود بعد — اضغط «+ إضافة بند» لإضافة النقطة الأولى.</p>'}
        </div>
      </div>
    `;

    document.getElementById('sl-layout').addEventListener('change', function (e) { sl.layout = e.target.value; lastStageFlatIdx = -1; onDeckMutated(true); });
    document.getElementById('sl-theme').addEventListener('change', function (e) { sl.theme = e.target.value; lastStageFlatIdx = -1; onDeckMutated(false); });
    bindInspectorSlotButtons();
    document.getElementById('sl-prog').addEventListener('change', function (e) { sl.progressive = e.target.checked; onDeckMutated(true); });
    document.getElementById('sl-eyebrow').addEventListener('input', function (e) { sl.eyebrow = e.target.value; onDeckMutated(false); });
    document.getElementById('sl-title').addEventListener('input', function (e) { sl.title = e.target.value; renderOutlineTree(); onDeckMutated(false); });
    document.getElementById('sl-sub').addEventListener('input', function (e) { sl.subtitle = e.target.value; onDeckMutated(false); });
    document.getElementById('sl-notes').addEventListener('input', function (e) { sl.notes = e.target.value; onDeckMutated(false); });

    document.getElementById('sl-up').addEventListener('click', function () {
      if (sIdx > 0) {
        const tmp = ax.slides[sIdx - 1];
        ax.slides[sIdx - 1] = ax.slides[sIdx];
        ax.slides[sIdx] = tmp;
        selectedNode.slideIdx = sIdx - 1;
        onDeckMutated(true);
      }
    });
    document.getElementById('sl-down').addEventListener('click', function () {
      if (sIdx < ax.slides.length - 1) {
        const tmp = ax.slides[sIdx + 1];
        ax.slides[sIdx + 1] = ax.slides[sIdx];
        ax.slides[sIdx] = tmp;
        selectedNode.slideIdx = sIdx + 1;
        onDeckMutated(true);
      }
    });
    document.getElementById('sl-del').addEventListener('click', function () {
      ax.slides.splice(sIdx, 1);
      if (ax.slides.length > 0) selectedNode.slideIdx = Math.max(0, sIdx - 1);
      else selectedNode = { kind: 'axis', axisIdx: aIdx, slideIdx: 0 };
      onDeckMutated(true);
    });

    document.getElementById('btn-add-item').addEventListener('click', function () {
      sl.items.push({ id: uid('it'), tag: '', title: 'عنوان البند الجديد', text: 'تفاصيل مختصرة للجمهور.', notes: '' });
      if (sl.layout === 'hero') sl.layout = 'rows';
      openItemIdx = sl.items.length - 1;
      onDeckMutated(true);
    });

    inspectorMount.querySelectorAll('[data-acc-toggle]').forEach(function (headEl) {
      headEl.addEventListener('click', function (ev) {
        if (ev.target.closest('[data-stop-prop]')) return;
        const idx = Number(headEl.getAttribute('data-acc-toggle'));
        openItemIdx = (openItemIdx === idx) ? -1 : idx;
        renderInspector();
      });
    });

    inspectorMount.querySelectorAll('[data-it-field]').forEach(function (inp) {
      inp.addEventListener('input', function (e) {
        const idx = Number(inp.getAttribute('data-i'));
        const field = inp.getAttribute('data-it-field');
        if (sl.items[idx]) {
          sl.items[idx][field] = e.target.value;
          if (field === 'title') {
            const liveTitleEl = inspectorMount.querySelector('[data-it-live-title="' + idx + '"]');
            if (liveTitleEl) liveTitleEl.textContent = e.target.value || 'بند بدون عنوان';
          }
          onDeckMutated(false);
        }
      });
    });

    inspectorMount.querySelectorAll('[data-it-up]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const idx = Number(btn.getAttribute('data-it-up'));
        if (idx > 0) {
          const tmp = sl.items[idx - 1];
          sl.items[idx - 1] = sl.items[idx];
          sl.items[idx] = tmp;
          openItemIdx = idx - 1;
          onDeckMutated(true);
        }
      });
    });

    inspectorMount.querySelectorAll('[data-it-down]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const idx = Number(btn.getAttribute('data-it-down'));
        if (idx < sl.items.length - 1) {
          const tmp = sl.items[idx + 1];
          sl.items[idx + 1] = sl.items[idx];
          sl.items[idx] = tmp;
          openItemIdx = idx + 1;
          onDeckMutated(true);
        }
      });
    });

    inspectorMount.querySelectorAll('[data-it-del]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        const delIdx = Number(btn.getAttribute('data-it-del'));
        sl.items.splice(delIdx, 1);
        if (openItemIdx >= sl.items.length) openItemIdx = Math.max(0, sl.items.length - 1);
        onDeckMutated(true);
      });
    });
  }

  function onDeckMutated(rebuildInspector) {
    applyGlobalDeckTheme();
    if (rebuildInspector) {
      renderOutlineTree();
      renderInspector();
    }
    renderEditorPreview();
    if (cloud) cloud.scheduleSaveDeck(deck);
  }

  // ==================== ٢. لوحة الملقي + شاشة الجمهور ====================
  function clampLiveState(flatSlides) {
    if (flatSlides.length === 0) return;
    live.flatIndex = Math.max(0, Math.min(flatSlides.length - 1, live.flatIndex));
    const cur = flatSlides[live.flatIndex];
    const maxItems = (cur.items || []).length;
    if (!cur.progressive || maxItems === 0) {
      live.revealedCount = maxItems;
    } else {
      live.revealedCount = Math.max(0, Math.min(maxItems, live.revealedCount));
    }
  }

  function advanceForward() {
    const flat = buildFlatSlides();
    clampLiveState(flat);
    const cur = flat[live.flatIndex];
    const totalItems = (cur.items || []).length;

    if (cur.progressive && live.revealedCount < totalItems) {
      live.revealedCount += 1;
      renderActiveViews(true);
      return;
    }

    if (live.flatIndex < flat.length - 1) {
      live.flatIndex += 1;
      live.revealedCount = getInitialRevealedForSlide(flat[live.flatIndex]);
      renderActiveViews(true);
    }
  }

  function stepBackward() {
    const flat = buildFlatSlides();
    clampLiveState(flat);
    const cur = flat[live.flatIndex];

    if (cur.progressive && live.revealedCount > 0) {
      live.revealedCount -= 1;
      renderActiveViews(true);
      return;
    }

    if (live.flatIndex > 0) {
      live.flatIndex -= 1;
      const prevSlide = flat[live.flatIndex];
      live.revealedCount = (prevSlide.items || []).length;
      renderActiveViews(true);
    }
  }

  function jumpToFlatSlide(targetIdx) {
    const flat = buildFlatSlides();
    if (targetIdx < 0 || targetIdx >= flat.length) return;
    live.flatIndex = targetIdx;
    live.revealedCount = getInitialRevealedForSlide(flat[targetIdx]);
    document.getElementById('mobile-slides-drawer').hidden = true;
    renderActiveViews(true);
  }

  function renderPresenterView() {
    applyGlobalDeckTheme();
    const flat = buildFlatSlides();
    clampLiveState(flat);
    const cur = flat[live.flatIndex];
    const totalItems = (cur.items || []).length;

    paintCanvas(
      document.getElementById('presenter-slide-canvas'),
      cur,
      live.flatIndex,
      flat.length,
      live.revealedCount,
      true
    );
    refreshAllScales();

    const counterTxt = padAr(live.flatIndex + 1) + ' / ' + padAr(flat.length);
    document.getElementById('p-slide-counter').textContent = counterTxt;
    document.getElementById('p-drawer-btn-label').textContent = 'الشرائح (' + toAr(live.flatIndex + 1) + '/' + toAr(flat.length) + ')';

    const nextSl = flat[live.flatIndex + 1];
    document.getElementById('p-next-title').textContent = nextSl ? nextSl.title : 'نهاية العرض';
    document.getElementById('p-current-title').textContent = cur.title;

    const stepBanner = document.getElementById('p-step-banner');
    if (cur.progressive && totalItems > 0) {
      if (live.revealedCount === 0) {
        stepBanner.textContent = 'العناصر مخفية الآن (٠ من ' + toAr(totalItems) + ') — اضغط «التالي» لإظهار العنصر الأول.';
      } else if (live.revealedCount < totalItems) {
        stepBanner.textContent = 'ظاهر للجمهور: ' + toAr(live.revealedCount) + ' من ' + toAr(totalItems) + ' — اضغط «التالي» لإظهار العنصر القادم.';
      } else {
        stepBanner.textContent = 'اكتملت عناصر الشريحة (' + toAr(totalItems) + ' من ' + toAr(totalItems) + ') — الضغطة التالية للشريحة القادمة.';
      }
    } else {
      stepBanner.textContent = 'الشريحة معروضة كاملة أمام الجمهور.';
    }

    let notesHtml = '';
    if (cur.notes && cur.notes.trim()) {
      notesHtml += `
        <div class="note-block">
          <div class="note-block-label">ملاحظات الشريحة العامة</div>
          <div class="note-block-text">${esc(cur.notes)}</div>
        </div>
      `;
    }

    (cur.items || []).forEach(function (it, i) {
      const isCurrentItem = cur.progressive && (live.revealedCount === i + 1);
      if (it.notes && it.notes.trim()) {
        notesHtml += `
          <div class="note-block ${isCurrentItem ? 'active-item-note' : ''}">
            <div class="note-block-label">ملاحظات العنصر ${padAr(i + 1)}: ${esc(it.title)} ${isCurrentItem ? '• (معروض الآن)' : ''}</div>
            <div class="note-block-text">${esc(it.notes)}</div>
          </div>
        `;
      } else if (isCurrentItem) {
        notesHtml += `
          <div class="note-block active-item-note">
            <div class="note-block-label">العنصر المعروض الآن (${padAr(i + 1)})</div>
            <div class="note-block-text">${esc(it.title)} — ${esc(it.text)}</div>
          </div>
        `;
      }
    });

    if (!notesHtml) {
      notesHtml = `<div class="note-block"><div class="note-block-text" style="color:rgba(255,255,255,0.55);">لا توجد ملاحظات خاصة مسجلة لهذه الشريحة.</div></div>`;
    }
    const notesContainer = document.getElementById('p-notes-scroll');
    notesContainer.innerHTML = notesHtml;
    const activeNoteEl = notesContainer.querySelector('.active-item-note');
    if (activeNoteEl && activeNoteEl.scrollIntoView) {
      activeNoteEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    const prevBtn = document.getElementById('btn-p-prev');
    const nextBtn = document.getElementById('btn-p-next');
    const nextLbl = document.getElementById('p-next-btn-label');

    prevBtn.disabled = (live.flatIndex === 0 && (!cur.progressive || live.revealedCount === 0));
    const isAtVeryEnd = (live.flatIndex === flat.length - 1) && (!cur.progressive || live.revealedCount >= totalItems);
    nextBtn.disabled = isAtVeryEnd;

    if (cur.progressive && live.revealedCount < totalItems) {
      nextLbl.textContent = 'إظهار العنصر ' + toAr(live.revealedCount + 1) + ' من ' + toAr(totalItems) + ' ←';
    } else if (live.flatIndex < flat.length - 1) {
      nextLbl.textContent = 'الشريحة التالية ←';
    } else {
      nextLbl.textContent = 'نهاية العرض';
    }

    const slidesBtnsHtml = flat.map(function (sl, i) {
      return `
        <button type="button" class="p-jump-btn ${i === live.flatIndex ? 'active' : ''}" data-jump="${i}">
          ${padAr(i + 1)}. ${esc(sl.title)}
        </button>
      `;
    }).join('');

    const jumpDesktop = document.getElementById('p-slides-Jump');
    const jumpMobile = document.getElementById('mobile-drawer-items');
    jumpDesktop.innerHTML = slidesBtnsHtml;
    jumpMobile.innerHTML = slidesBtnsHtml;

    document.querySelectorAll('[data-jump]').forEach(function (b) {
      b.addEventListener('click', function () {
        jumpToFlatSlide(Number(b.getAttribute('data-jump')));
      });
    });
  }

  function renderStageView() {
    applyGlobalDeckTheme();
    const flat = buildFlatSlides();
    clampLiveState(flat);
    const cur = flat[live.flatIndex];
    paintCanvas(
      document.getElementById('public-slide-canvas'),
      cur,
      live.flatIndex,
      flat.length,
      live.revealedCount,
      false
    );
    refreshAllScales();
  }

  function renderActiveViews(broadcastNow) {
    applyGlobalDeckTheme();
    if (currentView === 'editor') {
      renderEditorPreview();
    } else if (currentView === 'presenter') {
      renderPresenterView();
    } else if (currentView === 'stage') {
      renderStageView();
    }

    if (recorder && recorder.notifySlideStateChanged) {
      recorder.notifySlideStateChanged();
    }

    if (broadcastNow && cloud) {
      cloud.pushLiveState(live.flatIndex, live.revealedCount);
    }
  }

  // ==================== التبديل والروابط وحجب أي شريط عائم خارجي ====================
  (function suppressFloatingPreviewDrawer() {
    function sweepInjectedNodes(root) {
      if (!root || !root.querySelectorAll) return;
      const nodes = root.querySelectorAll(
        'div[data-netlify-deploy-id], [data-netlify-cdp], #netlify-cdp-loader, netlify-drawer, script[src*="netlify-cdp"], iframe[src*="app.netlify.com"], iframe[src*="netlify-cdp"]'
      );
      nodes.forEach(function (el) {
        try { el.remove(); } catch (_) { el.style.setProperty('display', 'none', 'important'); }
      });
    }
    sweepInjectedNodes(document);
    if (window.MutationObserver) {
      const obs = new MutationObserver(function () { sweepInjectedNodes(document); });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    }
  })();

  function buildShareUrl(viewName) {
    const u = new URL(window.location.href);
    u.searchParams.delete('mode');
    u.searchParams.delete('room');
    u.searchParams.set('view', viewName);
    u.searchParams.set('deck', currentCode);
    return u.toString();
  }

  const PUBLIC_CLOUD_STUDIO_URL = 'https://selimtheai27-commits.github.io/sync-deck-studio/';

  function buildCleanPublicUrl(viewName) {
    if (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') {
      const pub = new URL(PUBLIC_CLOUD_STUDIO_URL);
      pub.searchParams.set('view', viewName);
      pub.searchParams.set('deck', currentCode);
      return pub.toString();
    }
    const u = new URL(buildShareUrl(viewName));
    if (u.hostname.endsWith('.netlify.app') && u.hostname.indexOf('--') > 0) {
      u.hostname = u.hostname.split('--').pop();
    }
    return u.toString();
  }

  function showToast(txt) {
    const el = document.getElementById('toast-msg');
    el.textContent = txt;
    el.hidden = false;
    setTimeout(function () { el.hidden = true; }, 2400);
  }

  function copyLink(url, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { showToast(label); });
    } else {
      const t = document.createElement('textarea');
      t.value = url;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      document.body.removeChild(t);
      showToast(label);
    }
  }

  function closeQuickMenu() {
    const pop = document.getElementById('quick-tools-popover');
    const btn = document.getElementById('btn-quick-menu');
    if (pop) pop.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function switchView(newView) {
    currentView = newView;
    closeQuickMenu();
    document.body.setAttribute('data-view', newView);
    window.history.replaceState({}, '', buildShareUrl(newView));

    editorView.hidden = newView !== 'editor';
    presenterView.hidden = newView !== 'presenter';
    stageView.hidden = newView !== 'stage';

    document.getElementById('tab-editor').classList.toggle('active', newView === 'editor');
    document.getElementById('tab-presenter').classList.toggle('active', newView === 'presenter');

    const primaryCta = document.getElementById('btn-top-primary-cta');
    if (primaryCta) {
      primaryCta.textContent = (newView === 'presenter') ? 'شاشة الجمهور ↗' : 'ابدأ التقديم ←';
    }

    if (newView === 'editor') {
      renderOutlineTree();
      renderInspector();
      renderEditorPreview();
    } else if (newView === 'presenter') {
      if (!timerRef) {
        timerRef = setInterval(function () {
          timerSec++;
          const m = padAr(Math.floor(timerSec / 60));
          const s = padAr(timerSec % 60);
          document.getElementById('p-timer').textContent = m + ':' + s;
        }, 1000);
      }
      renderPresenterView();
    } else if (newView === 'stage') {
      lastStageFlatIdx = -1;
      const tools = document.querySelector('.stage-floating-tools');
      tools.classList.add('show-briefly');
      setTimeout(function () { tools.classList.remove('show-briefly'); }, 2800);
      renderStageView();
    }

    requestAnimationFrame(refreshAllScales);
  }

  async function connectToDeck(codeToLoad) {
    if (cloud && cloud.destroy) cloud.destroy();
    currentCode = (codeToLoad || 'spine-01').trim();
    if (activeDeckPillEl) activeDeckPillEl.textContent = currentCode;
    window.history.replaceState({}, '', buildShareUrl(currentView));

    saveStatusEl.textContent = 'جارٍ التحميل...';
    saveStatusEl.classList.add('saving');

    try {
      const rawCached = localStorage.getItem('studio_deck_doc_' + currentCode);
      if (rawCached) {
        const parsedCached = JSON.parse(rawCached);
        if (parsedCached && parsedCached.deck) {
          deck = parsedCached.deck;
          if (!deck.deckTheme) deck.deckTheme = 'warm-ivory';
          applyGlobalDeckTheme();
          switchView(currentView);
        }
      }
    } catch (_) {}

    cloud = window.createStudioCloud(currentCode, {
      onLiveState: function (st) {
        if (!st || typeof st.flatIndex !== 'number') return;
        live.flatIndex = st.flatIndex;
        live.revealedCount = st.revealedCount;
        renderActiveViews(false);
      },
      onRemoteDeck: function (remoteDeck) {
        if (!remoteDeck) return;
        deck = remoteDeck;
        if (!deck.deckTheme) deck.deckTheme = 'warm-ivory';
        applyGlobalDeckTheme();
        lastStageFlatIdx = -1;
        if (currentView === 'editor') {
          renderOutlineTree();
          renderInspector();
        }
        renderActiveViews(false);
      },
      onSaveStatus: function (status) {
        if (status === 'saving') {
          saveStatusEl.textContent = 'يحفظ...';
          saveStatusEl.classList.add('saving');
        } else if (status === 'saved') {
          saveStatusEl.textContent = '✓ محفوظ';
          saveStatusEl.classList.remove('saving');
        } else {
          saveStatusEl.textContent = 'محفوظ محلياً';
          saveStatusEl.classList.remove('saving');
        }
      },
      onConnection: function (online) {
        const pDot = document.getElementById('p-sync-dot');
        if (pDot) pDot.classList.toggle('offline', !online);
        const stLbl = document.getElementById('stage-conn-label');
        if (stLbl) stLbl.textContent = online ? ('متصل لحظياً • ' + currentCode) : 'تزامن محلي';
      },
      onRecSignal: function (pkt) {
        if (recorder && recorder.handleIncomingRecSignal) {
          recorder.handleIncomingRecSignal(pkt);
        }
      }
    });

    const loaded = await cloud.loadMeeting();
    deck = loaded.deck;
    if (!deck.deckTheme) deck.deckTheme = 'warm-ivory';
    applyGlobalDeckTheme();

    const flat = buildFlatSlides();
    if (loaded.liveState && typeof loaded.liveState.flatIndex === 'number') {
      live.flatIndex = loaded.liveState.flatIndex;
      live.revealedCount = loaded.liveState.revealedCount;
      clampLiveState(flat);
    } else {
      live.flatIndex = 0;
      live.revealedCount = getInitialRevealedForSlide(flat[0]);
    }

    saveStatusEl.textContent = '✓ محفوظ';
    saveStatusEl.classList.remove('saving');
    switchView(currentView);
  }

  // ==================== الأحداث والأزرار الهادئة ====================
  document.getElementById('tab-editor').addEventListener('click', function () { switchView('editor'); });
  document.getElementById('tab-presenter').addEventListener('click', function () { switchView('presenter'); });
  document.getElementById('btn-open-stage-win').addEventListener('click', function () { closeQuickMenu(); window.open(buildCleanPublicUrl('stage'), '_blank'); });
  document.getElementById('btn-p-open-stage').addEventListener('click', function () { window.open(buildCleanPublicUrl('stage'), '_blank'); });

  const quickMenuBtn = document.getElementById('btn-quick-menu');
  const quickMenuPop = document.getElementById('quick-tools-popover');
  if (quickMenuBtn && quickMenuPop) {
    quickMenuBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      const nextOpen = quickMenuPop.hidden;
      quickMenuPop.hidden = !nextOpen;
      quickMenuBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });
    quickMenuPop.addEventListener('click', function () {
      setTimeout(closeQuickMenu, 40);
    });
    document.addEventListener('click', function (ev) {
      if (!quickMenuPop.hidden && !ev.target.closest('.quick-menu-wrap')) {
        closeQuickMenu();
      }
    });
  }

  const topLivePillBtn = document.getElementById('top-live-rec-pill');
  if (topLivePillBtn) {
    topLivePillBtn.addEventListener('click', function () {
      switchView('presenter');
    });
  }

  const topPrimaryCta = document.getElementById('btn-top-primary-cta');
  if (topPrimaryCta) {
    topPrimaryCta.addEventListener('click', function () {
      if (currentView === 'presenter') {
        window.open(buildCleanPublicUrl('stage'), '_blank');
      } else {
        document.getElementById('btn-start-presenting-now').click();
      }
    });
  }

  const segTextBtn = document.getElementById('theme-seg-text');
  const segVisBtn = document.getElementById('theme-seg-visual');
  if (segTextBtn && segVisBtn) {
    segTextBtn.addEventListener('click', function () {
      deck.deckTheme = 'classic-text';
      lastStageFlatIdx = -1;
      onDeckMutated(true);
      renderActiveViews(false);
    });
    segVisBtn.addEventListener('click', function () {
      deck.deckTheme = 'visual-studio';
      lastStageFlatIdx = -1;
      onDeckMutated(true);
      renderActiveViews(false);
    });
  }

  const mobTreeBtn = document.getElementById('btn-toggle-mobile-tree');
  if (mobTreeBtn) {
    mobTreeBtn.addEventListener('click', function () {
      const opened = editorView.classList.toggle('mobile-tree-open');
      const caret = document.getElementById('mobile-tree-caret');
      if (caret) caret.textContent = opened ? 'إخفاء الفهرس ▴' : 'فهرس الشرائح ▾';
    });
  }

  document.getElementById('btn-copy-presenter-url').addEventListener('click', function () {
    copyLink(buildCleanPublicUrl('presenter'), 'تم نسخ رابط الهاتف الصافي (لوحة الملقي)');
  });
  document.getElementById('btn-copy-stage-url').addEventListener('click', function () {
    copyLink(buildCleanPublicUrl('stage'), 'تم نسخ رابط شاشة الجمهور الصافي');
  });

  // ==================== مكتبة كل الأجندات وإنشاء أجندة جديدة ====================
  function createStarterAgendaObject(titleTxt, themeStyle) {
    const cleanTitle = (titleTxt || 'اجتماع جديد').trim();
    return {
      title: cleanTitle,
      deckTheme: normalizeDeckStyle(themeStyle),
      showAxesSlide: true,
      cover: {
        theme: 'auto',
        eyebrow: 'اجتماع عمل',
        title: cleanTitle,
        subtitle: 'وصف مختصر لهدف الاجتماع ومخرجاته المستهدفة.',
        footerRight: 'القسم الاستراتيجي',
        image: '',
        notes: ''
      },
      axesSlide: {
        theme: 'auto',
        eyebrow: 'خريطة اللقاء',
        title: 'محاور الاجتماع',
        subtitle: '',
        image: '',
        progressive: false,
        notes: ''
      },
      axes: [
        {
          id: uid('ax'),
          title: 'المحور الأول',
          subtitle: 'عنوان فرعي مختصر للمحور الأول',
          slides: [
            {
              id: uid('sl'),
              layout: 'columns',
              theme: 'auto',
              eyebrow: 'المحور الأول',
              title: 'عنوان الشريحة الأولى',
              subtitle: '',
              image: '',
              progressive: true,
              notes: '',
              items: [
                { id: uid('it'), tag: 'البند الأول', title: 'النقطة الأولى', text: 'تفاصيل مختصرة للجمهور.', image: '', notes: '' },
                { id: uid('it'), tag: 'البند الثاني', title: 'النقطة الثانية', text: 'تفاصيل مختصرة للجمهور.', image: '', notes: '' },
                { id: uid('it'), tag: 'البند الثالث', title: 'النقطة الثالثة', text: 'تفاصيل مختصرة للجمهور.', image: '', notes: '' }
              ]
            }
          ]
        }
      ]
    };
  }

  function formatRelativeTimeAr(isoStr) {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      return d.toLocaleDateString('ar-EG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  async function renderSavedDecksList() {
    const mount = document.getElementById('decks-list-mount');
    mount.innerHTML = `<div style="font-size:0.82rem;color:#7A7871;padding:8px 0;">جارٍ تحميل الأجندات المحفوظة...</div>`;
    const list = (window.studioDirectoryApi && window.studioDirectoryApi.listMeetings)
      ? await window.studioDirectoryApi.listMeetings()
      : [];

    if (!list.length) {
      mount.innerHTML = `<div style="font-size:0.82rem;color:#7A7871;padding:8px 0;">لا توجد أجندات محفوظة بعد.</div>`;
      return;
    }

    mount.innerHTML = list.map(function (row) {
      const isCur = row.deck_code === currentCode;
      const isVis = row.deck_theme === 'visual-studio' || row.deck_theme === 'editorial-studio' || row.deck_theme === 'editorial-dark';
      const styleLabel = isVis ? 'ثيم بصري بمساحات صور' : 'ثيم نصي صافي';
      return `
        <div class="deck-row-card ${isCur ? 'is-current' : ''}">
          <div class="deck-row-info">
            <div class="deck-row-title">
              <span>${esc(row.title || row.deck_code)}</span>
              ${isCur ? `<span class="deck-current-tag">مفتوحة الآن</span>` : ''}
            </div>
            <div class="deck-row-meta">
              الرمز: <strong>${esc(row.deck_code)}</strong> • ${styleLabel} • ${toAr(row.axes_count || 0)} محاور • ${esc(formatRelativeTimeAr(row.updated_at))}
            </div>
          </div>
          <div class="deck-row-actions">
            <button type="button" class="btn-add-mini" data-deck-open="${esc(row.deck_code)}">فتح وتعديل</button>
            <button type="button" class="icon-act-btn" data-deck-pres="${esc(row.deck_code)}">لوحة الملقي</button>
            <button type="button" class="icon-act-btn" data-deck-stage="${esc(row.deck_code)}">عرض الجمهور ↗</button>
            <button type="button" class="icon-act-btn danger" data-deck-del="${esc(row.deck_code)}" ${list.length <= 1 ? 'disabled' : ''}>حذف</button>
          </div>
        </div>
      `;
    }).join('');

    mount.querySelectorAll('[data-deck-open]').forEach(function (b) {
      b.addEventListener('click', function () {
        const c = b.getAttribute('data-deck-open');
        document.getElementById('decks-manager-modal').hidden = true;
        currentView = 'editor';
        connectToDeck(c);
      });
    });
    mount.querySelectorAll('[data-deck-pres]').forEach(function (b) {
      b.addEventListener('click', function () {
        const c = b.getAttribute('data-deck-pres');
        document.getElementById('decks-manager-modal').hidden = true;
        currentView = 'presenter';
        connectToDeck(c);
      });
    });
    mount.querySelectorAll('[data-deck-stage]').forEach(function (b) {
      b.addEventListener('click', function () {
        const c = b.getAttribute('data-deck-stage');
        const u = new URL(window.location.href);
        u.searchParams.set('view', 'stage');
        u.searchParams.set('deck', c);
        window.open(u.toString(), '_blank');
      });
    });
    mount.querySelectorAll('[data-deck-del]').forEach(function (b) {
      b.addEventListener('click', async function () {
        const c = b.getAttribute('data-deck-del');
        if (!window.confirm('هل تريد حذف الأجندة (' + c + ') نهائياً؟')) return;
        await window.studioDirectoryApi.deleteMeetingByCode(c);
        showToast('تم حذف الأجندة');
        await renderSavedDecksList();
        if (c === currentCode) {
          const rem = await window.studioDirectoryApi.listMeetings();
          if (rem.length > 0) connectToDeck(rem[0].deck_code);
        }
      });
    });
  }

  function openDecksModal(focusNewInput) {
    document.getElementById('decks-manager-modal').hidden = false;
    renderSavedDecksList();
    if (focusNewInput) {
      setTimeout(function () {
        document.getElementById('inp-new-deck-title').focus();
      }, 60);
    }
  }

  document.getElementById('btn-open-decks-modal').addEventListener('click', function () { openDecksModal(false); });
  document.getElementById('btn-open-new-deck').addEventListener('click', function () { openDecksModal(true); });
  document.getElementById('btn-close-decks-modal').addEventListener('click', function () {
    document.getElementById('decks-manager-modal').hidden = true;
  });
  document.getElementById('decks-modal-backdrop').addEventListener('click', function () {
    document.getElementById('decks-manager-modal').hidden = true;
  });
  document.getElementById('btn-refresh-decks-list').addEventListener('click', renderSavedDecksList);

  document.getElementById('btn-create-new-deck').addEventListener('click', async function () {
    const titleInp = document.getElementById('inp-new-deck-title');
    const codeInp = document.getElementById('inp-new-deck-code');
    const themeSel = document.getElementById('sel-new-deck-theme');

    const newTitle = titleInp.value.trim() || 'أجندة اجتماع جديدة';
    let newCode = codeInp.value.trim().replace(/\s+/g, '-');
    if (!newCode) {
      newCode = 'agenda-' + Math.floor(100 + Math.random() * 900);
    }

    const starter = createStarterAgendaObject(newTitle, themeSel.value);
    await window.studioDirectoryApi.saveMeetingByCode(newCode, starter);

    titleInp.value = '';
    codeInp.value = '';
    document.getElementById('decks-manager-modal').hidden = true;
    selectedNode = { kind: 'cover', axisIdx: 0, slideIdx: 0 };
    currentView = 'editor';
    await connectToDeck(newCode);
    showToast('تم إنشاء الأجندة الجديدة وفتحها للتعديل');
  });

  // ==================== نافذة اختيار ورفع الصور لمساحات البلاس هولدر ====================
  let activePickerSlotKey = 'main';

  function getActiveSlideTargetObj() {
    if (selectedNode.kind === 'cover') return deck.cover;
    if (selectedNode.kind === 'axesSlide') return (deck.axesSlide || (deck.axesSlide = {}));
    if (selectedNode.kind === 'axis') {
      const ax = deck.axes[selectedNode.axisIdx];
      return ax && ax.slides && ax.slides[0] ? ax.slides[0] : deck.cover;
    }
    const ax = deck.axes[selectedNode.axisIdx];
    return (ax && ax.slides && ax.slides[selectedNode.slideIdx]) ? ax.slides[selectedNode.slideIdx] : deck.cover;
  }

  function readSlotValueAndPos(slotKey) {
    const obj = getActiveSlideTargetObj();
    if (slotKey === 'secondary') {
      return { img: obj.imageSecondary || '', pos: 'center center' };
    }
    if (slotKey && slotKey.indexOf('item:') === 0) {
      const idx = Number(slotKey.split(':')[1]);
      if (selectedNode.kind === 'axesSlide' && deck.axes[idx]) {
        return { img: deck.axes[idx].image || '', pos: deck.axes[idx].imagePos || 'center center' };
      }
      if (obj.items && obj.items[idx]) {
        return { img: obj.items[idx].image || '', pos: obj.items[idx].imagePos || 'center center' };
      }
    }
    return { img: obj.image || '', pos: obj.imagePos || 'center center' };
  }

  function writeSlotValueAndPos(slotKey, newImgVal, newPosVal) {
    const obj = getActiveSlideTargetObj();
    if (slotKey === 'secondary') {
      obj.imageSecondary = newImgVal;
    } else if (slotKey && slotKey.indexOf('item:') === 0) {
      const idx = Number(slotKey.split(':')[1]);
      if (selectedNode.kind === 'axesSlide' && deck.axes[idx]) {
        deck.axes[idx].image = newImgVal;
        if (newPosVal) deck.axes[idx].imagePos = newPosVal;
      } else if (obj.items && obj.items[idx]) {
        obj.items[idx].image = newImgVal;
        if (newPosVal) obj.items[idx].imagePos = newPosVal;
      }
    } else {
      obj.image = newImgVal;
      if (newPosVal) obj.imagePos = newPosVal;
    }
    lastStageFlatIdx = -1;
    onDeckMutated(true);
  }

  function openImagePickerForSlot(slotKey) {
    activePickerSlotKey = slotKey || 'main';
    const cur = readSlotValueAndPos(activePickerSlotKey);
    const modal = document.getElementById('img-picker-modal');
    const grid = document.getElementById('img-picker-grid');
    const urlInp = document.getElementById('inp-custom-img-url');
    const focusSel = document.getElementById('sel-img-focus');

    focusSel.value = cur.pos || 'center center';
    urlInp.value = (cur.img && (cur.img.startsWith('http://') || cur.img.startsWith('https://'))) ? cur.img : '';

    const list = window.STUDIO_BRAND_ART || [];
    grid.innerHTML = list.map(function (art) {
      const isAct = (cur.img === art.id || cur.img === ('assets/brand/' + art.id));
      return `
        <button type="button" class="img-thumb-card ${isAct ? 'active' : ''}" data-pick-art="${esc(art.id)}">
          <img src="assets/brand/${esc(art.id)}" loading="lazy" alt="${esc(art.label)}" />
          <span class="img-thumb-lbl">${esc(art.label)}</span>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('[data-pick-art]').forEach(function (card) {
      card.addEventListener('click', function () {
        writeSlotValueAndPos(activePickerSlotKey, card.getAttribute('data-pick-art'), focusSel.value);
        modal.hidden = true;
      });
    });

    modal.hidden = false;
  }

  document.getElementById('btn-close-img-picker').addEventListener('click', function () {
    document.getElementById('img-picker-modal').hidden = true;
  });
  document.getElementById('img-picker-backdrop').addEventListener('click', function () {
    document.getElementById('img-picker-modal').hidden = true;
  });
  document.getElementById('btn-clear-img-slot').addEventListener('click', function () {
    writeSlotValueAndPos(activePickerSlotKey, '', 'center center');
    document.getElementById('img-picker-modal').hidden = true;
  });
  document.getElementById('btn-apply-img-url').addEventListener('click', function () {
    const v = document.getElementById('inp-custom-img-url').value.trim();
    if (v) {
      writeSlotValueAndPos(activePickerSlotKey, v, document.getElementById('sel-img-focus').value);
      document.getElementById('img-picker-modal').hidden = true;
    }
  });
  document.getElementById('sel-img-focus').addEventListener('change', function (e) {
    const cur = readSlotValueAndPos(activePickerSlotKey);
    if (cur.img) writeSlotValueAndPos(activePickerSlotKey, cur.img, e.target.value);
  });
  document.getElementById('inp-upload-img-file').addEventListener('change', function (ev) {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (loadEv) {
      const img = new Image();
      img.onload = function () {
        const maxW = 2200;
        const scale = img.width > maxW ? (maxW / img.width) : 1;
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const cvs = document.createElement('canvas');
        cvs.width = w;
        cvs.height = h;
        const ctx = cvs.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = cvs.toDataURL('image/jpeg', 0.93);
        writeSlotValueAndPos(activePickerSlotKey, dataUrl, document.getElementById('sel-img-focus').value);
        document.getElementById('img-picker-modal').hidden = true;
        ev.target.value = '';
      };
      img.src = loadEv.target.result;
    };
    reader.readAsDataURL(file);
  });

  globalThemeSelect.addEventListener('change', function (e) {
    deck.deckTheme = e.target.value;
    lastStageFlatIdx = -1;
    onDeckMutated(true);
    renderActiveViews(false);
  });

  deckMainTitleInput.addEventListener('input', function (e) {
    deck.title = e.target.value;
    onDeckMutated(false);
  });

  document.getElementById('btn-add-axis').addEventListener('click', function () {
    deck.axes = deck.axes || [];
    deck.axes.push({
      id: uid('ax'),
      title: 'محور جديد',
      subtitle: 'وصف مختصر للمحور',
      slides: [
        {
          id: uid('sl'),
          layout: 'rows',
          theme: 'auto',
          eyebrow: '',
          title: 'الشريحة الأولى في المحور',
          subtitle: '',
          progressive: true,
          notes: '',
          items: [{ id: uid('it'), tag: '', title: 'البند الأول', text: 'تفاصيل البند الأول.', notes: '' }]
        }
      ]
    });
    selectedNode = { kind: 'axis', axisIdx: deck.axes.length - 1, slideIdx: 0 };
    onDeckMutated(true);
  });

  document.getElementById('btn-start-presenting-now').addEventListener('click', function () {
    const flat = buildFlatSlides();
    const targetIdx = getFlatIndexForSelectedNode(flat);
    live.flatIndex = targetIdx;
    live.revealedCount = getInitialRevealedForSlide(flat[targetIdx]);
    switchView('presenter');
    if (cloud) cloud.pushLiveState(live.flatIndex, live.revealedCount);
  });

  document.getElementById('btn-back-to-edit').addEventListener('click', function () {
    const flat = buildFlatSlides();
    const cur = flat[live.flatIndex];
    if (cur) {
      if (cur.kind === 'cover') selectedNode = { kind: 'cover', axisIdx: 0, slideIdx: 0 };
      else if (cur.kind === 'axesSlide') selectedNode = { kind: 'axesSlide', axisIdx: 0, slideIdx: 0 };
      else selectedNode = { kind: 'slide', axisIdx: cur.axisIdx, slideIdx: cur.slideIdx };
    }
    switchView('editor');
  });

  document.getElementById('btn-p-next').addEventListener('click', advanceForward);
  document.getElementById('btn-p-prev').addEventListener('click', stepBackward);
  document.getElementById('stage-tap-next').addEventListener('click', advanceForward);
  document.getElementById('stage-tap-prev').addEventListener('click', stepBackward);
  document.getElementById('btn-stage-next-vis').addEventListener('click', function (ev) { ev.stopPropagation(); advanceForward(); });
  document.getElementById('btn-stage-prev-vis').addEventListener('click', function (ev) { ev.stopPropagation(); stepBackward(); });
  document.getElementById('btn-stage-presenter').addEventListener('click', function (ev) { ev.stopPropagation(); switchView('presenter'); });

  document.getElementById('public-stage-frame').addEventListener('click', function () {
    const tools = document.querySelector('.stage-floating-tools');
    if (tools) tools.classList.toggle('show-briefly');
  });

  document.getElementById('btn-p-open-drawer').addEventListener('click', function () {
    document.getElementById('mobile-slides-drawer').hidden = false;
  });
  document.getElementById('btn-close-mobile-drawer').addEventListener('click', function () {
    document.getElementById('mobile-slides-drawer').hidden = true;
  });
  document.getElementById('mobile-drawer-backdrop').addEventListener('click', function () {
    document.getElementById('mobile-slides-drawer').hidden = true;
  });

  document.getElementById('btn-notes-inc').addEventListener('click', function () {
    notesRem = Math.min(1.65, notesRem + 0.1);
    document.documentElement.style.setProperty('--notes-font', notesRem.toFixed(2) + 'rem');
  });
  document.getElementById('btn-notes-dec').addEventListener('click', function () {
    notesRem = Math.max(0.88, notesRem - 0.1);
    document.documentElement.style.setProperty('--notes-font', notesRem.toFixed(2) + 'rem');
  });

  document.getElementById('btn-stage-fs').addEventListener('click', function () {
    if (!document.fullscreenElement && stageView.requestFullscreen) {
      stageView.requestFullscreen().catch(function () {});
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(function () {});
    }
  });

  document.getElementById('btn-stage-exit').addEventListener('click', function () {
    switchView('editor');
  });

  window.addEventListener('keydown', function (ev) {
    if (currentView === 'editor') return;
    if (ev.key === 'ArrowLeft' || ev.key === 'PageDown' || ev.key === ' ') {
      ev.preventDefault();
      advanceForward();
    } else if (ev.key === 'ArrowRight' || ev.key === 'PageUp') {
      ev.preventDefault();
      stepBackward();
    }
  });

  if (window.initStudioMeetingRecorder) {
    recorder = window.initStudioMeetingRecorder({
      getCloud: function () { return cloud; },
      getDeckMeta: function () { return { code: currentCode, title: deck.title || currentCode }; },
      getCurrentSlideContext: function () {
        const flat = buildFlatSlides();
        clampLiveState(flat);
        const cur = flat[live.flatIndex] || { title: '', sectionLabel: '', items: [] };
        let activeItemTitle = '';
        if (cur.progressive && live.revealedCount > 0 && cur.items && cur.items[live.revealedCount - 1]) {
          activeItemTitle = cur.items[live.revealedCount - 1].title || '';
        }
        return {
          flatIndex: live.flatIndex,
          revealedCount: live.revealedCount,
          slideTitle: cur.title || '',
          sectionLabel: cur.sectionLabel || '',
          activeItemTitle: activeItemTitle
        };
      },
      ensurePresenterView: function () {
        if (currentView !== 'presenter') switchView('presenter');
      },
      showToast: showToast,
      copyText: copyLink
    });
  }

  connectToDeck(currentCode);
})();
