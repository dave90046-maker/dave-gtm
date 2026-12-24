const MAX_PAGES = 5;
const PAGE_TIMEOUT_MS = 5000;
const BRAVE_TIMEOUT_MS = 6000;
const FIRST_PARTY_PHASE_TIMEOUT_MS = 12000;
const ANTHROPIC_TIMEOUT_MS = 90000;
const MAX_CHARS_HOMEPAGE = 2000;
const MAX_CHARS_TEAM_ABOUT = 5000;
const MAX_CHARS_NEWS = 2000;
const MAX_HTML_LENGTH = 600000;
const SOFT_DUPLICATE_THRESHOLD = 0.85;
const NEWS_FRESHNESS = 'py'; // Brave freshness filter: past year
const RECENT_ACTIVITY_MONTHS = 12;
const ANTHROPIC_MODEL = 'claude-sonnet-4-6';
const ANTHROPIC_IDENTIFY_TIMEOUT_MS = 15000;
const ANTHROPIC_IDENTIFY_MAX_TOKENS = 200;

const AGGREGATOR_BLOCKLIST = [
  'linkedin.com', 'facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'youtube.com',
  'wikipedia.org', 'crunchbase.com', 'bloomberg.com', 'zoominfo.com', 'glassdoor.com',
  'indeed.com', 'pitchbook.com', 'owler.com', 'yelp.com', 'bbb.org', 'sec.gov',
  'reuters.com', 'forbes.com', 'techcrunch.com', 'businesswire.com', 'prnewswire.com',
  'manta.com', 'dnb.com', 'rocketreach.co', 'apollo.io', 'g2.com', 'capterra.com',
  'trustpilot.com', 'medium.com', 'github.com', 'google.com', 'maps.google.com'
];

const SECONDARY_SOURCE_LABELS = {
  'linkedin.com': 'LinkedIn',
  'zoominfo.com': 'ZoomInfo',
  'crunchbase.com': 'Crunchbase',
  'bloomberg.com': 'Bloomberg',
  'forbes.com': 'Forbes',
  'techcrunch.com': 'TechCrunch',
  'businesswire.com': 'Business Wire',
  'prnewswire.com': 'PR Newswire',
  'glassdoor.com': 'Glassdoor',
  'pitchbook.com': 'PitchBook',
  'owler.com': 'Owler',
  'wikipedia.org': 'Wikipedia',
  'reuters.com': 'Reuters',
  'manta.com': 'Manta',
  'dnb.com': 'Dun & Bradstreet'
};

const ABOUT_KEYWORDS = /about|company|who-we-are/i;
const TEAM_KEYWORDS = /team|leadership|people|our-team/i;
const NEWS_KEYWORDS = /news|insights|press|blog/i;

const ABOUT_PATH_FALLBACKS = ['/about', '/about-us', '/our-story'];
const TEAM_PATH_FALLBACKS = ['/team', '/our-team', '/leadership', '/people'];
const NEWS_PATH_FALLBACKS = ['/news', '/insights', '/blog', '/press'];

async function braveSearch(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRAVE_TIMEOUT_MS);
  try {
    const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': process.env.BRAVE_API_KEY
      }
    });

    if (!response.ok) {
      console.error(`[research] braveSearch HTTP ${response.status} for query "${query}"`);
      return { results: [], failed: true };
    }

    const data = await response.json();
    const results = (data.web?.results || []).slice(0, 5).map(r => ({
      title: r.title,
      description: r.description,
      url: r.url,
      page_age: r.page_age || null,
      age: r.age || null
    }));
    return { results, failed: false };
  } catch (err) {
    console.error(`[research] braveSearch failed for query "${query}":`, err?.message || err);
    return { results: [], failed: true };
  } finally {
    clearTimeout(timer);
  }
}

