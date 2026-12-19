#!/usr/bin/env node
/*
 * generate-chapters.js — 由題庫歸納的章節重點頁生成器（可重跑）
 *
 * 用途：題庫（js/questions.js）更新後重跑本腳本，即可重新產出所有章節重點頁、
 * 更新 sitemap.xml，並在首頁與既有指南頁加入互連。
 *
 * 鐵律：
 *   - 內容定義集中於 scripts/chapter-content.js，所有事實歸納自真實題庫與法規。
 *   - 每頁 examples 引用的題目 ID 在建置時會比對 questions.js，若不存在則中止，
 *     確保引用的是真實題目而非編造。
 *
 * 用法：node scripts/generate-chapters.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { PAGES } = require('./chapter-content');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://iaqexam.org';
const TODAY = new Date().toISOString().slice(0, 10);
const OG_IMAGE = `${SITE}/img/og-cover.png`;

// 重跑時沿用既有頁面上的 dateModified，避免內容沒變卻把 dateModified／sitemap lastmod 改成今天
function existingDateModified(slug) {
  const file = path.join(ROOT, `${slug}.html`);
  if (!fs.existsSync(file)) return undefined;
  const html = fs.readFileSync(file, 'utf8');
  return (html.match(/"dateModified":\s*"(\d{4}-\d{2}-\d{2})"/) || [])[1];
}

// 章節模板或內容整批修訂時更新此日期（2026-12-12：例題改為附題目與答案、罰則對照條文重寫）
const CONTENT_REVISION = '2026-12-12';

function resolveDateModified(page) {
  if (page.dateModified) return page.dateModified;
  const existing = existingDateModified(page.slug);
  if (!existing) return TODAY;
  return existing > CONTENT_REVISION ? existing : CONTENT_REVISION;
}
// 16 個章節頁首次上線日（94580ec）；重新產生時不得改寫首次發布日期
const FIRST_PUBLISHED = '2026-06-23';

// ---- 載入並驗證題庫 ----
function loadQuestionsById() {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'questions.js'), 'utf8');
  const obj = src.slice(src.indexOf('{'));
  // eslint-disable-next-line no-new-func
  const QUESTIONS = new Function('return ' + obj)();
  const byId = {};
  for (const cat of Object.keys(QUESTIONS)) {
    for (const q of QUESTIONS[cat]) byId[q.id] = q;
  }
  return byId;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 例題呈現：題目、選項、答案、解析
function formatAnswerText(answer) {
  const text = String(answer || '').replace(/^\s*1\.\s*/, '').trim();
  const parts = text.split(/。\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) {
    return `<ul>${parts.map((p) => `<li>${escapeHtml(p.replace(/。$/, ''))}</li>`).join('')}</ul>`;
  }
  return escapeHtml(text);
}

function renderExample(id, q) {
  if (!q) return `          <li>${escapeHtml(id)}</li>`;
  let body = `<p class="example-q">${escapeHtml(q.question)}</p>`;
  if (q.type === 'choice' && q.options) {
    body += `<ul class="example-options">${Object.entries(q.options).map(([k, v]) => `<li>${escapeHtml(k)}. ${escapeHtml(v)}</li>`).join('')}</ul>`;
    const ans = q.options[q.answer] ? `${q.answer}. ${q.options[q.answer]}` : q.answer;
    body += `<p><strong>答案：</strong>${escapeHtml(ans)}</p>`;
  } else {
    body += `<div><strong>答案：</strong>${formatAnswerText(q.answer)}</div>`;
  }
  if (q.explanation) body += `<p><strong>解析：</strong>${escapeHtml(q.explanation)}</p>`;
  return `          <li>${body}<p class="example-id">題號 ${escapeHtml(id)}</p></li>`;
}

// 互連分組標籤
const NAV_LABEL = {
  pollutant: '污染物分項',
  core: '標準與分類',
  practice: '檢測與改善',
  law: '法規與管理'
};

// 站內既有指南頁（雙向互連目標）
const EXISTING_GUIDES = [
  { href: '/exam-guide', label: '備考指南' },
  { href: '/pollutants-guide', label: '污染物重點' },
  { href: '/regulations-guide', label: '法規查核' },
  { href: '/study-plan', label: '讀書計畫' }
];

