/**
 * 站点级 DOM 增强，跟 sidebarToggle 一样由 componentResources.ts 注入（afterDOMLoaded）。
 *
 * 负责四件事，均幂等且适配 Quartz SPA 换页：
 *   1. 表格横向滚动（.table-wrap）
 *   2. 手机端本页目录（.mobile-toc）
 *   3. PDF 阅读器增强：全屏放大、暗色护眼反色（记忆到 localStorage），以及自动装裱正文里直接嵌入的 PDF
 *   4. 正文图片点击放大（轻量 Lightbox，按 ESC 或点遮罩关闭）
 */

export const siteEnhanceAfterDOMLoaded = `
(function () {
  if (window.__awSiteEnhance) return
  window.__awSiteEnhance = true

  // Quartz 在 1200px 以下会隐藏右侧目录，这里自动在正文顶部补出可折叠目录
  var INLINE_TOC = window.matchMedia("(max-width: 1199.98px)")
  var PDF_INVERT_KEY = "aw-pdf-invert"

  // ---------- 1. 表格横向滚动 ----------
  function wrapTables() {
    document.querySelectorAll("article table").forEach(function (table) {
      if (table.parentElement && table.parentElement.classList.contains("table-wrap")) return
      var wrap = document.createElement("div")
      wrap.className = "table-wrap"
      table.parentNode.insertBefore(wrap, table)
      wrap.appendChild(table)
    })
  }

  // ---------- 2. 手机上的本页目录 ----------
  function buildMobileToc() {
    var existing = document.querySelector(".mobile-toc")
    var toc = document.querySelector("#quartz-body .sidebar.right .toc")

    if (!INLINE_TOC.matches || !toc) {
      if (existing) existing.remove()
      return
    }
    if (existing) existing.remove()

    var anchor = document.querySelector("#quartz-body .center .content-meta")
    var header = document.querySelector("#quartz-body .center .page-header")
    var host = anchor || header
    if (!host) return

    var details = document.createElement("details")
    details.className = "mobile-toc"

    var summary = document.createElement("summary")
    var count = toc.querySelectorAll("a").length
    summary.textContent = count > 0 ? "本页目录（" + count + " 节）" : "本页目录"
    details.appendChild(summary)

    var clone = toc.cloneNode(true)
    clone.removeAttribute("id")
    clone.querySelectorAll("h1, h2, h3, h4, .toc-title").forEach(function (n) {
      if (n.tagName.toLowerCase() !== "a") n.remove()
    })
    clone.querySelectorAll("[id]").forEach(function (n) { n.removeAttribute("id") })
    details.appendChild(clone)

    host.insertAdjacentElement("afterend", details)
  }

  // ---------- 3. PDF 阅读器增强（护眼反色 + 全屏 + 正文内嵌 PDF 装裱） ----------
  function getPdfInvert() {
    try { return localStorage.getItem(PDF_INVERT_KEY) === "on" } catch (e) { return false }
  }

  function setPdfInvert(on) {
    try { localStorage.setItem(PDF_INVERT_KEY, on ? "on" : "off") } catch (e) {}
    syncPdfInvertState(on)
  }

  function syncPdfInvertState(on) {
    document.querySelectorAll(".pdf-viewer").forEach(function (viewer) {
      var embed = viewer.querySelector(".pdf-embed")
      if (embed) embed.classList.toggle("is-inverted", on)
      var btn = viewer.querySelector(".pdf-invert-btn")
      if (btn) {
        btn.setAttribute("aria-pressed", String(on))
        btn.classList.toggle("is-active", on)
        btn.textContent = on ? "护眼反色：开" : "护眼反色"
      }
    })
  }

  function wrapInlinePdfs() {
    var nodes = document.querySelectorAll(
      'article iframe[src*=".pdf" i], article embed[src*=".pdf" i], article object[data*=".pdf" i]'
    )
    nodes.forEach(function (el) {
      if (el.closest(".pdf-viewer")) return
      var src = el.getAttribute("src") || el.getAttribute("data") || ""
      if (!src) return
      var name = decodeURIComponent(src.split("/").pop().split("?")[0] || "PDF 文档")

      var viewer = document.createElement("div")
      viewer.className = "pdf-viewer pdf-inline-card"

      var bar = document.createElement("div")
      bar.className = "pdf-header"
      bar.innerHTML =
        '<div class="pdf-meta"><span class="pdf-badge">PDF</span><span class="pdf-name"></span></div>' +
        '<div class="pdf-toolbar">' +
          '<button type="button" class="pdf-btn pdf-invert-btn" aria-pressed="false">护眼反色</button>' +
          '<button type="button" class="pdf-btn pdf-fullscreen-btn">全屏放大</button>' +
          '<a class="pdf-btn" target="_blank" rel="noopener" data-router-ignore>新标签打开</a>' +
          '<a class="pdf-btn pdf-btn-primary" download data-router-ignore>下载</a>' +
        '</div>'
      bar.querySelector(".pdf-name").textContent = name
      var links = bar.querySelectorAll("a")
      links[0].setAttribute("href", src)
      links[1].setAttribute("href", src)

      var embedWrap = document.createElement("div")
      embedWrap.className = "pdf-embed"

      el.parentNode.insertBefore(viewer, el)
      embedWrap.appendChild(el)
      viewer.appendChild(bar)
      viewer.appendChild(embedWrap)
    })
  }

  function enhancePdfViewers() {
    wrapInlinePdfs()
    document.querySelectorAll(".pdf-viewer").forEach(function (viewer) {
      if (viewer.dataset.awPdfBound === "1") return
      viewer.dataset.awPdfBound = "1"

      var invertBtn = viewer.querySelector(".pdf-invert-btn")
      if (invertBtn) {
        invertBtn.addEventListener("click", function () {
          setPdfInvert(!getPdfInvert())
        })
      }

      var fsBtn = viewer.querySelector(".pdf-fullscreen-btn")
      if (fsBtn) {
        fsBtn.addEventListener("click", function () {
          var embed = viewer.querySelector(".pdf-embed")
          if (!embed) return
          var fn = embed.requestFullscreen || embed.webkitRequestFullscreen
          if (fn) {
            try { fn.call(embed) } catch (e) {}
          }
        })
      }
    })
    syncPdfInvertState(getPdfInvert())
  }

  // ---------- 4. 轻量图片放大（Lightbox） ----------
  var lightbox = null
  function closeLightbox() {
    if (lightbox) {
      lightbox.classList.remove("is-open")
      document.body.style.overflow = ""
    }
  }

  function ensureLightbox() {
    if (lightbox && lightbox.isConnected) return lightbox
    lightbox = document.createElement("div")
    lightbox.className = "aw-lightbox"
    lightbox.setAttribute("role", "dialog")
    lightbox.setAttribute("aria-modal", "true")
    lightbox.innerHTML = '<img alt="" /><span class="aw-lightbox-hint">点击空白或按 ESC 关闭</span>'
    lightbox.addEventListener("click", closeLightbox)
    document.body.appendChild(lightbox)
    return lightbox
  }

  function bindLightbox() {
    document.querySelectorAll("article img").forEach(function (img) {
      if (img.dataset.awLb === "1") return
      if (img.closest("a")) return
      img.dataset.awLb = "1"
      img.classList.add("aw-zoomable")
      img.addEventListener("click", function () {
        var box = ensureLightbox()
        var target = box.querySelector("img")
        target.src = img.currentSrc || img.src
        target.alt = img.alt || ""
        box.classList.add("is-open")
        document.body.style.overflow = "hidden"
      })
    })
  }

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") closeLightbox()
  })

  function run() {
    wrapTables()
    buildMobileToc()
    enhancePdfViewers()
    bindLightbox()
  }

  run()
  document.addEventListener("nav", run)

  var onChange = function () { buildMobileToc() }
  if (INLINE_TOC.addEventListener) INLINE_TOC.addEventListener("change", onChange)
  else if (INLINE_TOC.addListener) INLINE_TOC.addListener(onChange)
})()
`
