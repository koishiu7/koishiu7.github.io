#!/usr/bin/env node
/**
 * build-index.mjs —— 自动生成首页门户（content/index.md）与小论文总览（content/小论文/index.md）
 *
 * 每次 Obsidian 提交推送（GitHub Actions）或本地 `npm run build` / `npm run preview` 时自动运行：
 *   - 扫描 content/ 下所有公开笔记与 PDF 论文，实时统计篇数与成熟度
 *   - 自动发现 content/哲学/ 下的所有学科分支，生成可点击的 ArchWiki × SEP 学科矩阵
 *   - 自动汇总小论文与全站 PDF 预览页，附带体积与 [PDF] 标签
 *   - 自动收纳通识、创作与工程笔记，排除未命名/空白/草稿文件，保持首页简洁有序
 *
 * 用法：
 *   node tools/build-index.mjs
 */

import fs from "node:fs"
import path from "node:path"
import YAML from "yaml"
import { slugifyFilePath, simplifySlug } from "@quartz-community/utils"

import { normalizeStatus } from "./lib/status.mjs"

const CONTENT_DIR = path.resolve(process.env.QUARTZ_CONTENT || "content")
const INDEX_OUT = path.join(CONTENT_DIR, "index.md")
const PAPERS_INDEX_OUT = path.join(CONTENT_DIR, "小论文", "index.md")

const SKIP_DIRS = new Set([
  "assets",
  "private",
  "templates",
  ".obsidian",
  ".trash",
  ".git",
  "node_modules",
])

// 哲学核心分支优先排布顺序（未列出的新分支会自动顺排）
const PHIL_CORE_ORDER = [
  "哲学史",
  "伦理学",
  "语言哲学",
  "美学",
  "中国哲学",
  "形而上学与认识论",
]

// 偏归档/备考的哲学子目录放到核心矩阵下方的紧凑条里
const PHIL_STRIP_PREFERRED = ["现象学与存在主义", "科学哲学", "马克思主义", "华南师范真题"]

// 归入「工具与工程笔记」而不是哲学精读区的笔记文件名/关键词
const TOOL_OR_ENG_RE = /^(Obsidian 与 Quartz|Sound Maker|test|study|Cp|findmyToken|full fuction|认证)/i