async function braveNewsSearch(query, freshness = NEWS_FRESHNESS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRAVE_TIMEOUT_MS);
  try {
    const url = `https://api.search.brave.com/res/v1/news/search?q=${encodeURIComponent(query)}&freshness=${encodeURIComponent(freshness)}`;
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': process.env.BRAVE_API_KEY
      }
    });

    if (!response.ok) {
      console.error(`[research] braveNewsSearch HTTP ${response.status} for query "${query}"`);
      return { results: [], failed: true };
    }

    const data = await response.json();
    const results = (data.results || []).slice(0, 5).map(r => ({
      title: r.title,
      description: r.description,
      url: r.url,
      page_age: r.page_age || null,
      age: r.age || null
    }));
    return { results, failed: false };
  } catch (err) {
    console.error(`[research] braveNewsSearch failed for query "${query}":`, err?.message || err);
    return { results: [], failed: true };
  } finally {
    clearTimeout(timer);
  }
}

function resultDate(result) {
  const raw = result.page_age || result.age;
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function dateLabel(result) {
  const d = resultDate(result);
  if (!d) return 'undated';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short' });
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return null;
  }
}

function isBlockedHost(hostname) {
  return AGGREGATOR_BLOCKLIST.some(d => hostname === d || hostname.endsWith(`.${d}`));
}

function secondarySourceLabel(url) {
  const host = hostnameOf(url);
  if (!host) return 'Web';
  for (const [domain, label] of Object.entries(SECONDARY_SOURCE_LABELS)) {
    if (host === domain || host.endsWith(`.${domain}`)) return label;
  }
  const base = host.split('.')[0];
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function looksLikeDomain(input) {
  return /^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(input.trim());
}

function normalizeDomainInput(input) {
  let s = input.trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  return s.split('/')[0].toLowerCase();
}

function normalizeUrlForDedup(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const path = u.pathname.replace(/\/$/, '');
    return `${host}${path}`.toLowerCase();
  } catch {
    return url;
  }
}

function citationRef(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return `${host}${path}`;
  } catch {
    return url;
  }
}

async function discoverDomain(company) {
  if (looksLikeDomain(company)) {
    return normalizeDomainInput(company);
  }
  const { results } = await braveSearch(company);
  for (const r of results) {
    const host = hostnameOf(r.url);
    if (host && !isBlockedHost(host)) return host;
  }
  return null;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GTMResearchBot/1.0)' }
    });
    if (!response.ok) return null;
    const html = await response.text();
    return { finalUrl: response.url || url, html: html.length > MAX_HTML_LENGTH ? html.slice(0, MAX_HTML_LENGTH) : html };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function decodeHtmlEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

function extractReadableText(html) {
  let text = html;
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|noscript|svg|nav|header|footer)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeHtmlEntities(text);
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

function extractInternalLinks(html, baseUrl) {
  const baseHost = hostnameOf(baseUrl);
  const links = [];
  const anchorRegex = /<a\s+[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = anchorRegex.exec(html)) !== null) {
    const text = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    try {
      const resolved = new URL(match[1], baseUrl);
      if (hostnameOf(resolved.href) === baseHost) {
        links.push({ url: resolved.href, text });
      }
    } catch {
      // ignore unresolvable hrefs (mailto:, tel:, javascript:, etc.)
    }
  }
  return links;
}

function findBestLink(links, keywordRegex) {
  for (const link of links) {
    if (keywordRegex.test(`${link.url} ${link.text}`.toLowerCase())) return link.url;
  }
  return null;
}

function wordSet(text) {
  return new Set(text.toLowerCase().match(/[a-z]{5,}/g) || []);
}

