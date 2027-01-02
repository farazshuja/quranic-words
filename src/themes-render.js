const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export function renderThemesListHtml(surahs) {
  return `
      <div class="themes-header" dir="rtl">
        <div>
          <h1>موضوعاتی قرآن</h1>
          <p class="muted">سورتوں کا منظم و مربوط موضوعاتی خاکہ</p>
        </div>
      </div>
      <div class="themes-grid" dir="rtl">
        ${surahs.map(s => {
          const name = `سورۃ ${s.ur}`;
          const type = s.typeUr;
          const verses = `${s.v} آیات`;
          const badge = s.ready
            ? `<span class="themes-badge ready">مکمل</span>`
            : `<span class="themes-badge">جلد</span>`;
          return `<a href="themes/${s.n}" class="themes-surah-card${s.ready ? ' is-ready' : ''}" data-surah="${s.n}">
            <span class="themes-surah-num">${s.n}</span>
            <span class="themes-surah-info">
              <strong class="themes-surah-name">${esc(name)}</strong>
              <span class="themes-surah-meta">${esc(type)} • ${esc(verses)}</span>
            </span>
            ${badge}
          </a>`;
        }).join('')}
      </div>`;
}

export function renderThemePlaceholderHtml(meta) {
  const backBtn = `<button type="button" id="themes-back" class="button secondary">← فہرست</button>`;
  const title = `سورۃ ${meta.ur}`;
  const info = `سورت #${meta.n} • ${meta.typeUr} • ${meta.v} آیات`;
  const msg = 'اس سورت کا موضوعاتی خاکہ جلد شامل کیا جائے گا۔';
  return `
      <div class="themes-header" dir="rtl">
        <h2>${esc(title)}</h2>
        ${backBtn}
      </div>
      <div class="themes-placeholder" dir="rtl">
        <p class="muted">${esc(info)}</p>
        <p>${esc(msg)}</p>
      </div>`;
}

const THEME_CATEGORIES = [
  { label: 'ہدایت', key: 'guidance' },
  { label: 'عقیدہ', key: 'belief' },
  { label: 'احکام', key: 'law' },
  { label: 'قصص', key: 'story' },
  { label: 'تاریخ', key: 'history' },
  { label: 'آخرت', key: 'hereafter' },
  { label: 'اخلاقیات', key: 'ethics' },
];
const CATEGORY_KEY_BY_LABEL = Object.fromEntries(THEME_CATEGORIES.map(c => [c.label, c.key]));

export function renderThemeSurahHtml(surahNum, data, {selectedId = null} = {}) {
  const backBtn = `<button type="button" id="themes-back" class="button secondary">← فہرست</button>`;
  const t = data.ui?.ur || {};
  const linkLabel = t.linkLabel || 'ربطِ مضمون:';
  const presentKeys = new Set(data.sections.map(sec => CATEGORY_KEY_BY_LABEL[sec.category] || sec.category || 'guidance'));
  const legendCategories = THEME_CATEGORIES.filter(c => presentKeys.has(c.key));
  return `
    <div class="themes-overview" dir="rtl" lang="ur">
      <div class="themes-header">
        <h1 class="themes-page-title">${esc(t.pageTitle)}${t.metaLine ? ` <span class="themes-meta-inline muted">${esc(t.metaLine)}</span>` : ''}</h1>
        ${backBtn}
      </div>
      ${legendCategories.length ? `<div class="themes-legend" aria-label="زمرے">
        ${legendCategories.map(c => `<span class="themes-legend-item cat-${c.key}"><span class="themes-legend-dot" aria-hidden="true"></span>${esc(c.label)}</span>`).join('')}
      </div>` : ''}
      <div id="themes-sections" class="themes-sections">
        ${data.sections.map((sec, idx) => {
          const secData = sec.ur;
          const isSelected = sec.id === selectedId;
          const cat = esc(CATEGORY_KEY_BY_LABEL[sec.category] || sec.category || 'guidance');
          const range = sec.rangeUr;
          const nums = (sec.rangeEn || '').match(/\d+/g) || [];
          const quranRange = nums.length >= 2 ? `${nums[0]}-${nums[1]}` : (nums[0] || '');
          const quranUrl = quranRange ? `https://quran.com/${surahNum}/${quranRange}` : `https://quran.com/${surahNum}`;
          return `<article id="themes-card-${sec.id}" class="themes-sec-card cat-${cat}${isSelected ? ' is-selected' : ''}">
            <div class="themes-sec-header">
              <div>
                <a class="themes-sec-range" href="${quranUrl}" target="_blank" rel="noopener">${esc(range)} • ${sec.count} آیات ↗</a>
                <h2>${esc(secData.heading)}</h2>
              </div>
            </div>
            <div class="themes-sec-body">
              <p>${esc(secData.topics)}</p>
              ${secData.linkToNext ? `<div class="themes-sec-link"><strong>${esc(linkLabel)}</strong> <span>${esc(secData.linkToNext)}</span></div>` : ''}
            </div>
          </article>${idx < data.sections.length - 1 ? '<div class="themes-connector" aria-hidden="true">↓</div>' : ''}`;
        }).join('')}
      </div>
    </div>`;
}
