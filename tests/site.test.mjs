import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(fileURLToPath(new URL("..", import.meta.url)));

const HTML_PAGES = [
  { path: "index.html", canonical: "https://tg-search-labs.github.io/" },
  { path: "zh/index.html", canonical: "https://tg-search-labs.github.io/zh/" },
  { path: "ru/index.html", canonical: "https://tg-search-labs.github.io/ru/" },
  { path: "id/index.html", canonical: "https://tg-search-labs.github.io/id/" },
];

const REQUIRED_FILES = [
  ".nojekyll",
  "robots.txt",
  "sitemap.xml",
  "llms.txt",
  "llms-full.txt",
  ...HTML_PAGES.map((p) => p.path),
  "assets/deeplink.js",
  "assets/app.js",
  "assets/styles.css",
  "assets/favicon.svg",
];

const HREFLANGS = [
  { lang: "en", href: "https://tg-search-labs.github.io/" },
  { lang: "zh-Hans", href: "https://tg-search-labs.github.io/zh/" },
  { lang: "ru", href: "https://tg-search-labs.github.io/ru/" },
  { lang: "id", href: "https://tg-search-labs.github.io/id/" },
  { lang: "x-default", href: "https://tg-search-labs.github.io/" },
];

const TEXT_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".css",
  ".md",
  ".txt",
  ".xml",
  ".json",
  ".mjs",
  ".svg",
]);

function loadDeepLink() {
  const code = readFileSync(join(ROOT, "assets/deeplink.js"), "utf8");
  const sandbox = { globalThis: {}, TextEncoder, TextDecoder };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  return sandbox.TQSDeepLink;
}

function walkTextFiles(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkTextFiles(full, acc);
    } else if (TEXT_EXTENSIONS.has(extname(name))) {
      acc.push(full);
    }
  }
  return acc;
}