function jaccardSimilarity(textA, textB) {
  const setA = wordSet(textA);
  const setB = wordSet(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const word of setA) {
    if (setB.has(word)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

async function tryFetchPage(url, homepageUrl, homepageText, maxChars) {
  const fetched = await fetchWithTimeout(url, PAGE_TIMEOUT_MS);
  if (!fetched) return null;
  if (normalizeUrlForDedup(fetched.finalUrl) === normalizeUrlForDedup(homepageUrl)) return null;
  const text = extractReadableText(fetched.html);
  if (jaccardSimilarity(text, homepageText) > SOFT_DUPLICATE_THRESHOLD) return null;
  return { url: fetched.finalUrl, text: text.slice(0, maxChars) };
}

async function resolveCategoryPage(category, links, domain, homepageUrl, homepageText, seenUrls) {
  const navMatch = findBestLink(links, category.keywords);
  if (navMatch && !seenUrls.has(normalizeUrlForDedup(navMatch))) {
    const page = await tryFetchPage(navMatch, homepageUrl, homepageText, category.maxChars);
    if (page) return page;
  }

  const fallbackUrls = category.fallbackPaths
    .map(path => `https://${domain}${path}`)
    .filter(url => !seenUrls.has(normalizeUrlForDedup(url)));

  const results = await Promise.all(fallbackUrls.map(url => tryFetchPage(url, homepageUrl, homepageText, category.maxChars)));
  return results.find(page => page !== null) || null;
}

async function identifyCompany(domain, homepageText) {
  if (!homepageText) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANTHROPIC_IDENTIFY_TIMEOUT_MS);
  try {
    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: ANTHROPIC_IDENTIFY_MAX_TOKENS,
        messages: [{
          role: 'user',
          content: `Below is text extracted from the homepage of the website "${domain}".\n\n${homepageText}\n\nBased only on this text, respond with ONLY a single JSON object — no markdown code fences, no other text — in exactly this shape: {"name": "<the company's full, real name>", "industry": "<a short industry/category description, 3-8 words>"}. Write "Unknown" for either field if this text doesn't make it clear. Do not guess beyond what this text supports.`
        }]
      })
    });

    if (!response.ok) {
      console.error(`[research] identifyCompany HTTP ${response.status} for domain "${domain}"`);
      return null;
    }

    const data = await response.json();
    const text = data.content?.[0]?.text || '';
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;

    const parsed = JSON.parse(match[0]);
    const name = typeof parsed.name === 'string' && parsed.name.trim() && parsed.name.trim().toLowerCase() !== 'unknown'
      ? parsed.name.trim()
      : null;
    const industry = typeof parsed.industry === 'string' && parsed.industry.trim() && parsed.industry.trim().toLowerCase() !== 'unknown'
      ? parsed.industry.trim()
      : null;
    if (!name) return null;
    return { name, industry };
  } catch (err) {
    console.error(`[research] identifyCompany failed for domain "${domain}":`, err?.message || err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFirstPartyPages(domain, homepage) {
  const homepageText = extractReadableText(homepage.html);
  const pages = [{ url: homepage.finalUrl, text: homepageText.slice(0, MAX_CHARS_HOMEPAGE) }];
  const seenUrls = new Set([normalizeUrlForDedup(homepage.finalUrl)]);

  const links = extractInternalLinks(homepage.html, homepage.finalUrl);
  const categories = [
    { keywords: ABOUT_KEYWORDS, fallbackPaths: ABOUT_PATH_FALLBACKS, maxChars: MAX_CHARS_TEAM_ABOUT },
    { keywords: TEAM_KEYWORDS, fallbackPaths: TEAM_PATH_FALLBACKS, maxChars: MAX_CHARS_TEAM_ABOUT },
    { keywords: NEWS_KEYWORDS, fallbackPaths: NEWS_PATH_FALLBACKS, maxChars: MAX_CHARS_NEWS }
  ];

  const categoryPages = await Promise.all(
    categories.map(category => resolveCategoryPage(category, links, domain, homepage.finalUrl, homepageText, seenUrls))
  );

  for (const page of categoryPages) {
    if (page && pages.length < MAX_PAGES && !seenUrls.has(normalizeUrlForDedup(page.url))) {
      pages.push(page);
      seenUrls.add(normalizeUrlForDedup(page.url));
    }
  }

  return pages;
}

function formatSecondaryResults(label, searchOutcome) {
  const { results, failed } = searchOutcome;
  if (failed) return `${label}: search failed — could not be verified.`;
  if (!results.length) return `${label}: no results found.`;
  return `${label}:\n` + results
    .map(r => `- ${r.title}: ${r.description} (${r.url}) [page dated: ${dateLabel(r)}] [Secondary: ${secondarySourceLabel(r.url)}]`)
    .join('\n');
}

function buildIdentificationContext(rawInput, domain, identity, siteUnreachable) {
  if (siteUnreachable) {
    return `COMPANY IDENTIFICATION: The input was "${rawInput}"${domain ? ` (resolved to the domain ${domain})` : ' (no company website could be identified from it)'}, but the website could not be reached, so its official name and industry could not be confirmed from its own site. State plainly in the brief that the company's website could not be reached. Use "${rawInput}" as the working name, treat any name/industry detail below as coming only from SECONDARY sources, and write "Unknown"/"Not confirmed" for anything SECONDARY sources don't support.`;
  }
  if (identity?.name) {
    return `COMPANY IDENTIFICATION: Based on the company's own website (${domain}), its real name is "${identity.name}"${identity.industry ? ` and its industry is: ${identity.industry}` : ''}. Use this exact name throughout the brief — never the raw input "${rawInput}" or the bare domain. Treat any SECONDARY SOURCES result below that is clearly about a different business (a different industry or products than described here, or just a similarly-named but unrelated company) as unrelated — ignore it entirely, do not cite it, and do not let it influence any section.`;
  }
  return `COMPANY IDENTIFICATION: The website at ${domain} was reached, but its name and industry could not be confidently determined from its own content. Use "${rawInput}" as the working name. Treat any SECONDARY SOURCES result below that appears to be about a different, similarly-named but unrelated company as unrelated — ignore it entirely, do not cite it, and do not let it influence any section.`;
}

function buildFirstPartyContext(pages, domain, siteUnreachable) {
  if (!pages.length) {
    if (!domain) {
      return 'FIRST-PARTY SOURCES: none — no company website could be identified from the input.';
    }
    if (siteUnreachable) {
      return `FIRST-PARTY SOURCES: none — the website at ${domain} could not be reached.`;
    }
    return 'FIRST-PARTY SOURCES: none could be fetched (it did not respond in time).';
  }
  const body = pages
    .map(p => `--- FIRST-PARTY: ${citationRef(p.url)} ---\n${p.text}`)
    .join('\n\n');
  return `FIRST-PARTY SOURCES (the company's own website — authoritative for names, titles, founding date, and services):\n\n${body}`;
}

function buildSecondaryContext(linkedinResults, newsResults, dealStatusResults, competitorResults) {
  const body = [
    formatSecondaryResults('Recent LinkedIn activity', linkedinResults),
    formatSecondaryResults(`Recent news (last ${RECENT_ACTIVITY_MONTHS} months)`, newsResults),
    formatSecondaryResults('Acquisition / deal status check (not limited to the last 12 months — only used to confirm whether a deal has closed)', dealStatusResults),
    formatSecondaryResults('Competitor search', competitorResults)
  ].join('\n\n');
  return `SECONDARY SOURCES (search snippets, aggregators, news, social — use to supplement first-party content or surface recent external signals, never to override it):\n\n${body}`;
}

function withTimeout(promise, ms, fallbackValue) {
  return Promise.race([
    promise,
    new Promise(resolve => setTimeout(() => resolve(fallbackValue), ms))
  ]);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { company } = req.body;

  if (!company) {
    return res.status(400).json({ error: 'Company name required' });
  }

  try {
    const todayLabel = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

    // The input is usually a website address now (occasionally a company name).
    // Resolve the domain first, fetch its homepage, and use that to identify the
    // company's real name and industry before building any search query — so
    // searches and the brief itself use "FMG Suite", not "fmgsuite.com".
    const domain = await discoverDomain(company);

    const homepage = domain ? await fetchWithTimeout(`https://${domain}/`, PAGE_TIMEOUT_MS) : null;
    const siteUnreachable = !homepage;
    const homepageText = homepage ? extractReadableText(homepage.html) : '';

    // Fetching the About/Team/News pages doesn't depend on the identified name,
    // so it runs concurrently with identification and the name-based searches below.
    const firstPartyPagesPromise = homepage
      ? withTimeout(
          fetchFirstPartyPages(domain, homepage),
          FIRST_PARTY_PHASE_TIMEOUT_MS,
          [{ url: homepage.finalUrl, text: homepageText.slice(0, MAX_CHARS_HOMEPAGE) }]
        )
      : Promise.resolve([]);

    const identity = homepage
      ? await withTimeout(identifyCompany(domain, homepageText), ANTHROPIC_IDENTIFY_TIMEOUT_MS, null)
      : null;

    const companyName = identity?.name || company;

    const [linkedinResults, newsResults, dealStatusResults, competitorResults, firstPartyPages] = await Promise.all([
      braveSearch(`${companyName} site:linkedin.com`),
      braveNewsSearch(companyName),
      braveSearch(`${companyName} acquisition OR acquired OR merger OR sold OR sale closed completed`),
      braveSearch(`${companyName} competitors`),
      firstPartyPagesPromise
    ]);

    for (const page of firstPartyPages) {
      console.log(`[research] first-party page ${citationRef(page.url)} (${page.text.length} chars):\n${page.text}`);
    }

    const sourceContext = [
      buildIdentificationContext(company, domain, identity, siteUnreachable),
      buildFirstPartyContext(firstPartyPages, domain, siteUnreachable),
      buildSecondaryContext(linkedinResults, newsResults, dealStatusResults, competitorResults)
    ].join('\n\n');

    const anthropicController = new AbortController();
    const anthropicTimer = setTimeout(() => anthropicController.abort(), ANTHROPIC_TIMEOUT_MS);
    let response;
    try {
      response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: anthropicController.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': process.env.ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: ANTHROPIC_MODEL,
          max_tokens: 3000,
          messages: [{
            role: 'user',
            content: `Today's date is ${todayLabel}. You are a senior competitive intelligence analyst briefing a sales or marketing professional ahead of a call or campaign targeting "${companyName}". You have source material below, starting with how the target company was identified.\n\n${sourceContext}\n\nSOURCE RULES (apply throughout the brief):\n- Treat FIRST-PARTY content as the authoritative source of truth for names, titles, founding date, and services. Use SECONDARY sources only to fill gaps FIRST-PARTY content doesn't cover, or to surface recent external news/signals FIRST-PARTY content wouldn't contain.\n- Copy job titles exactly as written on FIRST-PARTY pages, character for character. Never paraphrase, shorten, or invent a title — if the site says "Principal and Chief Investment Officer," do not write "CIO" or "Managing Principal" instead. If a title does not appear verbatim anywhere in the FIRST-PARTY text provided below, do not state a title for that person — write "Title not confirmed" rather than inferring or guessing one.\n- Every named person and every key fact (founding date, leadership titles, specific services) needs a short inline citation in parentheses immediately after it, in exactly this format: "(First-party: <citation>)" or "(Secondary: <SourceName>)" — using the exact citation references given alongside each source above. Never cite a fact without one of these two formats.\n- If a fact cannot be confirmed from the sources above, write "Unknown" or "Not confirmed" rather than guessing or filling the gap from your own general knowledge. This applies especially to a company's former name(s), ownership or parent-company structure, mergers/acquisitions/sales (completed or pending), and leadership titles — never state any of these from memory; if the FIRST-PARTY or SECONDARY sources above don't support it, leave it out entirely.\n- Before describing any named individual, check every FIRST-PARTY page provided (not just the one you first noticed them on) for any mention of that person. If FIRST-PARTY content establishes when or how long someone has been with the company, you MUST use that framing — do not call someone a "new hire" or describe them as "recently joined" based on a SECONDARY source (e.g. LinkedIn) if FIRST-PARTY content shows an earlier date or longer tenure. This rule applies even when the SECONDARY source doesn't explicitly contradict a specific fact — if FIRST-PARTY already covers the person at all, FIRST-PARTY's framing of their tenure wins, period.\n- Every search result in the SECONDARY SOURCES block above shows a "[page dated: ...]" tag — this is when the page was published or last modified, NOT necessarily when the event it describes happened. To date an event, read the result's own title/description text for an explicit month/year or date (e.g. "announced in March 2024," "effective April 1, 2024"). If the text gives no specific month/year for the event, treat it as undated — never use the page-date tag as a substitute, and never use an undated item to support a claim about timing (recency, "new," "pending," or how long ago something happened). An undated or old-page-dated result may still support a fact that isn't time-sensitive (a title, a description of services).\n- Never describe a hire as "new" or "recent," and never describe an acquisition, sale, or merger as "pending," "rumored," or "in progress," unless a source gives an explicit event date within the last ${RECENT_ACTIVITY_MONTHS} months (relative to today's date above) that supports that status. The "Acquisition / deal status check" block in SECONDARY SOURCES exists specifically to confirm whether a deal has closed — if it shows a closing or completion announcement with an event date, state the deal as closed (with its citation and that date) even if that closing happened more than ${RECENT_ACTIVITY_MONTHS} months ago; whether a deal has closed is not subject to the recency window, only the "new"/"pending" framing is. If no source confirms a deal's status either way, write "deal status not confirmed" rather than guessing.\n- Never name a competitor that FIRST-PARTY or SECONDARY content shows "${companyName}" itself owns, operates, or holds as a subsidiary or brand — a subsidiary is not a competitor, leave it off the list entirely. If a source states who owns a different, named competitor (e.g. its parent company), you may mention that ownership with its citation; otherwise do not state or imply who owns a competitor.\n- If a SECONDARY SOURCES block above says a search "failed" or found "no results," say so plainly in the relevant section (most often RECENT ACTIVITY) instead of inventing activity to fill the gap — e.g. "Recent news could not be checked (search failed)." A failed or empty search is not evidence that nothing is happening; never treat it as one.\n- If a SECONDARY source conflicts with a FIRST-PARTY date or fact (e.g. a title, a join date, a name), always use the FIRST-PARTY version as the stated fact, and add a brief flag noting the conflict, e.g. "Eric Shute joined in 2023 (First-party: example.com/team); a secondary source implies a more recent hire date (Secondary: LinkedIn) — first-party date used." Never draw a conclusion or build an analytical point from the conflicting secondary claim itself — the conflict gets a one-line flag and nothing more.\n- Every bullet in STRATEGIC FOCUS, COMPETITIVE POSITIONING, and KEY TAKEAWAYS is your own interpretation, not a sourced fact — end each of those bullets with the label "(Inference)" instead of a source citation. Every sentence in COMPANY BIO and every bullet in RECENT ACTIVITY and BUYER PERSONA states or depends on a fact and must instead carry a "(First-party: ...)" or "(Secondary: ...)" citation as already required above. Each sentence or bullet must have exactly one of these two things — a source citation or "(Inference)" — never both, never neither.\n\nUsing this source material as your primary input, generate a rigorous, analytically sharp Company Intelligence Brief. You may use your own general knowledge to understand what kind of company this is and to write naturally, but never to supply a specific fact — a name, a title, a date, an ownership detail, or a deal — that isn't backed by a source above. Go beyond surface-level description in every section — each bullet must deliver specific, actionable intelligence the reader could use immediately, not a generic summary.\n\nYou MUST write all six sections below in full, ending with a complete KEY TAKEAWAYS section — never truncate or stop early.\n\nIf the sources above and your own knowledge do not let you confidently identify a real, specific company matching "${company}" (for example the input looks like a random string, a typo, an internal code, or the sources are all unrelated), do NOT fabricate a brief. Instead, briefly explain in 1-3 sentences why "${company}" doesn't appear to correspond to an identifiable company, based on the sources above and your own knowledge, then continue directly into exactly this structure, with each header in plain text on its own line (no "#" markdown heading symbols):\n\nWHAT LIKELY HAPPENED\nRECOMMENDED NEXT STEPS\n\nWHAT LIKELY HAPPENED: 1-3 sentences on the most likely explanation (e.g. a typo, an internal code, a test input).\n\nRECOMMENDED NEXT STEPS: A bulleted list of 3-4 concrete next steps, using the "- **Label**: description" bold-label format below.\n\nDo not add a transitional line (like "here is what I can offer instead") between your opening explanation and the WHAT LIKELY HAPPENED header, and do not close with an offer to generate the brief once a corrected name is provided — end after the last bullet.\n\nOtherwise, if you can confidently identify the company, use these exact headers, each in plain text on its own line (no "#" markdown heading symbols, and no horizontal-rule lines like "---" between sections):\n\nCOMPANY BIO\nRECENT ACTIVITY\nSTRATEGIC FOCUS\nBUYER PERSONA\nCOMPETITIVE POSITIONING\nKEY TAKEAWAYS\n\nCOMPANY BIO: In 2-3 sentences, summarize what the company is and does, and how long it has been in existence (founding year if known). If the COMPANY IDENTIFICATION note above says the website couldn't be reached, open with a plain sentence saying so before summarizing whatever SECONDARY sources do support.\n\nEach section below this point needs exactly 3-4 bullets — not more. Keep every bullet to one sentence (two only if truly necessary) so the full brief stays concise.\n\nRECENT ACTIVITY: List concrete, specific initiatives, launches, announcements, leadership moves, or confirmed deal closings — each one a genuine business event. Never include an award or recognition mention, a follower-count or engagement observation, or anything sourced only from the "Recent LinkedIn activity" block (that block is for other sections, not this one). Date each item by when the event itself happened — read the result's title/description text for an explicit month/year (e.g. "announced in March 2024"), not the "[page dated: ...]" tag, which only shows when the page was published or modified and can be a different, later date than the event. Only include an item whose event date you can pin to a specific month/year that falls within the last ${RECENT_ACTIVITY_MONTHS} months relative to today's date above; leave out anything older or whose event date you can't pin down. Start every bullet with that month and year inside the bold label, e.g. "- **Mar 2026 — Leadership change**: ...". If fewer than 3 qualifying items exist, list only as many as you can actually support — never pad. Never write a bullet whose entire content is that nothing was found. Instead, after the bullets (or in place of them if none qualify), add one short plain sentence — not a bullet — noting that recent activity couldn't be fully confirmed and why (e.g. the news search failed, or turned up nothing with a specific, recent event date). Every bullet should answer "so what does this mean for someone selling against or to them?"\n\nSTRATEGIC FOCUS: Identify the 3-4 dominant themes in their current messaging and positioning. Explain what each theme signals about where they are investing and where they may be vulnerable or stretched.\n\nBUYER PERSONA: Identify 3-4 decision-makers and influencers AT "${companyName}" ITSELF — the actual people inside this company a seller would need to reach to sell something to them (e.g. the CIO, a Principal, a department head), using their real names and exact titles copied from FIRST-PARTY pages wherever a named individual is available there. Do NOT describe "${companyName}"'s own end clients or customers — this section is exclusively about who inside "${companyName}" controls or influences a purchasing decision, not who "${companyName}" sells to. For each person, describe their likely priorities, budget or decision authority, and the pressure they're under in their role. If FIRST-PARTY pages don't name enough individuals to fill 3-4 personas, describe the remaining buyer roles generically by function and likely title (e.g. "Head of Operations") rather than inventing a name, and do not cite a SECONDARY source for a role unless it is genuinely about this company's internal team, not its customers.\n\nCOMPETITIVE POSITIONING: Name 3-4 specific competitors, drawing primarily from the "Competitor search" results in SECONDARY SOURCES above (you may add a widely-known, obviously-correct competitor from general knowledge only if that search is thin — still subject to the ownership rule above). Never name a company "${companyName}" itself owns or operates as a subsidiary/brand. Explain how ${companyName} differentiates against each; this differentiation analysis is your own interpretation, so it still gets "(Inference)" per the rule above — except a sentence stating who owns a named competitor, which is a sourced fact and needs its citation instead. Identify at least one key vulnerability or positioning gap that a competitor could exploit.\n\nKEY TAKEAWAYS: Provide specific, opinionated takeaways a sales or marketing professional can act on immediately. Include at least one suggested question to ask prospects that surfaces a weakness or creates urgency.\n\nWhenever a section uses a bulleted list with a named item (a persona segment, a competitor, a channel, etc.), always bold the label with double asterisks and follow it with a colon, in this exact format: "- **Label**: description". Never use a dash or em-dash after the label, and never leave the label unbolded.\n\nBe specific, opinionated, and actionable throughout — favor concrete detail over broad statements, and keep every bullet concise and information-dense rather than a long explanatory sentence.`
          }]
        })
      });
    } finally {
      clearTimeout(anthropicTimer);
    }

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`Anthropic API error: ${response.status} ${errorBody.slice(0, 500)}`);
    }

    const data = await response.json();
    const text = data.content?.[0]?.text || 'No response received.';
    res.status(200).json({ result: text });
  } catch (err) {
    console.error('research handler error:', err);
    res.status(502).json({ error: 'Failed to generate research brief' });
  }
}
