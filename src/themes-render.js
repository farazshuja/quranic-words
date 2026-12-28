const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export function renderThemesListHtml(surahs, lang = 'ur') {
  const isUr = lang === 'ur';
  const dir = isUr ? 'rtl' : 'ltr';
  const langToggleBtn = `<button type="button" id="themes-lang-toggle" class="button secondary themes-lang-btn">${isUr ? 'English' : 'اردو'}</button>`;
  return `
      <div class="themes-header" dir="${dir}">
        <div>
          <h1>${isUr ? 'موضوعاتی قرآن' : 'Thematic Quran'}</h1>
          <p class="muted">${isUr ? 'سورتوں کا منظم و مربوط موضوعاتی خاکہ' : 'Interactive thematic overview of the Surahs'}</p>
        </div>
        ${langToggleBtn}
      </div>
      <div class="themes-grid" dir="${dir}">
        ${surahs.map(s => {
          const name = isUr ? `سورۃ ${s.ur}` : s.en;
          const type = isUr ? s.typeUr : s.typeEn;
          const verses = isUr ? `${s.v} آیات` : `${s.v} verses`;
          const badge = s.ready
            ? `<span class="themes-badge ready">${isUr ? 'مکمل' : 'Available'}</span>`
            : `<span class="themes-badge">${isUr ? 'جلد' : 'Soon'}</span>`;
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

export function renderThemePlaceholderHtml(meta, lang = 'ur') {
  const isUr = lang === 'ur';
  const dir = isUr ? 'rtl' : 'ltr';
  const langToggleBtn = `<button type="button" id="themes-lang-toggle" class="button secondary themes-lang-btn">${isUr ? 'English' : 'اردو'}</button>`;
  const backBtn = `<button type="button" id="themes-back" class="button secondary">${isUr ? '← فہرست' : '← All Surahs'}</button>`;
  const title = isUr ? `سورۃ ${meta.ur}` : `Surah ${meta.en}`;
  const info = isUr ? `سورت #${meta.n} • ${meta.typeUr} • ${meta.v} آیات` : `Surah #${meta.n} • ${meta.typeEn} • ${meta.v} verses`;
  const msg = isUr ? 'اس سورت کا موضوعاتی خاکہ جلد شامل کیا جائے گا۔' : 'The interactive thematic overview for this Surah will be added soon.';
  return `
      <div class="themes-header" dir="${dir}">
        <div class="themes-actions">${backBtn}${langToggleBtn}</div>
      </div>
      <div class="themes-placeholder" dir="${dir}">
        <h2>${esc(title)}</h2>
        <p class="muted">${esc(info)}</p>
        <p>${esc(msg)}</p>
      </div>`;
}

export function renderThemeSurahHtml(surahNum, data, {lang = 'ur', expandedId = 1, expandAll = false} = {}) {
  const isUr = lang === 'ur';
  const dir = isUr ? 'rtl' : 'ltr';
  const langToggleBtn = `<button type="button" id="themes-lang-toggle" class="button secondary themes-lang-btn">${isUr ? 'English' : 'اردو'}</button>`;
  const backBtn = `<button type="button" id="themes-back" class="button secondary">${isUr ? '← فہرست' : '← All Surahs'}</button>`;
  const t = data.ui[lang];
  const linkLabel = t.linkLabel || (isUr ? 'ربطِ مضمون:' : 'Connection:');
  return `
    <div class="themes-overview" dir="${dir}" lang="${lang}">
      <div class="themes-header">
        <div class="themes-actions">${backBtn}${langToggleBtn}</div>
      </div>
      <div class="themes-title-block">
        <h1>${esc(t.pageTitle)}</h1>
        <div class="themes-legend">
          <span class="muted">${esc(t.metaLine)}</span>
          <span class="themes-legend-item"><i class="themes-dot law"></i>${esc(t.legendLaw)}</span>
          <span class="themes-legend-item"><i class="themes-dot belief"></i>${esc(t.legendBelief)}</span>
        </div>
      </div>
      <div id="themes-sections" class="themes-sections">
        ${data.sections.map((sec, idx) => {
          const isOpen = expandAll || expandedId === sec.id;
          const secData = sec[lang];
          const range = isUr ? sec.rangeUr : sec.rangeEn;
          const versesLabel = isUr ? 'آیات' : 'verses';
          const nums = (sec.rangeEn || '').match(/\d+/g) || [];
          const quranRange = nums.length >= 2 ? `${nums[0]}-${nums[1]}` : (nums[0] || '');
          const quranUrl = quranRange ? `https://quran.com/${surahNum}/${quranRange}` : `https://quran.com/${surahNum}`;
          return `<article id="themes-card-${sec.id}" class="themes-sec-card ${sec.category === 'law' ? 'law' : 'belief'}${isOpen ? ' open' : ''}">
            <div class="themes-sec-header">
              <div>
                <a class="themes-sec-range" href="${quranUrl}" target="_blank" rel="noopener">${esc(range)} • ${sec.count} ${versesLabel} ↗</a>
                <h2>${esc(secData.heading)}</h2>
              </div>
              <button type="button" class="themes-sec-toggle themes-chevron" data-sec="${sec.id}" aria-expanded="${isOpen ? 'true' : 'false'}" aria-label="${isUr ? 'تفصیل دیکھیں یا چھپائیں' : 'Toggle section'}">▾</button>
            </div>
            <div class="themes-sec-body"${isOpen ? '' : ' hidden'}>
              <p>${esc(secData.topics)}</p>
              ${secData.linkToNext ? `<div class="themes-sec-link"><strong>${esc(linkLabel)}</strong> <span>${esc(secData.linkToNext)}</span></div>` : ''}
            </div>
          </article>${idx < data.sections.length - 1 ? '<div class="themes-connector" aria-hidden="true">↓</div>' : ''}`;
        }).join('')}
      </div>
      <div class="themes-closing">
        <div class="themes-closing-card">
          <h3>${esc(t.closingThemeTitle)}</h3>
          <p class="muted">${esc(t.closingThemeText)}</p>
          <hr>
          <h4>${esc(t.closingConnTitle)}</h4>
          <p class="muted">${esc(t.closingConnText)}</p>
        </div>
        <div class="themes-closing-card">
          <h4>${esc(t.closingNoteTitle)}</h4>
          <p class="muted">${esc(t.closingNoteText)}</p>
        </div>
      </div>
    </div>`;
}