function buildJsonLd(page) {
  const url = `${SITE}/${page.slug}`;
  const graph = [
    {
      '@type': 'Article',
      '@id': `${url}#article`,
      headline: page.h1,
      description: page.description,
      inLanguage: 'zh-TW',
      datePublished: page.datePublished || FIRST_PUBLISHED,
      dateModified: resolveDateModified(page),
      mainEntityOfPage: { '@type': 'WebPage', '@id': url },
      isPartOf: { '@id': `${SITE}/#website` },
      publisher: { '@id': `${SITE}/#organization` }
    },
    {
      '@type': 'BreadcrumbList',
      '@id': `${url}#breadcrumb`,
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首頁', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: page.h1, item: url }
      ]
    }
  ];
  if (page.faq && page.faq.length) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${url}#faq`,
      mainEntity: page.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a }
      }))
    });
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 4);
}

// 互連區塊：連到同類其他章節頁 + 既有指南頁（雙向）
function buildRelatedLinks(page, allPages) {
  const sameNav = allPages.filter((p) => p.nav === page.nav && p.slug !== page.slug);
  const otherNav = allPages.filter((p) => p.nav !== page.nav).slice(0, 4);
  const related = [...sameNav, ...otherNav].slice(0, 6);
  const chapterLinks = related
    .map((p) => `<a href="/${p.slug}">${escapeHtml(stripTitle(p.h1))}</a>`)
    .join('');
  const guideLinks = EXISTING_GUIDES.map(
    (g) => `<a href="${g.href}">${g.label}</a>`
  ).join('');
  return { chapterLinks, guideLinks };
}

function stripTitle(h1) {
  return h1.replace(/重點整理|重點$/g, '重點').replace(/（[^）]*）/g, (m) => m);
}

const CALC_OPTIONS = [
  { key: 'co2', label: '二氧化碳 CO2（標準 1,000 ppm）' },
  { key: 'co', label: '一氧化碳 CO（標準 9 ppm）' },
  { key: 'o3', label: '臭氧 O3（標準 0.06 ppm）' }
];

function renderCalculator(defaultKey) {
  const options = CALC_OPTIONS.map(
    (o) => `<option value="${o.key}"${o.key === defaultKey ? ' selected' : ''}>${escapeHtml(o.label)}</option>`
  ).join('');
  return `        <div class="avg-calc" data-avg-calc>
            <h3>8 小時平均判定計算器</h3>
            <p><label>污染物 <select data-avg-pollutant>${options}</select></label></p>
            <p><label>輸入每小時測值（以空白、逗號或換行分隔，單位 ppm）<br><textarea data-avg-values rows="3" style="width:100%;max-width:36rem;font:inherit;" placeholder="例：850 1000 1200 800 1150 900 950 800"></textarea></label></p>
            <p data-avg-result aria-live="polite">輸入測值後會即時算出平均並判定。</p>
            <p style="font-size:.9em;">依室內空氣品質標準第 3、4 條：8 小時值是連續八小時各測值的算術平均；平均未超過標準值才符合，且場所公告的各項目都要分別未超標。本工具只供練習，不是正式檢測報告。</p>
        </div>`;
}