function extractJsonLd(html) {
  const blocks = [];
  const re = /<script type="application\/ld\+json">\s*([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    blocks.push(m[1].trim());
  }
  return blocks;
}

const OUTBOUND_URL_RE = /(?:https?:\/\/|tg:\/\/)[^\s"'<>\])\\]+/g;

function normalizeExtractedUrl(raw) {
  return raw.replace(/[),.;:]+$/g, "");
}

function isOrgTgSearchLabsPath(pathname) {
  return pathname === "/tg-search-labs" || pathname.startsWith("/tg-search-labs/");
}

function isAllowlistedOutboundUrl(url) {
  if (url.startsWith("tg://")) {
    return url.startsWith("tg://resolve?");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "tg-search-labs.github.io") return true;
  if (host === "t.me") return true;
  if (host === "schema.org") return true;
  if (host === "www.sitemaps.org") return true;
  if (host === "www.w3.org") return true;
  if (host === "llmstxt.org") return true;
  if (host === "github.com" && isOrgTgSearchLabsPath(parsed.pathname)) return true;
  if (host === "raw.githubusercontent.com" && isOrgTgSearchLabsPath(parsed.pathname)) return true;
  return false;
}

function extractOutboundUrls(text) {
  const found = new Set();
  for (const match of text.matchAll(OUTBOUND_URL_RE)) {
    found.add(normalizeExtractedUrl(match[0]));
  }
  return [...found];
}

function findFaqPageNode(data) {
  if (data["@type"] === "FAQPage") return data;
  if (Array.isArray(data["@graph"])) {
    for (const node of data["@graph"]) {
      if (node["@type"] === "FAQPage") return node;
    }
  }
  return null;
}

function getJsonLdFaqQuestionNames(html) {
  const names = [];
  for (const raw of extractJsonLd(html)) {
    const faq = findFaqPageNode(JSON.parse(raw));
    if (!faq?.mainEntity) continue;
    for (const entry of faq.mainEntity) {
      if (entry["@type"] === "Question" && typeof entry.name === "string") {
        names.push(entry.name.trim());
      }
    }
  }
  return names;
}

function getVisibleFaqSummaries(html) {
  const section = html.match(/<section id="faq"[^>]*>([\s\S]*?)<\/section>/i);
  if (!section) return [];
  const summaries = [];
  const re = /<summary>\s*([\s\S]*?)\s*<\/summary>/gi;
  let match;
  while ((match = re.exec(section[1])) !== null) {
    summaries.push(match[1].replace(/\s+/g, " ").trim());
  }
  return summaries;
}

function collectSchemaTypes(node, out) {
  if (node == null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectSchemaTypes(item, out);
    return;
  }
  if (node["@type"]) {
    const t = node["@type"];
    if (Array.isArray(t)) t.forEach((x) => out.add(x));
    else out.add(t);
  }
  if (node["@graph"]) collectSchemaTypes(node["@graph"], out);
  for (const v of Object.values(node)) {
    if (v && typeof v === "object") collectSchemaTypes(v, out);
  }
}

describe("required static files", () => {
  for (const rel of REQUIRED_FILES) {
    it(`exists: ${rel}`, () => {
      assert.ok(existsSync(join(ROOT, rel)), `missing ${rel}`);
    });
  }
});

describe("HTML SEO and links", () => {
  for (const page of HTML_PAGES) {
    const html = readFileSync(join(ROOT, page.path), "utf8");

    it(`${page.path}: canonical`, () => {
      assert.match(html, new RegExp(`<link rel="canonical" href="${page.canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`));
    });

    it(`${page.path}: hreflang set`, () => {
      for (const { lang, href } of HREFLANGS) {
        assert.match(
          html,
          new RegExp(`<link rel="alternate" hreflang="${lang}" href="${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}">`)
        );
      }
    });

    it(`${page.path}: telegram-quick-search and cqbot links`, () => {
      assert.match(html, /github\.com\/tg-search-labs\/telegram-quick-search/);
      assert.match(html, /t\.me\/cqbot/);
    });

    it(`${page.path}: JSON-LD parses with WebApplication and FAQPage`, () => {
      const blocks = extractJsonLd(html);
      assert.ok(blocks.length >= 1, "expected at least one ld+json block");
      const types = new Set();
      for (const raw of blocks) {
        const data = JSON.parse(raw);
        collectSchemaTypes(data, types);
      }
      assert.ok(types.has("WebApplication"), `types: ${[...types].join(", ")}`);
      assert.ok(types.has("FAQPage"), `types: ${[...types].join(", ")}`);
    });

    it(`${page.path}: FAQPage JSON-LD matches visible FAQ summaries`, () => {
      const fromLd = getJsonLdFaqQuestionNames(html);
      const fromDom = getVisibleFaqSummaries(html);
      assert.ok(fromLd.length >= 1, "expected FAQPage questions in JSON-LD");
      assert.deepEqual(
        fromDom,
        fromLd,
        `FAQ <summary> text must match JSON-LD Question.name for ${page.path}`
      );
    });
  }
});

describe("assets/deeplink.js", () => {
  const DL = loadDeepLink();

  function decodeKwStartParam(startParam) {
    assert.ok(startParam.startsWith(DL.KW_PREFIX));
    const b64 = startParam.slice(DL.KW_PREFIX.length);
    return Buffer.from(b64, "base64url").toString("utf8");
  }

  const samples = [
    "hello world",
    "中文简体测试",
    "繁體中文測試",
    "Русский язык",
    "العربية",
    "日本語テスト",
    "Bahasa Indonesia",
    "🎬🔥 cinema",
  ];

  for (const sample of samples) {
    it(`round-trip: ${sample}`, () => {
      const normalized = DL.normalizeKeyword(sample);
      if (!normalized) return;
      const startParam = DL.encodeKeywordStartParam(normalized);
      const decoded = decodeKwStartParam(startParam);
      const truncated = DL.truncateUtf8ByCodePoints(normalized, DL.MAX_KEYWORD_UTF8_BYTES);
      assert.equal(decoded, truncated);
      assert.doesNotMatch(decoded, /\uFFFD/);
    });
  }

  it("MAX_KEYWORD_UTF8_BYTES is 45", () => {
    assert.equal(DL.MAX_KEYWORD_UTF8_BYTES, 45);
  });

  it("long Chinese text: start param <= 64", () => {
    const long = "测".repeat(80);
    const payload = DL.prepareKeywordPayload(long, DL.EMPTY_SOURCE_PAGES);
    assert.ok(payload.startParam.length <= DL.MAX_START_PARAM_LEN);
    const decoded = decodeKwStartParam(payload.startParam);
    assert.ok(Buffer.byteLength(decoded, "utf8") <= DL.MAX_KEYWORD_UTF8_BYTES);
  });

  it("long emoji text: start param <= 64", () => {
    const long = "🎬🔥".repeat(40);
    const payload = DL.prepareKeywordPayload(long, DL.EMPTY_SOURCE_PAGES);
    assert.ok(payload.startParam.length <= DL.MAX_START_PARAM_LEN);
    const decoded = decodeKwStartParam(payload.startParam);
    assert.doesNotMatch(decoded, /\uFFFD/);
  });

  it("empty keyword uses gh_pages", () => {
    const link = DL.buildSearchLink("   ", {
      botUsername: DL.DEFAULT_BOT,
      useDesktopScheme: false,
    });
    assert.match(link.url, /start=gh_pages/);
    assert.equal(link.startParam, "gh_pages");
  });

  it("empty keyword desktop scheme", () => {
    const link = DL.buildSearchLink("", {
      useDesktopScheme: true,
    });
    assert.equal(link.url, "tg://resolve?domain=cqbot&start=gh_pages");
  });

  it("sanitize invalid bot username", () => {
    assert.equal(DL.sanitizeBotUsername("1bad"), DL.DEFAULT_BOT);
    assert.equal(DL.sanitizeBotUsername("ab"), DL.DEFAULT_BOT);
  });

  it("sanitize strips leading @ from valid bot username", () => {
    assert.equal(DL.sanitizeBotUsername("@Valid_Bot"), "Valid_Bot");
  });

  it("base64url alphabet without padding", () => {
    const encoded = DL.base64UrlEncode(new TextEncoder().encode("test 测试"));
    assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  });
});

describe("outbound URL allowlist", () => {
  const files = walkTextFiles(ROOT);

  for (const file of files) {
    const rel = relative(ROOT, file);
    it(`allowlisted links only: ${rel}`, () => {
      const text = readFileSync(file, "utf8");
      const urls = extractOutboundUrls(text);
      for (const url of urls) {
        assert.ok(isAllowlistedOutboundUrl(url), `disallowed outbound URL in ${rel}: ${url}`);
      }
    });
  }
});