const STATUS_WEIGHT = { stable: 0, growing: 1, stale: 2, seed: 3, unknown: 4 }
const STATUS_META = {
  stable: { label: "已稳定", dot: "is-stable" },
  growing: { label: "生长中", dot: "is-growing" },
  seed: { label: "种子", dot: "is-seed" },
  stale: { label: "待复核", dot: "is-stale" },
  unknown: { label: "未评估", dot: "is-seed" },
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** 直接复用 Quartz 的 slugifyFilePath / simplifySlug，保证链接与构建产物 100% 一致 */
function toQuartzHref(relPosixPath, isFolder = false) {
  if (isFolder) {
    const folderIndex = relPosixPath.replace(/\/+$/, "") + "/index.md"
    const slug = simplifySlug(slugifyFilePath(folderIndex))
    return encodeURI(slug === "/" ? "/" : `/${slug.replace(/^\/+/, "")}`)
  }
  const slug = simplifySlug(slugifyFilePath(relPosixPath))
  return encodeURI(slug === "/" ? "/" : `/${slug.replace(/^\/+/, "")}`)
}

function isJunkName(filename) {
  return /^(未命名|Untitled)/i.test(filename)
}

function walkMarkdown(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walkMarkdown(full, out)
    } else if (/\.md$/i.test(entry.name) && !isJunkName(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function parseNote(file) {
  const raw = fs.readFileSync(file, "utf-8")
  const rel = path.relative(CONTENT_DIR, file).split(path.sep).join("/")
  const base = path.basename(file, ".md")
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  let fm = {}
  if (match) {
    try {
      fm = YAML.parse(match[1]) ?? {}
    } catch {
      fm = {}
    }
  }
  const body = (match ? raw.slice(match[0].length) : raw).trim()
  const h1 = body.match(/^#\s+(.+)$/m)?.[1]?.trim()
  const title = String(fm.title ?? h1 ?? base).trim() || base
  const status = normalizeStatus(fm.status ?? fm.maturity ?? fm.stage ?? fm["状态"]) ?? "unknown"
  const segments = rel.split("/")

  return {
    file,
    rel,
    base,
    topDir: segments.length > 1 ? segments[0] : "",
    subDir: segments.length > 2 ? segments[1] : "",
    href: toQuartzHref(rel, false),
    title,
    description: fm.description ? String(fm.description).trim() : "",
    status,
    draft: fm.draft === true,
    generated: fm.generated === true,
    paperFile: fm.paperFile ? String(fm.paperFile).trim() : "",
    paperSize: fm.paperSize ? String(fm.paperSize).trim() : "",
    paperSource: fm.paperSource ? String(fm.paperSource).trim() : "",
    bodyLength: body.length,
  }
}

function sortNotesForDisplay(notes) {
  return [...notes].sort((a, b) => {
    const wa = STATUS_WEIGHT[a.status] ?? 4
    const wb = STATUS_WEIGHT[b.status] ?? 4
    if (wa !== wb) return wa - wb
    if (b.bodyLength !== a.bodyLength) return b.bodyLength - a.bodyLength
    return a.title.localeCompare(b.title, "zh-Hans-CN")
  })
}

function writeIfChanged(targetPath, content, label) {
  const prev = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, "utf-8") : ""
  if (prev !== content) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, content, "utf-8")
    console.log(`  ✓ 已更新 ${label}`)
    return true
  }
  console.log(`  · ${label} 无变化`)
  return false
}

function buildPapersIndex(paperNotes) {
  const sorted = sortNotesForDisplay(paperNotes)
  const lines = [
    "---",
    'title: "小论文与 PDF 归档"',
    'description: "完整篇幅的论文、读书报告与自动编译的 PDF 预览索引"',
    "status: stable",
    "generated: true",
    "---",
    "",
    "这里汇总站内所有自动归档的论文与 PDF 附件。桌面端点击词条即可在线阅读（支持暗色护眼反色与全屏放大），移动端支持一键新标签打开或下载。",
    "",
  ]

  if (sorted.length === 0) {
    lines.push("目前尚未收录 PDF 或小论文。")
  } else {
    lines.push("| 标题 | 所属目录 | 格式与体积 | 维护状态 |")
    lines.push("| --- | --- | --- | --- |")
    for (const n of sorted) {
      const folder = n.subDir ? `${n.topDir}/${n.subDir}` : n.topDir || "根目录"
      const fmt = [n.paperSource || "PDF", n.paperSize].filter(Boolean).join(" · ")
      const st = STATUS_META[n.status]?.label ?? "未评估"
      lines.push(`| [${n.title}](${n.href}) | ${folder} | ${fmt} | ${st} |`)
    }
  }
  lines.push("")
  return lines.join("\n")
}

function buildHomeIndex(allNotes) {
  const publicNotes = allNotes.filter(
    (n) =>
      !n.draft &&
      n.base.toLowerCase() !== "index" &&
      n.base !== "状态" &&
      (n.bodyLength >= 15 || Boolean(n.paperFile)),
  )

  const stableCount = publicNotes.filter((n) => n.status === "stable").length
  const paperNotes = publicNotes.filter((n) => Boolean(n.paperFile) || n.topDir === "小论文")
  const philNotes = publicNotes.filter((n) => n.topDir === "哲学")

  // 按哲学子目录分组
  const branchMap = new Map()
  for (const n of philNotes) {
    const branch = n.subDir || "综合"
    if (!branchMap.has(branch)) branchMap.set(branch, [])
    branchMap.get(branch).push(n)
  }

  const allBranches = [...branchMap.keys()]
  const primaryBranches = [
    ...PHIL_CORE_ORDER.filter((b) => branchMap.has(b)),
    ...allBranches.filter(
      (b) => !PHIL_CORE_ORDER.includes(b) && !PHIL_STRIP_PREFERRED.includes(b),
    ),
  ]
  const stripBranches = PHIL_STRIP_PREFERRED.filter((b) => branchMap.has(b))

  // 如果核心分支少于 6 个，从 strip 补齐
  while (primaryBranches.length < 6 && stripBranches.length > 0) {
    primaryBranches.push(stripBranches.shift())
  }

  // 渲染 §1 核心分支卡片
  const branchCardsHtml = primaryBranches
    .map((branch) => {
      const items = sortNotesForDisplay(branchMap.get(branch))
      const topItems = items.slice(0, 3)
      const folderHref = toQuartzHref(`哲学/${branch}`, true)
      const linksHtml = topItems
        .map(
          (n) =>
            `      <li><a href="${n.href}">${escapeHtml(n.title)}</a>${n.paperFile ? ' <span class="wiki-pdf-tag">PDF</span>' : ""}</li>`,
        )
        .join("\n")

      return `  <div class="wiki-branch-card">
    <div class="wiki-branch-head">
      <a class="wiki-branch-title" href="${folderHref}">${escapeHtml(branch)}</a>
      <span class="wiki-branch-count">${String(items.length).padStart(2, "0")} 篇</span>
    </div>
    <ul class="wiki-branch-links">
${linksHtml}
    </ul>
  </div>`
    })
    .join("\n")

  const stripHtml =
    stripBranches.length > 0
      ? `\n<div class="wiki-branch-strip">
  <span class="wiki-strip-label">更多哲学专题：</span>
${stripBranches
  .map((b) => {
    const cnt = branchMap.get(b).length
    const href = toQuartzHref(`哲学/${b}`, true)
    return `  <a href="${href}">${escapeHtml(b)} (${cnt})</a>`
  })
  .join("\n")}
</div>`
      : ""

  // 渲染 §2 小论文与精选哲学笔记
  const featuredNotesPool = sortNotesForDisplay(
    publicNotes.filter(
      (n) =>
        (n.topDir === "笔记" && !TOOL_OR_ENG_RE.test(n.base) && !TOOL_OR_ENG_RE.test(n.title)) ||
        n.topDir === "小论文" ||
        Boolean(n.paperFile),
    ),
  )

  const featuredPapers = sortNotesForDisplay(paperNotes).slice(0, 5)
  const featuredReading = sortNotesForDisplay(
    publicNotes.filter(
      (n) => n.topDir === "笔记" && !n.paperFile && !TOOL_OR_ENG_RE.test(n.base) && !TOOL_OR_ENG_RE.test(n.title),
    ),
  ).slice(0, 5)

  const renderItemRow = (n) => {
    const st = STATUS_META[n.status] ?? STATUS_META.unknown
    const meta = n.paperSize ? `${n.paperSize}` : st.label
    return `      <li>
        <span class="wiki-item-main">
          <a href="${n.href}">${escapeHtml(n.title)}</a>${n.paperFile ? ' <span class="wiki-pdf-tag">PDF</span>' : ""}
        </span>
        <span class="wiki-item-meta"><span class="wiki-dot ${st.dot}"></span>${escapeHtml(meta)}</span>
      </li>`
  }

  const featuredCombined =
    featuredPapers.length > 0 || featuredReading.length > 0
      ? [...featuredReading.slice(0, 4), ...featuredPapers.slice(0, 4)]
      : featuredNotesPool.slice(0, 6)

  // 渲染 §3 右栏：通识、创作、工程与使用指南（整洁收拢）
  const generalNotes = sortNotesForDisplay(publicNotes.filter((n) => n.topDir === "通识"))
  const creativeNotes = sortNotesForDisplay(
    publicNotes.filter((n) => n.topDir === "创作" || n.topDir === "日常"),
  )
  const toolEngNotes = sortNotesForDisplay(
    publicNotes.filter(
      (n) =>
        n.topDir === "work" ||
        (n.topDir === "笔记" && (TOOL_OR_ENG_RE.test(n.base) || TOOL_OR_ENG_RE.test(n.title))),
    ),
  )

  const inlineLinks = (list, limit = 8) =>
    list
      .slice(0, limit)
      .map(
        (n) =>
          `<a href="${n.href}">${escapeHtml(n.title)}</a>${n.paperFile ? ' <span class="wiki-pdf-tag">PDF</span>' : ""}`,
      )
      .join("\n")

  return `---
title: "Koishiu 哲学百科"
description: "个人哲学百科、小论文 PDF 与阅读档案"
generated: true
---

<div class="wiki-hero">
  <div class="wiki-hero-top">
    <div>
      <div class="wiki-hero-kicker">Personal Encyclopedia · Obsidian × Quartz</div>
      <h1 class="wiki-hero-title">Koishiu 哲学与知识百科</h1>
      <p class="wiki-hero-desc">归档哲学专题笔记、小论文（含自动编译 PDF）与跨学科阅读记录。所有词条均标注整理成熟度，按学科树组织，草稿与空白页已自动过滤。</p>
    </div>
    <div class="wiki-stats">
      <div class="wiki-stat-item"><strong>${publicNotes.length}</strong><span>公开词条</span></div>
      <div class="wiki-stat-item is-stable"><strong>${stableCount}</strong><span>已稳定</span></div>
      <div class="wiki-stat-item"><strong>${paperNotes.length}</strong><span>PDF / 论文</span></div>
      <div class="wiki-stat-item"><strong>${allBranches.length}</strong><span>哲学分支</span></div>
    </div>
  </div>
  <div class="wiki-start-grid">
    <a class="wiki-start-card" href="#section-philosophy">
      <div class="wiki-start-label"><span>01 · 按哲学学科浏览</span><span>↓</span></div>
      <div class="wiki-start-hint">从哲学史、伦理学、语言哲学、美学与中哲等 ${allBranches.length} 个专题进入</div>
    </a>
    <a class="wiki-start-card" href="${encodeURI("/状态")}">
      <div class="wiki-start-label"><span>02 · 优先读「已稳定」词条</span><span>→</span></div>
      <div class="wiki-start-hint">按维护状态筛选，优先阅读已成形、可引用的 ${stableCount} 篇定稿笔记</div>
    </a>
    <a class="wiki-start-card" href="${toQuartzHref("小论文", true)}">
      <div class="wiki-start-label"><span>03 · 小论文与 PDF 阅览室</span><span>→</span></div>
      <div class="wiki-start-hint">在线阅读 ${paperNotes.length} 份论文与资料 PDF，支持暗色护眼反色与下载</div>
    </a>
  </div>
</div>

<div class="wiki-section-head" id="section-philosophy">
  <h2><span class="wiki-sec-tag">§1</span>哲学百科分支</h2>
  <a class="wiki-section-more" href="${toQuartzHref("哲学", true)}">全部哲学词条 (${philNotes.length}) →</a>
</div>

<div class="wiki-branch-grid">
${branchCardsHtml}
</div>${stripHtml}

<div class="wiki-secondary-grid">
  <div>
    <div class="wiki-section-head">
      <h2><span class="wiki-sec-tag">§2</span>精选笔记与 PDF 论文</h2>
      <a class="wiki-section-more" href="${toQuartzHref("小论文", true)}">论文归档 →</a>
    </div>
    <ul class="wiki-item-list">
${featuredCombined.map(renderItemRow).join("\n")}
    </ul>
  </div>
  <div>
    <div class="wiki-section-head">
      <h2><span class="wiki-sec-tag">§3</span>通识、创作与系统归档</h2>
      <a class="wiki-section-more" href="/tags/">按标签浏览 →</a>
    </div>
    <div class="wiki-archive-stack">
      <div class="wiki-archive-box">
        <div class="wiki-archive-title">通识与跨学科</div>
        <div class="wiki-inline-links">
${inlineLinks(generalNotes, 8)}
        </div>
      </div>
      <div class="wiki-archive-box">
        <div class="wiki-archive-title">创作与随记</div>
        <div class="wiki-inline-links">
${inlineLinks(creativeNotes, 6)}
        </div>
      </div>
      <div class="wiki-archive-box">
        <div class="wiki-archive-title">系统指南与工程笔记</div>
        <div class="wiki-inline-links">
${inlineLinks(toolEngNotes, 6)}
        </div>
      </div>
    </div>
  </div>
</div>

<div class="wiki-legend">
  <div class="wiki-legend-pills">
    <strong>维护状态：</strong>
    <span><span class="wiki-dot is-stable"></span>已稳定（可引用）</span>
    <span><span class="wiki-dot is-growing"></span>生长中（持续修订）</span>
    <span><span class="wiki-dot is-seed"></span>种子（零散想法）</span>
    <span><span class="wiki-dot is-stale"></span>待复核</span>
  </div>
  <div>Obsidian 提交即自动发布：图片归类 · 论文转 PDF · 索引自动更新 · <a href="${encodeURI("/状态")}">状态总览</a></div>
</div>
`
}

function main() {
  console.log("\n────────────────────────────────────────────")
  console.log("  自动生成首页门户与论文索引")
  console.log(`  目录: ${CONTENT_DIR}`)
  console.log("────────────────────────────────────────────")

  const mdFiles = walkMarkdown(CONTENT_DIR)
  const notes = mdFiles.map(parseNote)

  const paperNotes = notes.filter(
    (n) => !n.draft && n.base.toLowerCase() !== "index" && (Boolean(n.paperFile) || n.topDir === "小论文"),
  )

  writeIfChanged(PAPERS_INDEX_OUT, buildPapersIndex(paperNotes), "content/小论文/index.md")
  writeIfChanged(INDEX_OUT, buildHomeIndex(notes), "content/index.md")
  console.log("")
}

main()
