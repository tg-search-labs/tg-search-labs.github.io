(function () {
  "use strict";

  const DL = globalThis.TQSDeepLink;
  if (!DL) return;

  const THEME_KEY = "tsl-theme";

  function safeGetStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeSetStorage(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* storage blocked in strict privacy mode */
    }
  }

  function getPreferredTheme() {
    const stored = safeGetStorage(THEME_KEY);
    if (stored === "light" || stored === "dark") return stored;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const btn = document.querySelector("[data-action='toggle-theme']");
    if (btn) {
      btn.setAttribute("aria-pressed", theme === "dark" ? "true" : "false");
      const label = btn.getAttribute("data-label-" + theme);
      if (label) btn.textContent = label;
    }
  }

  function initTheme() {
    applyTheme(getPreferredTheme());
    document.querySelector("[data-action='toggle-theme']")?.addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      safeSetStorage(THEME_KEY, next);
      applyTheme(next);
    });
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (!safeGetStorage(THEME_KEY)) applyTheme(getPreferredTheme());
    });
  }

  async function copyToClipboard(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(ta);
      }
    }
  }

  function updatePreview(launcher) {
    const keyword = launcher.querySelector("[data-field='keyword']")?.value ?? "";
    const bot = launcher.querySelector("[data-field='bot']")?.value ?? "";
    const desktop = launcher.querySelector("[data-field='desktop']")?.checked ?? false;
    const link = DL.buildSearchLink(keyword, {
      botUsername: bot,
      useDesktopScheme: desktop,
      emptySource: DL.EMPTY_SOURCE_PAGES,
    });
    const preview = launcher.querySelector("[data-field='preview']");
    if (preview) {
      preview.textContent = link.url;
      preview.setAttribute("href", link.url);
    }
    const status = launcher.querySelector("[data-field='status']");
    if (status && link.clipboardText) {
      const tpl = status.getAttribute("data-clipboard-hint") || "";
      status.textContent = tpl.replace("{text}", () => link.clipboardText);
      status.hidden = false;
    } else if (status) {
      status.hidden = true;
    }
    return link;
  }

  function launchSearch(launcher) {
    const link = updatePreview(launcher);
    if (link.clipboardText) copyToClipboard(link.clipboardText);
    window.open(link.url, "_blank", "noopener,noreferrer");
  }

  function initLauncher(launcher) {
    const fields = launcher.querySelectorAll("[data-field='keyword'], [data-field='bot'], [data-field='desktop']");
    fields.forEach((el) => {
      el.addEventListener("input", () => updatePreview(launcher));
      el.addEventListener("change", () => updatePreview(launcher));
    });

    launcher.querySelector("form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      launchSearch(launcher);
    });

    launcher.querySelectorAll("[data-example-keyword]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const input = launcher.querySelector("[data-field='keyword']");
        if (input) input.value = chip.getAttribute("data-example-keyword") || "";
        updatePreview(launcher);
        input?.focus();
      });
    });

    updatePreview(launcher);
  }

  document.addEventListener("DOMContentLoaded", () => {
    try {
      initTheme();
    } catch {
      applyTheme(getPreferredTheme());
    }
    document.querySelectorAll("[data-component='web-quick-launcher']").forEach(initLauncher);
  });
})();