function renderAnswer(answer) {
  const parts = [`        <p>${answer.lead.trim()}</p>`];
  if (answer.formula) parts.push(`        <p><strong>公式：</strong>${escapeHtml(answer.formula)}</p>`);
  if (answer.table) {
    const t = answer.table;
    const head = t.head.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
    const rows = t.rows
      .map((r) => `            <tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
      .join('\n');
    parts.push(
      `        <table class="std-table">${t.caption ? `\n            <caption>${escapeHtml(t.caption)}</caption>` : ''}\n            <thead><tr>${head}</tr></thead>\n            <tbody>\n${rows}\n            </tbody>\n        </table>`
    );
  }
  if (answer.calculator) parts.push(renderCalculator(answer.calculator));
  if (answer.next?.length) {
    const links = answer.next.map((l) => `<a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a>`).join('｜');
    parts.push(`        <p><strong>下一步：</strong>${links}</p>`);
  }
  return `    <section class="info-card" id="answer">\n        <h2>${escapeHtml(answer.h2)}</h2>\n${parts.join('\n')}\n    </section>`;
}

function renderPage(page, allPages, questions) {
  const url = `${SITE}/${page.slug}`;
  const jsonLd = buildJsonLd(page);
  const sectionsHtml = page.sections
    .map(
      (s) =>
        `    <section class="info-card">\n        <h2>${escapeHtml(s.h2)}</h2>\n        ${s.html.trim()}\n    </section>`
    )
    .join('\n');

  // 2026-12-14：重點答案區塊（只有設定 page.answer 的頁面才會輸出，其他章節頁輸出不變）
  const answerHtml = page.answer ? renderAnswer(page.answer) : '';

  // FAQ 區塊（呈現於頁面，與 JSON-LD 對應）
  let faqHtml = '';
  if (page.faq && page.faq.length) {
    const items = page.faq
      .map((f) => `        <li><strong>Q：${escapeHtml(f.q)}</strong><br>A：${escapeHtml(f.a)}</li>`)
      .join('\n');
    faqHtml = `    <section class="info-card">\n        <h2>常見問題</h2>\n        <ul>\n${items}\n        </ul>\n    </section>`;
  }

  const examplesHtml = page.examples?.length
    ? `    <section class="info-card">\n        <h2>題庫例題與解答</h2>\n        <p>以下例題取自站內題庫，附上題目、答案與解析，方便讀完本章立刻自我檢查。正式法規與標準仍以主管機關公告為準。</p>\n        <ol class="example-list">\n${page.examples.map((id) => renderExample(id, questions[id])).join('\n')}\n        </ol>\n    </section>`
    : '';

  const sourcesHtml = page.sources?.length
    ? `    <section class="info-card">\n        <h2>法規依據</h2>\n        <ul>\n${page.sources.map((src) => `          <li><a href="${escapeHtml(src.url)}" rel="noopener" target="_blank">${escapeHtml(src.label)}</a></li>`).join('\n')}\n        </ul>\n        <p>條文與金額於 ${escapeHtml(page.checked || resolveDateModified(page))} 對照全國法規資料庫查核。</p>\n    </section>`
    : '';

  const { chapterLinks, guideLinks } = buildRelatedLinks(page, allPages);
  const navLabel = NAV_LABEL[page.nav] || '相關章節';
  const relatedHtml = `    <section class="info-card">\n        <h2>延伸閱讀</h2>\n        <p>${navLabel}與其他章節重點：</p>\n        <p class="trust-links">${chapterLinks}</p>\n        <p>站內指南：</p>\n        <p class="trust-links">${guideLinks}</p>\n    </section>`;

  return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="${escapeHtml(page.description)}">
    <meta name="robots" content="index, follow">
    <meta name="theme-color" content="#0071e3">
    <meta name="google-adsense-account" content="ca-pub-2306490072598524">
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-KX606NGNKW"></script>
    <script>
        window.dataLayer = window.dataLayer || [];
        function gtag(){dataLayer.push(arguments);}
        gtag('js', new Date());
        gtag('config', 'G-KX606NGNKW');
    </script>
    <link rel="canonical" href="${url}">
    <meta property="og:title" content="${escapeHtml(page.title)}｜室內空品題庫備考系統">
    <meta property="og:description" content="${escapeHtml(page.description)}">
    <meta property="og:type" content="article">
    <meta property="og:url" content="${url}">
    <meta property="og:site_name" content="室內空品題庫備考系統">
    <meta property="og:image" content="${OG_IMAGE}">
    <meta property="og:locale" content="zh_TW">
    <meta name="twitter:card" content="summary_large_image">
    <meta name="twitter:title" content="${escapeHtml(page.title)}｜室內空品題庫備考系統">
    <meta name="twitter:description" content="${escapeHtml(page.description)}">
    <meta name="twitter:image" content="${OG_IMAGE}">
    <link rel="stylesheet" href="/css/style.css">
    <title>${escapeHtml(page.title)}｜室內空品題庫備考系統</title>
    <script type="application/ld+json">
${jsonLd}
    </script>
    <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2306490072598524" crossorigin="anonymous"></script>
    <script>(adsbygoogle=window.adsbygoogle||[]).push({google_ad_client:"ca-pub-2306490072598524",enable_page_level_ads:true});</script>
  <script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};</script>
  <script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<header class="header">
    <h1>${escapeHtml(page.h1)}</h1>
    <p><a href="/" style="color:rgba(255,255,255,.72);text-decoration:none;">返回首頁</a></p>
</header>
<main class="container info-page">
${answerHtml ? answerHtml + '\n' : ''}${sectionsHtml}
${faqHtml ? faqHtml + '\n' : ''}${examplesHtml ? examplesHtml + '\n' : ''}${sourcesHtml ? sourcesHtml + '\n' : ''}${relatedHtml}
<footer class="footer"><p>內容維護：SterioCheng。最後更新：${escapeHtml(resolveDateModified(page))}。本站為民間備考整理，非主管機關或專業意見；發現題目、來源或法規疑義可由<a href="/contact">聯絡回報</a>提出。</p></footer>
</main>
${page.answer?.calculator ? '<script src="/js/avg-calc.js" defer></script>\n' : ''}</body>
</html>
`;
}

// ---- sitemap 更新：保留非章節 URL，重寫章節 URL ----
function updateSitemap(pages) {
  const sitemapPath = path.join(ROOT, 'sitemap.xml');
  const xml = fs.readFileSync(sitemapPath, 'utf8');
  const slugs = new Set(pages.map((p) => p.slug));

  // 解析既有 <url> 區塊
  const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
  const kept = blocks.filter((b) => {
    const loc = (b.match(/<loc>(.*?)<\/loc>/) || [])[1] || '';
    const slug = loc.replace(`${SITE}/`, '').replace(/\/$/, '');
    return !slugs.has(slug); // 移除既有章節頁區塊，稍後以最新 lastmod 重寫
  });

  const chapterBlocks = pages.map(
    (p) =>
      `  <url>\n    <loc>${SITE}/${p.slug}</loc>\n    <lastmod>${resolveDateModified(p)}</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>`
  );

  const all = [...kept.map((b) => '  ' + b.trim()), ...chapterBlocks].join('\n');
  const out = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all}\n</urlset>\n`;
  fs.writeFileSync(sitemapPath, out);
  return kept.length + chapterBlocks.length;
}

// ---- 在指定 HTML 檔內注入/更新章節重點導覽區塊 ----
const NAV_START = '<!-- chapter-nav:start -->';
const NAV_END = '<!-- chapter-nav:end -->';

function buildChapterNavBlock(pages) {
  const groups = {};
  for (const p of pages) {
    (groups[p.nav] = groups[p.nav] || []).push(p);
  }
  const order = ['core', 'pollutant', 'practice', 'law'];
  let inner = '';
  for (const nav of order) {
    if (!groups[nav]) continue;
    const links = groups[nav]
      .map((p) => `<a href="/${p.slug}">${escapeHtml(stripTitle(p.h1))}</a>`)
      .join('');
    inner += `\n            <p class="trust-links">${links}</p>`;
  }
  return `${NAV_START}\n        <section class="info-card" aria-label="章節重點整理">\n            <h2>章節重點整理</h2>\n            <p>依主題歸納自題庫的重點頁，適合考前快速複習：</p>${inner}\n        </section>\n        ${NAV_END}`;
}

function injectIntoIndex(pages) {
  const indexPath = path.join(ROOT, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const block = buildChapterNavBlock(pages);

  if (html.includes(NAV_START)) {
    html = html.replace(new RegExp(`${NAV_START}[\\s\\S]*?${NAV_END}`), block);
  } else {
    // 插入於 footer 之前
    const anchor = '        <footer class="footer">';
    html = html.replace(anchor, `        ${block}\n\n${anchor}`);
  }
  fs.writeFileSync(indexPath, html);
}

// 在既有指南頁的 trust-links 末端補上「章節重點」總覽連結（雙向互連）
function injectIntoGuides(pages) {
  const hubLink = '<a href="/standards-table-guide">標準值速查</a>';
  const guideFiles = ['exam-guide.html', 'pollutants-guide.html', 'regulations-guide.html', 'study-plan.html'];
  for (const f of guideFiles) {
    const fp = path.join(ROOT, f);
    if (!fs.existsSync(fp)) continue;
    let html = fs.readFileSync(fp, 'utf8');
    if (html.includes('/standards-table-guide')) continue; // 已注入
    // 在第一個 trust-links 的結尾 </p> 前插入連結
    html = html.replace(
      /(<p class="trust-links">[\s\S]*?)(<\/p>)/,
      (m, a, b) => `${a}${hubLink}${b}`
    );
    fs.writeFileSync(fp, html);
  }
}

// ---- 主流程 ----
function main() {
  const byId = loadQuestionsById();

  // 驗證 examples 題目 ID 真實存在
  const missing = [];
  for (const page of PAGES) {
    for (const id of page.examples || []) {
      if (!byId[id]) missing.push(`${page.slug}: ${id}`);
    }
  }
  if (missing.length) {
    console.error('ERROR: 以下引用題目 ID 不存在於題庫，已中止生成：');
    console.error(missing.join('\n'));
    process.exit(1);
  }

  // 產生頁面
  for (const page of PAGES) {
    const html = renderPage(page, PAGES, byId);
    fs.writeFileSync(path.join(ROOT, `${page.slug}.html`), html);
  }
  console.log(`已產生 ${PAGES.length} 個章節重點頁`);

  // sitemap
  const total = updateSitemap(PAGES);
  console.log(`已更新 sitemap.xml，共 ${total} 筆 URL`);

  // 互連
  injectIntoIndex(PAGES);
  injectIntoGuides(PAGES);
  console.log('已更新首頁與既有指南頁互連');
}

main();
