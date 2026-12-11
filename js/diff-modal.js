/**
 * Diff Modal Component with Interactive Line-by-Line Merging & Full IDE Code Editor
 * Features CodeMirror with JavaScript syntax highlighting, indentation, auto-closing brackets,
 * and seamless transitions back to the side-by-side diff & merge view.
 */

import { DiffEngine } from "./diff-engine.js";
import { JsHighlighter } from "./js-highlighter.js";
import { JsBeautifier } from "./js-beautifier.js";
import { JsonEngine } from "./json-engine.js";
import { Validator } from "./validator.js";
import { monacoManager } from "./monaco-manager.js";

const FULL_JSON_KEY = "__FULL_JSON__";

export class DiffModal {
  constructor(options = {}) {
    this.container = null;
    this.isOpen = false;
    this.diffMode = "bundle"; // 'bundle' or 'template'
    this.activeScriptKey = FULL_JSON_KEY;
    this.activeBlockIndex = 0;
    this.viewMode = "split"; // 'split', 'unified', 'edit'
    this.editorSubMode = "js"; // 'js' or 'json'
    this.ignoreWhitespace = false;
    this.collapseUnchanged = true;
    this.searchQuery = "";
    this.searchMatches = [];
    this.searchMatchIdx = -1;
    this.expandedRanges = new Set();
    this.currentHunkIndex = 0;

    // Template widget comparison state
    this.leftWidgets = [];
    this.rightWidgets = [];
    this.widgetEntries = [];
    this.widgetFilterMode = "nonempty"; // 'nonempty', 'diff', 'all'
    this.widgetSearch = "";

    // Working state for both sides (allows merging into Old or New)
    this.hasLeftInput = false;
    this.hasRightInput = false;
    this.leftTitleLabel = null;
    this.rightTitleLabel = null;
    this.leftFullJsonText = "";
    this.rightFullJsonText = "";
    this.fullJsonModified = false;
    this.leftIndent = 2;
    this.rightIndent = 2;
    this.leftBlocks = [];
    this.rightBlocks = [];
    this.modifiedLeftScripts = new Map();  // scriptKey/widgetId -> editedReadableText (Old)
    this.modifiedRightScripts = new Map(); // scriptKey/widgetId -> editedReadableText (New)
    this.mergeHistory = []; // Undo stack
    this.cmModalInstance = null;
    this.modalMonacoInstance = null;
    this.currentEditorDiag = null;
    this.activeCmErrorLine = null;

    this.onApplyCallback = options.onApply || (() => {});
    this.onCloseCallback = options.onClose || (() => {});

    this.initDom();
  }

  initDom() {
    let modalEl = document.getElementById("diffModal");
    if (!modalEl) {
      modalEl = document.createElement("div");
      modalEl.id = "diffModal";
      modalEl.className = "modal-overlay hidden";
      modalEl.innerHTML = `
        <div class="modal-dialog">
          <!-- Modal Header -->
          <div class="modal-header">
            <div class="header-left">
              <div class="modal-title-group">
                <span class="modal-badge" id="modalModeBadge">Interactive Line-by-Line Merge</span>
                <h2 class="modal-title" id="modalTitle">Script Diff &amp; Merge Studio</h2>
              </div>
              <div class="block-selector-wrap" id="blockSelectorWrap">
                <label for="blockSelect">Location:</label>
                <select id="blockSelect" class="styled-select"></select>
              </div>
            </div>

            <!-- Script Tabs -->
            <div class="script-tabs-bar" id="scriptTabsBar">
              <!-- Dynamically populated: prescript, postscript, onSaveScript -->
            </div>

            <div class="header-right">
              <button class="btn-icon" id="btnToggleFullscreen" title="Toggle Fullscreen">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
              </button>
              <button class="btn-icon btn-close" id="btnCloseModal" title="Close Dialog (Esc)">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
              </button>
            </div>
          </div>

          <!-- Toolbar -->
          <div class="modal-toolbar">
            <div class="toolbar-left">
              <!-- View Mode Toggle -->
              <div class="segmented-control">
                <button class="seg-btn active" data-mode="split" id="btnModeSplit">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="12" y1="3" x2="12" y2="21"/></svg>
                  Side-by-Side Merge
                </button>
                <button class="seg-btn" data-mode="unified" id="btnModeUnified">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/></svg>
                  Unified Diff
                </button>
                <button class="seg-btn" data-mode="edit" id="btnModeEdit">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                  Live IDE Editor
                </button>
              </div>

              <!-- Line Merge Bulk Controls (Hidden in edit mode) -->
              <div class="bulk-merge-group" id="bulkMergeGroup">
                <button class="btn-merge-all" id="btnMergeAllToOld" title="Merge ALL remaining lines from New to Old version">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="11 17 6 12 11 7"/><polyline points="18 17 13 12 18 7"/></svg>
                  Merge All (New ➔ Old)
                </button>
                <button class="btn-tool" id="btnUndoMerge" title="Undo last line merge (Ctrl+Z)" disabled>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/></svg>
                  Undo
                </button>
              </div>

              <!-- Return to Diff Button (Visible only in edit mode) -->
              <div class="edit-return-group hidden" id="editReturnGroup">
                <button class="btn-return-diff-glow" id="btnToolbarReturnDiff">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                  <span>◀ Back to Diff &amp; Merge State</span>
                </button>
              </div>

              <!-- Hunk Navigation (Split/Unified mode) -->
              <div class="hunk-nav" id="hunkNavGroup">
                <button class="btn-nav" id="btnPrevHunk" title="Previous Change (Alt+Up)">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="18 15 12 9 6 15"/></svg>
                </button>
                <span class="hunk-status" id="hunkStatus">0 changes</span>
                <button class="btn-nav" id="btnNextHunk" title="Next Change (Alt+Down)">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="6 9 12 15 18 9"/></svg>
                </button>
              </div>

              <label class="toggle-label" id="lblIgnoreWs" title="Ignore differences in whitespace">
                <input type="checkbox" id="chkIgnoreWs">
                <span>Ignore Whitespace</span>
              </label>

              <label class="toggle-label" id="lblCollapseEqual" title="Collapse large identical code sections to focus on changes">
                <input type="checkbox" id="chkCollapseEqual" checked>
                <span>Changes Only Context</span>
              </label>

              <!-- In-Modal Diff Search -->
              <div class="modal-search-box" id="modalSearchBox">
                <input type="text" id="modalSearchInput" class="modal-search-input" placeholder="Find in diff (Cmd/Ctrl+F)..." autocomplete="off">
                <span class="modal-search-count" id="modalSearchCount"></span>
                <button class="btn-nav btn-search-step" id="btnModalSearchPrev" title="Previous match">▲</button>
                <button class="btn-nav btn-search-step" id="btnModalSearchNext" title="Next match">▼</button>
              </div>
            </div>

            <div class="toolbar-right">
              <button class="btn-tool" id="btnFormatJs" title="Format and indent readable JavaScript">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>
                Format JS
              </button>
              <button class="btn-tool" id="btnCopyCleanJs" title="Copy clean readable JS to clipboard">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                Copy Readable JS
              </button>
              <button class="btn-tool" id="btnResetScript" title="Reset both sides back to original JSON state">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>
                Reset Script
              </button>
            </div>
          </div>

          <!-- Main Layout: Optional Left Widget Sidebar + Diff / Editor Column -->
          <div class="modal-main-layout">
            <!-- Template Widget Navigator Sidebar -->
            <aside class="modal-widget-sidebar hidden" id="modalWidgetSidebar">
              <div class="widget-sidebar-header">
                <div class="widget-sidebar-title-row">
                  <span class="widget-sidebar-title" id="widgetSidebarTitle">🧩 Template Widgets</span>
                </div>
                <div class="widget-filter-pills">
                  <button class="widget-filter-btn active" data-wfilter="nonempty" title="Widgets containing JavaScript">JS Active</button>
                  <button class="widget-filter-btn" data-wfilter="diff" title="Only widgets with JS changes">Diffs</button>
                  <button class="widget-filter-btn" data-wfilter="all" title="Show all widgets including empty JS">All</button>
                </div>
                <input type="text" id="widgetSidebarSearch" class="widget-sidebar-search" placeholder="Search widget name / type..." autocomplete="off">
              </div>
              <div class="widget-sidebar-list" id="widgetSidebarList"></div>
            </aside>

            <!-- Primary Diff / Editor Column -->
            <div class="modal-diff-column">
              <!-- Active Widget Info Banner (shown in Template mode to clearly identify the widget being diffed) -->
              <div class="active-widget-banner hidden" id="activeWidgetBanner">
                <div class="active-widget-details" id="activeWidgetDetails"></div>
                <div class="active-widget-nav">
                  <button class="btn-tool btn-widget-nav" id="btnPrevWidget" title="Previous widget">◀ Prev Widget</button>
                  <span class="widget-pos-counter" id="widgetPosCounter">1 / 1</span>
                  <button class="btn-tool btn-widget-nav" id="btnNextWidget" title="Next widget">Next Widget ▶</button>
                </div>
              </div>

              <!-- Diff Body / Editor Container -->
              <div class="modal-body" id="modalDiffBody">
                <!-- Dynamically populated -->
              </div>
            </div>
          </div>

          <!-- Modal Footer -->
          <div class="modal-footer">
            <div class="footer-left">
              <span class="status-indicator" id="footerScriptPath">Path: $.clientscripts.prescript</span>
              <span class="footer-divider">•</span>
              <span class="status-stats" id="footerDiffStats">0 additions, 0 deletions</span>
              <span class="footer-divider">•</span>
              <span class="merge-completion-badge" id="mergeCompletionBadge">Pending</span>
            </div>
            <div class="footer-right">
              <button class="btn-secondary" id="btnCancelModal">Close</button>
              <button class="btn-action-apply" id="btnApplyOldJson" title="Save merged changes into Base (Old) JSON">
                Apply to Base (Old) JSON
              </button>
              <button class="btn-action-apply" id="btnApplyNewJson" title="Save merged changes into Target (New) JSON">
                Apply to Target (New) JSON
              </button>
              <button class="btn-primary" id="btnApplyBothAndClose" title="Save merged script to BOTH JSONs and exit">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                <span>Apply to Both JSONs &amp; Exit</span>
              </button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modalEl);
    }
    this.container = modalEl;
    this.bindEvents();
  }

  bindEvents() {
    const el = this.container;

    // Close buttons
    el.querySelector("#btnCloseModal").addEventListener("click", () => this.close());
    el.querySelector("#btnCancelModal").addEventListener("click", () => this.close());

    // Fullscreen toggle
    el.querySelector("#btnToggleFullscreen").addEventListener("click", () => {
      el.querySelector(".modal-dialog").classList.toggle("fullscreen");
      if (this.cmModalInstance) {
        setTimeout(() => this.cmModalInstance.refresh(), 100);
      }
    });

    // View mode toggle
    const modeBtns = el.querySelectorAll(".seg-btn");
    modeBtns.forEach(btn => {
      btn.addEventListener("click", () => {
        this.switchViewMode(btn.dataset.mode);
      });
    });

    // Toolbar return to diff button
    el.querySelector("#btnToolbarReturnDiff")?.addEventListener("click", () => {
      this.switchViewMode("split");
    });

    // In-modal diff search
    const searchInput = el.querySelector("#modalSearchInput");
    searchInput?.addEventListener("input", e => {
      this.searchQuery = e.target.value;
      this.applyDiffSearch(true);
    });
    searchInput?.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.stepDiffSearch(e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        e.stopPropagation();
        this.searchQuery = "";
        searchInput.value = "";
        this.applyDiffSearch(false);
      }
    });
    el.querySelector("#btnModalSearchPrev")?.addEventListener("click", () => this.stepDiffSearch(-1));
    el.querySelector("#btnModalSearchNext")?.addEventListener("click", () => this.stepDiffSearch(1));

    // Ignore whitespace
    el.querySelector("#chkIgnoreWs").addEventListener("change", e => {
      this.ignoreWhitespace = e.target.checked;
      this.expandedRanges.clear();
      this.renderCurrentScript();
    });

    // Collapse large unchanged runs
    el.querySelector("#chkCollapseEqual")?.addEventListener("change", e => {
      this.collapseUnchanged = e.target.checked;
      this.expandedRanges.clear();
      this.renderCurrentScript();
    });

    // Bulk Merge All to Old
    el.querySelector("#btnMergeAllToOld").addEventListener("click", () => this.mergeAllLines("to-left"));

    // Undo Merge
    el.querySelector("#btnUndoMerge").addEventListener("click", () => this.undoLastMerge());

    // Hunk navigation
    el.querySelector("#btnPrevHunk").addEventListener("click", () => this.jumpHunk(-1));
    el.querySelector("#btnNextHunk").addEventListener("click", () => this.jumpHunk(1));

    // Format JS / JSON
    el.querySelector("#btnFormatJs").addEventListener("click", () => this.formatCurrentScript());

    // Copy clean JS / JSON
    el.querySelector("#btnCopyCleanJs").addEventListener("click", () => this.copyCleanJs());

    // Reset script
    el.querySelector("#btnResetScript").addEventListener("click", () => this.resetCurrentScript());

    // Apply to Base (Old) JSON
    el.querySelector("#btnApplyOldJson").addEventListener("click", () => {
      if (this.applyMergedChanges("old") !== false) this.close();
    });

    // Apply to Target (New) JSON
    el.querySelector("#btnApplyNewJson").addEventListener("click", () => {
      if (this.applyMergedChanges("new") !== false) this.close();
    });

    // Apply to Both JSONs & Exit
    el.querySelector("#btnApplyBothAndClose").addEventListener("click", () => {
      if (this.applyMergedChanges("both") !== false) this.close();
    });

    // Template Widget Sidebar Controls
    el.querySelector("#widgetSidebarSearch")?.addEventListener("input", e => {
      this.widgetSearch = e.target.value;
      this.renderWidgetSidebar();
    });
    el.querySelectorAll(".widget-filter-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        el.querySelectorAll(".widget-filter-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        this.widgetFilterMode = btn.dataset.wfilter;
        this.renderWidgetSidebar();
      });
    });
    el.querySelector("#btnPrevWidget")?.addEventListener("click", () => this.stepWidget(-1));
    el.querySelector("#btnNextWidget")?.addEventListener("click", () => this.stepWidget(1));

    // Keyboard shortcuts
    document.addEventListener("keydown", e => {
      if (!this.isOpen) return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        if (this.viewMode !== "edit") {
          e.preventDefault();
          const input = this.container.querySelector("#modalSearchInput");
          if (input) {
            input.focus();
            input.select();
          }
        }
      } else if (e.key === "Escape") {
        this.close();
      } else if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        this.jumpHunk(1);
      } else if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        this.jumpHunk(-1);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "z" && !e.shiftKey) {
        if (this.viewMode !== "edit" && this.mergeHistory.length > 0) {
          e.preventDefault();
          this.undoLastMerge();
        }
      }
    });
  }

  disposeActiveEditors() {
    if (this.modalMonacoInstance) {
      try {
        this.modalMonacoInstance.dispose();
      } catch (e) {}
      this.modalMonacoInstance = null;
    }
    if (this.cmModalInstance) {
      this.cmModalInstance = null;
    }
  }

  switchViewMode(mode) {
    this.disposeActiveEditors();
    this.viewMode = mode;
    const modeBtns = this.container.querySelectorAll(".seg-btn");
    modeBtns.forEach(b => b.classList.toggle("active", b.dataset.mode === mode));

    // Toggle toolbar button groups based on mode
    const isEdit = mode === "edit";
    this.container.querySelector("#bulkMergeGroup")?.classList.toggle("hidden", isEdit);
    this.container.querySelector("#hunkNavGroup")?.classList.toggle("hidden", isEdit);
    this.container.querySelector("#lblIgnoreWs")?.classList.toggle("hidden", isEdit);
    this.container.querySelector("#lblCollapseEqual")?.classList.toggle("hidden", isEdit);
    this.container.querySelector("#modalSearchBox")?.classList.toggle("hidden", isEdit);
    this.container.querySelector("#editReturnGroup")?.classList.toggle("hidden", !isEdit);

    if (isEdit) {
      this.editorSubMode = this.activeScriptKey === FULL_JSON_KEY ? "json" : "js";
    } else {
      this.renderScriptTabs();
      this.renderWidgetSidebar();
    }

    this.renderCurrentScript();
  }

  open(leftJsonObj, rightJsonObj, options = {}) {
    this.disposeActiveEditors();

    this.leftJsonObj = leftJsonObj;
    this.rightJsonObj = rightJsonObj;
    this.diffMode = options.diffMode === "template" ? "template" : "bundle";
    this.hasLeftInput = options.hasLeft !== undefined ? options.hasLeft : Boolean(leftJsonObj);
    this.hasRightInput = options.hasRight !== undefined ? options.hasRight : Boolean(rightJsonObj);
    this.singleSideMode =
      options.singleSideMode ||
      (this.hasLeftInput && !this.hasRightInput ? "left" : !this.hasLeftInput && this.hasRightInput ? "right" : null);
    this.leftTitleLabel = options.leftTitle || null;
    this.rightTitleLabel = options.rightTitle || null;
    this.applyTargetOverride = options.applyTargetOverride || null;
    this.lineEndingPreference = options.lineEndingPreference || "preserve";

    this.leftIndent = options.leftRawText ? JsonEngine.detectIndentation(options.leftRawText) : 2;
    this.rightIndent = options.rightRawText ? JsonEngine.detectIndentation(options.rightRawText) : 2;

    this.initialLeftFullJsonText =
      options.leftRawText !== undefined
        ? options.leftRawText
        : leftJsonObj
        ? JSON.stringify(leftJsonObj, null, this.leftIndent || 2)
        : "";
    this.initialRightFullJsonText =
      options.rightRawText !== undefined
        ? options.rightRawText
        : rightJsonObj
        ? JSON.stringify(rightJsonObj, null, this.rightIndent || 2)
        : "";

    this.leftFullJsonText = this.initialLeftFullJsonText;
    this.rightFullJsonText = this.initialRightFullJsonText;
    this.fullJsonModified = false;

    this.leftBlocks = leftJsonObj ? JsonEngine.findAllClientScripts(leftJsonObj) : [];
    this.rightBlocks = rightJsonObj ? JsonEngine.findAllClientScripts(rightJsonObj) : [];
    this.leftWidgets = leftJsonObj ? JsonEngine.findAllTemplateWidgets(leftJsonObj) : [];
    this.rightWidgets = rightJsonObj ? JsonEngine.findAllTemplateWidgets(rightJsonObj) : [];
    this.widgetEntries = this.buildWidgetEntries(this.leftWidgets, this.rightWidgets);
    this.widgetFilterMode = "nonempty";
    this.widgetSearch = "";

    const wSearchEl = this.container.querySelector("#widgetSidebarSearch");
    if (wSearchEl) wSearchEl.value = "";
    this.container.querySelectorAll(".widget-filter-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.wfilter === "nonempty");
    });

    this.activeBlockIndex = 0;

    if (this.diffMode === "template") {
      const preferred = options.preferredScript;
      const nonEmptyWidgets = this.widgetEntries.filter(
        w => w.leftWidget?.hasScriptContent || w.rightWidget?.hasScriptContent
      );
      if (preferred && (preferred === FULL_JSON_KEY || this.widgetEntries.some(w => w.id === preferred))) {
        this.activeScriptKey = preferred;
        // If user clicked an empty widget directly, switch filter to 'all' so it is visible in sidebar
        const chosen = this.widgetEntries.find(w => w.id === preferred);
        if (chosen && !chosen.leftWidget?.hasScriptContent && !chosen.rightWidget?.hasScriptContent) {
          this.widgetFilterMode = "all";
          this.container.querySelectorAll(".widget-filter-btn").forEach(b => {
            b.classList.toggle("active", b.dataset.wfilter === "all");
          });
        }
      } else {
        const firstDiff = nonEmptyWidgets.find(w => (w.leftWidget?.readable || "") !== (w.rightWidget?.readable || ""));
        this.activeScriptKey = firstDiff?.id || nonEmptyWidgets[0]?.id || this.widgetEntries[0]?.id || FULL_JSON_KEY;
      }
    } else {
      const hasScripts = this.leftBlocks.length > 0 || this.rightBlocks.length > 0;
      this.activeScriptKey = options.preferredScript || (hasScripts ? "prescript" : FULL_JSON_KEY);
      if (this.activeScriptKey !== FULL_JSON_KEY && !hasScripts) {
        this.activeScriptKey = FULL_JSON_KEY;
      }
    }

    const modeBadge = this.container.querySelector("#modalModeBadge");
    if (modeBadge) {
      modeBadge.textContent = this.diffMode === "template" ? "Template Widget-Wise Diff" : "Interactive Line-by-Line Merge";
    }

    this.modifiedLeftScripts.clear();
    this.modifiedRightScripts.clear();
    this.mergeHistory = [];
    this.expandedRanges.clear();
    this.searchQuery = "";
    const searchInput = this.container.querySelector("#modalSearchInput");
    if (searchInput) searchInput.value = "";
    const searchCount = this.container.querySelector("#modalSearchCount");
    if (searchCount) searchCount.textContent = "";

    this.updateFooterButtons();
    this.renderBlockSelector();
    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.switchViewMode(options.viewMode || "split");

    this.container.classList.remove("hidden");
    this.isOpen = true;
    document.body.classList.add("modal-open");
  }

  buildWidgetEntries(leftWidgets, rightWidgets) {
    const entries = [];
    const leftMap = new Map(leftWidgets.map(w => [w.id, w]));
    const matchedLeft = new Set();

    for (const rw of rightWidgets) {
      const lw = leftMap.get(rw.id) || null;
      if (lw) matchedLeft.add(lw.id);
      entries.push({
        id: rw.id,
        leftWidget: lw,
        rightWidget: rw,
        widgetName: rw.widgetName,
        widgetLabel: rw.widgetLabel,
        widgetType: rw.widgetType,
        leftType: lw?.widgetType || null,
        rightType: rw.widgetType,
        tabLabel: rw.tabLabel || lw?.tabLabel || "",
        templateName: rw.templateName || lw?.templateName || "",
        presence: lw ? "both" : "right-only"
      });
    }

    for (const lw of leftWidgets) {
      if (matchedLeft.has(lw.id)) continue;
      entries.push({
        id: lw.id,
        leftWidget: lw,
        rightWidget: null,
        widgetName: lw.widgetName,
        widgetLabel: lw.widgetLabel,
        widgetType: lw.widgetType,
        leftType: lw.widgetType,
        rightType: null,
        tabLabel: lw.tabLabel || "",
        templateName: lw.templateName || "",
        presence: "left-only"
      });
    }

    return entries;
  }

  getFilteredWidgetEntries() {
    const q = (this.widgetSearch || "").trim().toLowerCase();
    return this.widgetEntries.filter(entry => {
      const leftVal = this.modifiedLeftScripts.get(entry.id) ?? (entry.leftWidget?.readable || "");
      const rightVal = this.modifiedRightScripts.get(entry.id) ?? (entry.rightWidget?.readable || "");
      const hasContent = Boolean(leftVal.trim() || rightVal.trim());
      const isDiff = leftVal !== rightVal || entry.presence !== "both";

      if (this.widgetFilterMode === "nonempty" && !hasContent && !isDiff) return false;
      if (this.widgetFilterMode === "diff" && !isDiff) return false;

      if (q) {
        const hay = `${entry.widgetLabel} ${entry.widgetName} ${entry.widgetType} ${entry.tabLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  renderWidgetSidebar() {
    const sidebar = this.container.querySelector("#modalWidgetSidebar");
    const listEl = this.container.querySelector("#widgetSidebarList");
    const titleEl = this.container.querySelector("#widgetSidebarTitle");
    if (!sidebar || !listEl) return;

    if (this.diffMode !== "template") {
      sidebar.classList.add("hidden");
      return;
    }

    sidebar.classList.remove("hidden");
    const tplName = this.widgetEntries[0]?.templateName;
    if (titleEl) {
      titleEl.textContent = tplName ? `🧩 ${tplName}` : "🧩 Template Widgets";
    }

    const filtered = this.getFilteredWidgetEntries();
    let html = "";

    // Always put Full JSON entry at top of sidebar
    const fullIsDiff = this.leftFullJsonText !== this.rightFullJsonText;
    html += `
      <button class="widget-nav-item widget-nav-full ${this.activeScriptKey === FULL_JSON_KEY ? "active" : ""}" data-widget-id="${FULL_JSON_KEY}">
        <div class="widget-nav-top">
          <span class="widget-nav-label">📄 Full Template JSON</span>
          <span class="tab-badge ${fullIsDiff ? "badge-diff" : "badge-same"}">${fullIsDiff ? "Diff" : "Same"}</span>
        </div>
        <span class="widget-nav-meta">Entire JSON tree comparison</span>
      </button>
    `;

    if (filtered.length === 0) {
      html += `<div class="widget-nav-empty">No matching JS widgets</div>`;
    } else {
      for (const entry of filtered) {
        const leftVal = this.modifiedLeftScripts.get(entry.id) ?? (entry.leftWidget?.readable || "");
        const rightVal = this.modifiedRightScripts.get(entry.id) ?? (entry.rightWidget?.readable || "");
        const isDiff = leftVal !== rightVal || entry.presence !== "both";
        const isMod = this.modifiedLeftScripts.has(entry.id) || this.modifiedRightScripts.has(entry.id);

        let badgeClass = "badge-same";
        let badgeText = "Same";
        if (entry.presence === "right-only" && this.hasLeftInput && this.hasRightInput) {
          badgeClass = "badge-added";
          badgeText = "+Added";
        } else if (entry.presence === "left-only" && this.hasLeftInput && this.hasRightInput) {
          badgeClass = "badge-removed";
          badgeText = "-Removed";
        } else if (isDiff) {
          badgeClass = "badge-diff";
          badgeText = "Diff";
        } else if (isMod) {
          badgeClass = "badge-merged";
          badgeText = "✓ Merged";
        } else if (!leftVal.trim() && !rightVal.trim()) {
          badgeClass = "badge-empty";
          badgeText = "Empty";
        }

        html += `
          <button class="widget-nav-item ${entry.id === this.activeScriptKey ? "active" : ""}" data-widget-id="${this.escapeHtml(entry.id)}" title="${this.escapeHtml(entry.widgetLabel)} (${this.escapeHtml(entry.widgetName)}) — Type: ${this.escapeHtml(entry.widgetType)}">
            <div class="widget-nav-top">
              <span class="widget-nav-label">${this.escapeHtml(entry.widgetLabel)}</span>
              <span class="tab-badge ${badgeClass}">${badgeText}</span>
            </div>
            <div class="widget-nav-meta">
              <span class="widget-type-tag">${this.escapeHtml(entry.widgetType)}</span>
              <span class="widget-field-name">${this.escapeHtml(entry.widgetName)}</span>
            </div>
          </button>
        `;
      }
    }

    listEl.innerHTML = html;
    listEl.querySelectorAll(".widget-nav-item").forEach(btn => {
      btn.addEventListener("click", () => {
        const wid = btn.dataset.widgetId;
        if (!wid || wid === this.activeScriptKey) return;
        this.disposeActiveEditors();
        this.activeScriptKey = wid;
        this.expandedRanges.clear();
        if (this.viewMode === "edit") {
          this.editorSubMode = wid === FULL_JSON_KEY ? "json" : "js";
        }
        this.renderScriptTabs();
        this.renderWidgetSidebar();
        this.renderCurrentScript();
      });
    });

    listEl.querySelector(".widget-nav-item.active")?.scrollIntoView({ block: "nearest" });
  }

  stepWidget(dir = 1) {
    if (this.diffMode !== "template") return;
    const filtered = this.getFilteredWidgetEntries();
    if (!filtered.length) return;
    const ids = filtered.map(e => e.id);
    const curIdx = ids.indexOf(this.activeScriptKey);
    const nextIdx = curIdx === -1 ? 0 : (curIdx + dir + ids.length) % ids.length;
    this.disposeActiveEditors();
    this.activeScriptKey = ids[nextIdx];
    this.expandedRanges.clear();
    if (this.viewMode === "edit") {
      this.editorSubMode = "js";
    }
    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();
  }

  updateActiveWidgetBanner(diff, isFullJson, widgetEntry) {
    const banner = this.container.querySelector("#activeWidgetBanner");
    const detailsEl = this.container.querySelector("#activeWidgetDetails");
    const counterEl = this.container.querySelector("#widgetPosCounter");
    if (!banner || !detailsEl) return;

    if (this.diffMode !== "template") {
      banner.classList.add("hidden");
      return;
    }

    banner.classList.remove("hidden");

    if (isFullJson || !widgetEntry) {
      detailsEl.innerHTML = `
        <span class="awb-icon">📄</span>
        <span class="awb-title">Comparing Full Template JSON</span>
        <span class="awb-pill">${diff.stats.totalChanges === 0 ? "100% Identical" : `${diff.stats.totalChanges} changed lines`}</span>
      `;
      if (counterEl) counterEl.textContent = `Full JSON`;
      return;
    }

    const filtered = this.getFilteredWidgetEntries();
    const idx = filtered.findIndex(w => w.id === widgetEntry.id);
    if (counterEl) {
      counterEl.textContent = idx !== -1 ? `${idx + 1} / ${filtered.length}` : `${filtered.length} widgets`;
    }

    const typeDisplay =
      widgetEntry.leftType && widgetEntry.rightType && widgetEntry.leftType !== widgetEntry.rightType
        ? `${widgetEntry.leftType} ➔ ${widgetEntry.rightType}`
        : widgetEntry.widgetType;

    let presenceTag = "";
    if (this.hasLeftInput && this.hasRightInput) {
      if (widgetEntry.presence === "right-only") {
        presenceTag = `<span class="awb-badge awb-added">+ Added Widget in Target</span>`;
      } else if (widgetEntry.presence === "left-only") {
        presenceTag = `<span class="awb-badge awb-removed">- Removed Widget (Base only)</span>`;
      }
    }

    detailsEl.innerHTML = `
      <span class="awb-prefix">Diffing Widget:</span>
      <strong class="awb-title">${this.escapeHtml(widgetEntry.widgetLabel)}</strong>
      <code class="awb-field-code">${this.escapeHtml(widgetEntry.widgetName)}</code>
      <span class="awb-type-pill">widget: ${this.escapeHtml(typeDisplay)}</span>
      ${widgetEntry.tabLabel ? `<span class="awb-tab-pill">Tab: ${this.escapeHtml(widgetEntry.tabLabel)}</span>` : ""}
      ${presenceTag}
    `;
  }

  updateFooterButtons() {
    const btnOld = this.container.querySelector("#btnApplyOldJson");
    const btnNew = this.container.querySelector("#btnApplyNewJson");
    const btnBoth = this.container.querySelector("#btnApplyBothAndClose");
    if (!btnOld || !btnNew || !btnBoth) return;

    if (this.applyTargetOverride === "left") {
      btnOld.textContent = "💾 Apply Changes to Base (Original) JSON";
      btnOld.classList.remove("hidden");
      btnNew.classList.add("hidden");
      btnBoth.classList.add("hidden");
      return;
    }
    if (this.applyTargetOverride === "right") {
      btnNew.textContent = "💾 Apply Changes to Target JSON";
      btnNew.classList.remove("hidden");
      btnOld.classList.add("hidden");
      btnBoth.classList.add("hidden");
      return;
    }

    if (this.singleSideMode === "left") {
      btnOld.textContent = "💾 Apply Changes to Uploaded Base JSON";
      btnOld.classList.remove("hidden");
      btnNew.classList.add("hidden");
      btnBoth.classList.add("hidden");
    } else if (this.singleSideMode === "right") {
      btnOld.classList.add("hidden");
      btnNew.textContent = "💾 Apply Changes to Uploaded Target JSON";
      btnNew.classList.remove("hidden");
      btnBoth.classList.add("hidden");
    } else {
      btnOld.textContent = "Apply to Base (Old) JSON";
      btnNew.textContent = "Apply to Target (New) JSON";
      btnOld.classList.remove("hidden");
      btnNew.classList.remove("hidden");
      btnBoth.classList.remove("hidden");
    }
  }

  close() {
    this.disposeActiveEditors();
    this.container.classList.add("hidden");
    this.isOpen = false;
    document.body.classList.remove("modal-open");
    this.onCloseCallback();
  }

  renderBlockSelector() {
    const wrap = this.container.querySelector("#blockSelectorWrap");
    const select = this.container.querySelector("#blockSelect");
    select.innerHTML = "";

    const maxBlocks = Math.max(this.leftBlocks.length, this.rightBlocks.length);

    if (this.diffMode === "template" || maxBlocks <= 1) {
      wrap.style.display = "none";
      return;
    }

    wrap.style.display = "flex";
    for (let i = 0; i < maxBlocks; i++) {
      const pathLeft = this.leftBlocks[i]?.path || "";
      const pathRight = this.rightBlocks[i]?.path || "";
      const opt = document.createElement("option");
      opt.value = i;
      opt.textContent = `${i + 1}: ${pathRight || pathLeft}`;
      select.appendChild(opt);
    }

    select.value = this.activeBlockIndex;
    select.onchange = e => {
      this.activeBlockIndex = parseInt(e.target.value, 10);
      this.renderScriptTabs();
      this.renderCurrentScript();
    };
  }

  renderScriptTabs() {
    const tabsBar = this.container.querySelector("#scriptTabsBar");
    tabsBar.innerHTML = "";

    if (this.diffMode === "template") {
      // Full JSON tab + Active Widget indicator pill (primary widget list lives in #modalWidgetSidebar)
      const fullTab = document.createElement("button");
      const fullIsDiff = this.leftFullJsonText !== this.rightFullJsonText;
      fullTab.className = `script-tab script-tab-fulljson ${this.activeScriptKey === FULL_JSON_KEY ? "active" : ""}`;
      fullTab.dataset.script = FULL_JSON_KEY;
      fullTab.innerHTML = `
        <span class="tab-name">📄 Full Template JSON</span>
        <span class="tab-badge ${fullIsDiff ? "badge-diff" : "badge-same"}">${fullIsDiff ? "Diff" : "Same"}</span>
      `;
      fullTab.addEventListener("click", () => {
        if (this.activeScriptKey === FULL_JSON_KEY) return;
        this.disposeActiveEditors();
        this.activeScriptKey = FULL_JSON_KEY;
        this.expandedRanges.clear();
        if (this.viewMode === "edit") this.editorSubMode = "json";
        this.renderScriptTabs();
        this.renderWidgetSidebar();
        this.renderCurrentScript();
      });
      tabsBar.appendChild(fullTab);

      if (this.activeScriptKey !== FULL_JSON_KEY) {
        const entry = this.widgetEntries.find(w => w.id === this.activeScriptKey);
        if (entry) {
          const leftVal = this.modifiedLeftScripts.get(entry.id) ?? (entry.leftWidget?.readable || "");
          const rightVal = this.modifiedRightScripts.get(entry.id) ?? (entry.rightWidget?.readable || "");
          const isDiff = leftVal !== rightVal || entry.presence !== "both";
          const isMod = this.modifiedLeftScripts.has(entry.id) || this.modifiedRightScripts.has(entry.id);
          const badgeHtml = isDiff
            ? `<span class="tab-badge badge-diff">Diff</span>`
            : leftVal || rightVal
            ? `<span class="tab-badge ${isMod ? "badge-merged" : "badge-same"}">${isMod ? "✓ Merged" : "Same"}</span>`
            : `<span class="tab-badge badge-empty">Empty</span>`;

          const activePill = document.createElement("button");
          activePill.className = "script-tab active";
          activePill.innerHTML = `
            <span class="tab-name">🧩 ${this.escapeHtml(entry.widgetLabel)} (${this.escapeHtml(entry.widgetType)})</span>
            ${badgeHtml}
          `;
          tabsBar.appendChild(activePill);
        }
      }
      return;
    }

    const leftBlock = this.leftBlocks[this.activeBlockIndex] || this.leftBlocks[0];
    const rightBlock = this.rightBlocks[this.activeBlockIndex] || this.rightBlocks[0];

    const allKeys = new Set([
      ...Object.keys(leftBlock?.scripts || {}),
      ...Object.keys(rightBlock?.scripts || {})
    ]);

    // Only display tabs for scripts that actually exist in at least one block
    const existingKeys = Array.from(allKeys).filter(k => {
      const sL = leftBlock?.scripts?.[k];
      const sR = rightBlock?.scripts?.[k];
      return (sL && sL.exists) || (sR && sR.exists);
    });

    const displayKeys = [FULL_JSON_KEY, ...existingKeys];

    if (!displayKeys.includes(this.activeScriptKey)) {
      this.activeScriptKey = FULL_JSON_KEY;
    }

    displayKeys.forEach(scriptKey => {
      const isFull = scriptKey === FULL_JSON_KEY;
      const leftVal = isFull
        ? this.leftFullJsonText
        : this.modifiedLeftScripts.get(scriptKey) ?? (leftBlock?.scripts?.[scriptKey]?.readable || "");
      const rightVal = isFull
        ? this.rightFullJsonText
        : this.modifiedRightScripts.get(scriptKey) ?? (rightBlock?.scripts?.[scriptKey]?.readable || "");

      const isDiff = leftVal !== rightVal;
      const isModified = isFull
        ? this.fullJsonModified
        : this.modifiedLeftScripts.has(scriptKey) || this.modifiedRightScripts.has(scriptKey);

      const tab = document.createElement("button");
      tab.className = `script-tab ${isFull ? "script-tab-fulljson" : ""} ${scriptKey === this.activeScriptKey ? "active" : ""}`;
      tab.dataset.script = scriptKey;

      let badgeHtml = "";
      if (isDiff) {
        badgeHtml = `<span class="tab-badge badge-diff">Diff</span>`;
      } else if (leftVal || rightVal) {
        badgeHtml = isModified
          ? `<span class="tab-badge badge-merged">✓ Merged</span>`
          : `<span class="tab-badge badge-same">Same</span>`;
      } else {
        badgeHtml = `<span class="tab-badge badge-empty">Empty</span>`;
      }

      const labelText = isFull ? "📄 Full JSON" : scriptKey;
      tab.innerHTML = `
        <span class="tab-name">${this.escapeHtml(labelText)}</span>
        ${badgeHtml}
      `;

      tab.addEventListener("click", () => {
        if (this.activeScriptKey === scriptKey) return;
        this.disposeActiveEditors();
        this.activeScriptKey = scriptKey;
        this.expandedRanges.clear();
        if (this.viewMode === "edit") {
          this.editorSubMode = scriptKey === FULL_JSON_KEY ? "json" : "js";
        }
        this.renderScriptTabs();
        this.renderCurrentScript();
      });

      tabsBar.appendChild(tab);
    });
  }

  getCurrentScripts() {
    if (this.activeScriptKey === FULL_JSON_KEY) {
      return {
        isFullJson: true,
        isTemplateWidget: false,
        widgetEntry: null,
        leftText: this.leftFullJsonText || "",
        rightText: this.rightFullJsonText || "",
        hadCrLf: false,
        path: "$ (Full JSON Document)"
      };
    }

    if (this.diffMode === "template") {
      const entry = this.widgetEntries.find(w => w.id === this.activeScriptKey) || null;
      const leftText =
        this.modifiedLeftScripts.get(this.activeScriptKey) ??
        (entry?.leftWidget?.readable || "");
      const rightText =
        this.modifiedRightScripts.get(this.activeScriptKey) ??
        (entry?.rightWidget?.readable || "");
      const hadCrLf =
        entry?.rightWidget?.hasCrLf ??
        entry?.leftWidget?.hasCrLf ??
        true;
      const path = entry?.rightWidget?.path || entry?.leftWidget?.path || "$.desktopView.schema.tabs";

      return { isFullJson: false, isTemplateWidget: true, widgetEntry: entry, leftText, rightText, hadCrLf, path };
    }

    const leftBlock = this.leftBlocks[this.activeBlockIndex] || this.leftBlocks[0];
    const rightBlock = this.rightBlocks[this.activeBlockIndex] || this.rightBlocks[0];

    const leftText =
      this.modifiedLeftScripts.get(this.activeScriptKey) ??
      (leftBlock?.scripts?.[this.activeScriptKey]?.readable || "");

    const rightText =
      this.modifiedRightScripts.get(this.activeScriptKey) ??
      (rightBlock?.scripts?.[this.activeScriptKey]?.readable || "");

    const hadCrLf =
      rightBlock?.scripts?.[this.activeScriptKey]?.hasCrLf ??
      leftBlock?.scripts?.[this.activeScriptKey]?.hasCrLf ??
      true;

    const path = rightBlock?.path || leftBlock?.path || "$.clientscripts";

    return { isFullJson: false, isTemplateWidget: false, widgetEntry: null, leftText, rightText, hadCrLf, path };
  }

  renderCurrentScript() {
    const body = this.container.querySelector("#modalDiffBody");
    const { isFullJson, widgetEntry, leftText, rightText, hadCrLf, path } = this.getCurrentScripts();

    const diff = DiffEngine.computeDiff(leftText, rightText, {
      ignoreWhitespace: this.ignoreWhitespace
    });
    this.currentDiff = diff;
    this.currentHunkIndex = 0;

    this.updateActiveWidgetBanner(diff, isFullJson, widgetEntry);
    this.updateStatusInfo(diff, path, hadCrLf, isFullJson, widgetEntry);

    // Update toolbar button labels for Full JSON vs JS script
    const fmtBtn = this.container.querySelector("#btnFormatJs");
    const copyBtn = this.container.querySelector("#btnCopyCleanJs");
    if (fmtBtn) fmtBtn.title = isFullJson ? "Format JSON with 2-space indent" : "Format and indent readable JavaScript";
    if (copyBtn) {
      copyBtn.lastChild && (copyBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg> ${isFullJson ? "Copy JSON" : "Copy Readable JS"}`);
    }

    const btnUndo = this.container.querySelector("#btnUndoMerge");
    if (btnUndo) {
      btnUndo.disabled = this.mergeHistory.length === 0;
    }

    if (this.viewMode === "split") {
      this.renderSplitView(body, diff, leftText, rightText, isFullJson, widgetEntry);
    } else if (this.viewMode === "unified") {
      this.renderUnifiedView(body, diff, isFullJson);
    } else if (this.viewMode === "edit") {
      this.renderCodeMirrorEditor(body, leftText, rightText);
    }

    if (this.viewMode !== "edit" && this.searchQuery && this.searchQuery.trim()) {
      this.applyDiffSearch(false);
    }
  }

  updateStatusInfo(diff, path, hadCrLf, isFullJson = false, widgetEntry = null) {
    const hunkStatus = this.container.querySelector("#hunkStatus");
    const footerPath = this.container.querySelector("#footerScriptPath");
    const footerStats = this.container.querySelector("#footerDiffStats");
    const completionBadge = this.container.querySelector("#mergeCompletionBadge");

    const changes = diff.stats.totalChanges;
    if (changes === 0) {
      hunkStatus.textContent = "100% Identical";
      completionBadge.className = "merge-completion-badge badge-complete";
      completionBadge.textContent = "✓ Fully Merged (Both sides match)";
    } else {
      hunkStatus.textContent = `${changes} changed line${changes === 1 ? "" : "s"} left`;
      completionBadge.className = "merge-completion-badge badge-pending";
      completionBadge.textContent = `${changes} differences to merge`;
    }

    if (isFullJson) {
      footerPath.textContent = "Path: $ (Entire JSON Document)";
    } else if (widgetEntry) {
      footerPath.textContent = `Path: ${path} [${widgetEntry.widgetType}: ${widgetEntry.widgetName}]`;
    } else {
      footerPath.textContent = `Path: ${path}.${this.activeScriptKey}`;
    }
    footerStats.innerHTML = `<span class="diff-add">+${diff.stats.addedLines}</span> <span class="diff-del">-${diff.stats.deletedLines}</span> <span class="diff-mod">~${diff.stats.modifiedLines}</span>`;
  }

  /**
   * Collapses long identical sections (when enabled) so 5,000+ line JSON diffs stay crisp & instant
   */
  buildVisibleItems(alignedRows) {
    if (!this.collapseUnchanged || alignedRows.length <= 80) {
      return alignedRows.map((row, idx) => ({ kind: "row", row, idx }));
    }

    const contextRadius = 4;
    const total = alignedRows.length;
    const visible = new Uint8Array(total);
    let anyDiff = false;

    for (let i = 0; i < total; i++) {
      if (alignedRows[i].type !== "equal") {
        anyDiff = true;
        const start = Math.max(0, i - contextRadius);
        const end = Math.min(total - 1, i + contextRadius);
        for (let j = start; j <= end; j++) visible[j] = 1;
      }
    }

    // If completely identical, show top 40 lines + collapse rest so user sees content cleanly
    if (!anyDiff) {
      for (let i = 0; i < Math.min(40, total); i++) visible[i] = 1;
    }

    const items = [];
    let i = 0;
    while (i < total) {
      if (visible[i]) {
        items.push({ kind: "row", row: alignedRows[i], idx: i });
        i++;
      } else {
        const start = i;
        while (i < total && !visible[i]) i++;
        const end = i - 1;
        const count = end - start + 1;
        const rangeId = `${start}-${end}`;
        if (count < 10 || this.expandedRanges.has(rangeId)) {
          for (let j = start; j <= end; j++) {
            items.push({ kind: "row", row: alignedRows[j], idx: j });
          }
        } else {
          items.push({ kind: "collapsed", start, end, count, rangeId });
        }
      }
    }
    return items;
  }

  formatDiffCodeHtml(text = "", spans = null, spanMode = "modify") {
    if (spans && spans.length > 0 && text.length <= 2000) {
      return JsHighlighter.renderDiffSpans(spans, spanMode);
    }
    if (text.length > 2000) {
      // Avoid regex backtracking / sluggish DOM spans on massive single-line script strings
      return this.escapeHtml(text);
    }
    return JsHighlighter.highlightLine(text);
  }

  /**
   * Side-by-Side Split View with Line-by-Line Merging Controls
   */
  renderSplitView(container, diff, leftText, rightText, isFullJson = false, widgetEntry = null) {
    const jsValOpts = { allowUrlEncodedPlus: this.diffMode === "template" };
    const leftVal = isFullJson ? Validator.validateJson(leftText) : Validator.validateJs(leftText, jsValOpts);
    const rightVal = isFullJson ? Validator.validateJson(rightText) : Validator.validateJs(rightText, jsValOpts);
    const valLabel = isFullJson ? "JSON" : "JS";
    const defaultLeftTitle = isFullJson
      ? "Base / Original JSON"
      : widgetEntry
      ? `Base: ${widgetEntry.widgetLabel} (${widgetEntry.widgetName})`
      : "Old / Base JSON Script";
    const defaultRightTitle = isFullJson
      ? "Target / Modified JSON"
      : widgetEntry
      ? `Target: ${widgetEntry.widgetLabel} (${widgetEntry.widgetName})`
      : "New / Updated JSON Script";
    const leftPaneTitle = this.leftTitleLabel || defaultLeftTitle;
    const rightPaneTitle = this.rightTitleLabel || defaultRightTitle;
    const items = this.buildVisibleItems(diff.alignedRows);

    container.innerHTML = `
      <div class="split-diff-container">
        <!-- Left Pane: Old (Base) -->
        <div class="diff-pane diff-pane-left">
          <div class="pane-header">
            <div class="pane-title-group">
              <span class="pane-title">${this.escapeHtml(leftPaneTitle)}</span>
              <span class="tag-role">Receiving Merged Lines</span>
              <span class="val-pill ${leftVal.valid ? "pill-valid" : "pill-error"}" title="${leftVal.valid ? `Valid ${valLabel} syntax` : this.escapeHtml(leftVal.fixSuggestion || leftVal.message)}">
                ${leftVal.valid ? `✓ Valid ${valLabel}` : `✖ ${valLabel} Error (L${leftVal.line})`}
              </span>
            </div>
            <span class="pane-lines">${diff.stats.leftTotal} lines</span>
          </div>
          <div class="diff-scroll" id="scrollLeft">
            <div class="diff-rows" id="rowsLeft">
              ${items
                .map(item => {
                  if (item.kind === "collapsed") {
                    return `<div class="diff-collapsed-row" data-range="${item.rangeId}" title="Click to expand hidden unchanged lines">
                      <button class="btn-expand-collapsed" data-range="${item.rangeId}">⋯ Show ${item.count} unchanged lines (L${item.start + 1}–L${item.end + 1})</button>
                    </div>`;
                  }
                  const { row, idx } = item;
                  const left = row.left;
                  if (left.isPad) {
                    return `<div class="diff-row row-pad" data-row="${idx}">
                      <div class="line-num pad"></div>
                      <div class="line-code pad">&nbsp;</div>
                    </div>`;
                  }
                  const rowClass = row.type === "delete" ? "row-del" : row.type === "modify" ? "row-mod" : "row-eq";
                  const codeHtml = this.formatDiffCodeHtml(left.text, row.type === "modify" ? left.spans : null, "modify");

                  return `<div class="diff-row ${rowClass}" data-row="${idx}">
                    <div class="line-num">${left.lineNum}</div>
                    <div class="line-code"><pre><code>${codeHtml}</code></pre></div>
                  </div>`;
                })
                .join("")}
            </div>
          </div>
        </div>

        <!-- Central Merge Gutter Column -->
        <div class="diff-merge-gutter">
          <div class="gutter-header">
            <span title="Click individual arrow on each changed line to merge it from New into Old">Merge Action</span>
          </div>
          <div class="diff-scroll gutter-scroll" id="scrollGutter">
            <div class="gutter-rows">
              ${items
                .map(item => {
                  if (item.kind === "collapsed") {
                    return `<div class="gutter-collapsed-row" data-range="${item.rangeId}">⋯</div>`;
                  }
                  const { row, idx } = item;
                  if (row.type === "equal") {
                    return `<div class="gutter-row gutter-eq" data-row="${idx}"></div>`;
                  }

                  let actionBtn = "";
                  if (row.type === "insert") {
                    actionBtn = `
                      <button class="btn-line-merge merge-add" data-row-idx="${idx}" title="Add this line into Old version">
                        <span class="merge-arrow">◀</span> Add line
                      </button>
                    `;
                  } else if (row.type === "modify") {
                    actionBtn = `
                      <button class="btn-line-merge merge-replace" data-row-idx="${idx}" title="Replace Old line with New line">
                        <span class="merge-arrow">◀</span> Use New
                      </button>
                    `;
                  } else if (row.type === "delete") {
                    actionBtn = `
                      <button class="btn-line-merge merge-del" data-row-idx="${idx}" title="Delete this line from Old version to match New">
                        <span class="merge-del-icon">✕</span> Remove
                      </button>
                    `;
                  }

                  return `<div class="gutter-row gutter-diff" data-row="${idx}">${actionBtn}</div>`;
                })
                .join("")}
            </div>
          </div>
        </div>

        <!-- Right Pane: New (Updated) -->
        <div class="diff-pane diff-pane-right">
          <div class="pane-header">
            <div class="pane-title-group">
              <span class="pane-title">${this.escapeHtml(rightPaneTitle)}</span>
              <span class="tag-role">Source of Changes</span>
              <span class="val-pill ${rightVal.valid ? "pill-valid" : "pill-error"}" title="${rightVal.valid ? `Valid ${valLabel} syntax` : this.escapeHtml(rightVal.fixSuggestion || rightVal.message)}">
                ${rightVal.valid ? `✓ Valid ${valLabel}` : `✖ ${valLabel} Error (L${rightVal.line})`}
              </span>
            </div>
            <div class="pane-actions">
              <span class="pane-lines">${diff.stats.rightTotal} lines</span>
              <button class="btn-micro" id="btnSwitchToEdit" title="Open in Full IDE Code Editor">✎ Open Code Editor</button>
            </div>
          </div>
          <div class="diff-scroll" id="scrollRight">
            <div class="diff-rows" id="rowsRight">
              ${items
                .map(item => {
                  if (item.kind === "collapsed") {
                    return `<div class="diff-collapsed-row" data-range="${item.rangeId}" title="Click to expand hidden unchanged lines">
                      <button class="btn-expand-collapsed" data-range="${item.rangeId}">⋯ Show ${item.count} unchanged lines</button>
                    </div>`;
                  }
                  const { row, idx } = item;
                  const right = row.right;
                  if (right.isPad) {
                    return `<div class="diff-row row-pad" data-row="${idx}">
                      <div class="line-num pad"></div>
                      <div class="line-code pad">&nbsp;</div>
                    </div>`;
                  }
                  const rowClass = row.type === "insert" ? "row-add" : row.type === "modify" ? "row-mod" : "row-eq";
                  const codeHtml = this.formatDiffCodeHtml(right.text, row.type === "modify" ? right.spans : null, "modify");

                  return `<div class="diff-row ${rowClass}" data-row="${idx}">
                    <div class="line-num">${right.lineNum}</div>
                    <div class="line-code"><pre><code>${codeHtml}</code></pre></div>
                  </div>`;
                })
                .join("")}
            </div>
          </div>
        </div>
      </div>
    `;

    this.syncScrollThreeWay("scrollLeft", "scrollGutter", "scrollRight");

    container.querySelectorAll(".btn-line-merge").forEach(btn => {
      btn.addEventListener("click", () => {
        const rowIdx = parseInt(btn.dataset.rowIdx, 10);
        this.mergeSingleLine(rowIdx, "to-left");
      });
    });

    container.querySelectorAll(".btn-expand-collapsed").forEach(btn => {
      btn.addEventListener("click", () => {
        const rangeId = btn.dataset.range;
        this.expandedRanges.add(rangeId);
        const scrollTop = container.querySelector("#scrollLeft")?.scrollTop || 0;
        this.renderCurrentScript();
        const scL = container.querySelector("#scrollLeft");
        const scG = container.querySelector("#scrollGutter");
        const scR = container.querySelector("#scrollRight");
        if (scL) scL.scrollTop = scrollTop;
        if (scG) scG.scrollTop = scrollTop;
        if (scR) scR.scrollTop = scrollTop;
      });
    });

    container.querySelector("#btnSwitchToEdit")?.addEventListener("click", () => {
      this.switchViewMode("edit");
    });
  }

  mergeSingleLine(rowIdx, direction = "to-left") {
    if (!this.currentDiff || !this.currentDiff.alignedRows[rowIdx]) return;

    const row = this.currentDiff.alignedRows[rowIdx];
    if (row.type === "equal") return;

    const { isFullJson, leftText, rightText } = this.getCurrentScripts();

    this.mergeHistory.push({
      scriptKey: this.activeScriptKey,
      leftText,
      rightText
    });

    const merged = DiffEngine.mergeLine(leftText, rightText, row, direction);

    if (isFullJson) {
      this.leftFullJsonText = merged.textLeft;
      this.rightFullJsonText = merged.textRight;
      this.fullJsonModified = true;
      this.syncParsedObjectsFromFullJson();
    } else {
      this.modifiedLeftScripts.set(this.activeScriptKey, merged.textLeft);
      this.modifiedRightScripts.set(this.activeScriptKey, merged.textRight);
    }

    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();

    const desc =
      row.type === "insert"
        ? `Added line "${this.truncate(row.right.text, 35)}"`
        : row.type === "modify"
        ? `Updated line with "${this.truncate(row.right.text, 35)}"`
        : `Removed deleted line`;

    this.showToast(`✓ Merged: ${desc}`);
  }

  mergeAllLines(direction = "to-left") {
    const { isFullJson, leftText, rightText } = this.getCurrentScripts();
    if (leftText === rightText) {
      this.showToast("Both sides are already 100% identical!");
      return;
    }

    this.mergeHistory.push({
      scriptKey: this.activeScriptKey,
      leftText,
      rightText
    });

    const merged = DiffEngine.mergeAll(leftText, rightText, direction);

    if (isFullJson) {
      this.leftFullJsonText = merged.textLeft;
      this.rightFullJsonText = merged.textRight;
      this.fullJsonModified = true;
      this.syncParsedObjectsFromFullJson();
    } else {
      this.modifiedLeftScripts.set(this.activeScriptKey, merged.textLeft);
      this.modifiedRightScripts.set(this.activeScriptKey, merged.textRight);
    }

    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();

    this.showToast("🎉 Merged ALL changed lines into Old version!");
  }

  undoLastMerge() {
    if (this.mergeHistory.length === 0) return;

    const lastState = this.mergeHistory.pop();
    if (lastState.scriptKey === FULL_JSON_KEY) {
      this.leftFullJsonText = lastState.leftText;
      this.rightFullJsonText = lastState.rightText;
      this.syncParsedObjectsFromFullJson();
    } else {
      this.modifiedLeftScripts.set(lastState.scriptKey, lastState.leftText);
      this.modifiedRightScripts.set(lastState.scriptKey, lastState.rightText);
    }

    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();

    this.showToast("↺ Undid last merge step");
  }

  resetCurrentScript() {
    if (this.activeScriptKey === FULL_JSON_KEY) {
      this.leftFullJsonText = this.initialLeftFullJsonText;
      this.rightFullJsonText = this.initialRightFullJsonText;
      this.fullJsonModified = false;
      this.syncParsedObjectsFromFullJson();
    } else {
      this.modifiedLeftScripts.delete(this.activeScriptKey);
      this.modifiedRightScripts.delete(this.activeScriptKey);
    }
    this.mergeHistory = [];
    this.expandedRanges.clear();

    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();

    let label = this.activeScriptKey === FULL_JSON_KEY ? "Full JSON" : this.activeScriptKey;
    if (this.diffMode === "template" && this.activeScriptKey !== FULL_JSON_KEY) {
      const entry = this.widgetEntries.find(w => w.id === this.activeScriptKey);
      if (entry) label = `${entry.widgetLabel} (${entry.widgetName})`;
    }
    this.showToast(`↺ Reset ${label} to initial JSON state`);
  }

  syncParsedObjectsFromFullJson() {
    try {
      this.leftJsonObj = JSON.parse(this.leftFullJsonText);
      this.leftBlocks = JsonEngine.findAllClientScripts(this.leftJsonObj);
      this.leftWidgets = JsonEngine.findAllTemplateWidgets(this.leftJsonObj);
    } catch (e) {}
    try {
      this.rightJsonObj = JSON.parse(this.rightFullJsonText);
      this.rightBlocks = JsonEngine.findAllClientScripts(this.rightJsonObj);
      this.rightWidgets = JsonEngine.findAllTemplateWidgets(this.rightJsonObj);
    } catch (e) {}
    this.widgetEntries = this.buildWidgetEntries(this.leftWidgets, this.rightWidgets);
  }

  renderUnifiedView(container, diff, isFullJson = false) {
    const items = this.buildVisibleItems(diff.alignedRows);
    container.innerHTML = `
      <div class="unified-diff-container">
        <div class="diff-scroll" id="scrollUnified">
          <div class="diff-rows unified-rows">
            ${items
              .map(item => {
                if (item.kind === "collapsed") {
                  return `<div class="diff-collapsed-row" data-range="${item.rangeId}">
                    <button class="btn-expand-collapsed" data-range="${item.rangeId}">⋯ Show ${item.count} unchanged lines (L${item.start + 1}–L${item.end + 1})</button>
                  </div>`;
                }
                const { row, idx } = item;
                if (row.type === "equal") {
                  return `<div class="diff-row row-eq" data-row="${idx}">
                    <div class="line-num">${row.left.lineNum}</div>
                    <div class="line-num">${row.right.lineNum}</div>
                    <div class="diff-sign"> </div>
                    <div class="line-code"><pre><code>${this.formatDiffCodeHtml(row.left.text)}</code></pre></div>
                  </div>`;
                }

                let html = "";
                if (row.type === "delete" || row.type === "modify") {
                  const leftCode = this.formatDiffCodeHtml(row.left.text, row.type === "modify" ? row.left.spans : null, "del");

                  html += `<div class="diff-row row-del" data-row="${idx}">
                    <div class="line-num">${row.left.lineNum}</div>
                    <div class="line-num"></div>
                    <div class="diff-sign">-</div>
                    <div class="line-code"><pre><code>${leftCode}</code></pre></div>
                  </div>`;
                }

                if (row.type === "insert" || row.type === "modify") {
                  const rightCode = this.formatDiffCodeHtml(row.right.text, row.type === "modify" ? row.right.spans : null, "ins");

                  html += `<div class="diff-row row-add" data-row="${idx}">
                    <div class="line-num"></div>
                    <div class="line-num">${row.right.lineNum}</div>
                    <div class="diff-sign">+</div>
                    <div class="line-code"><pre><code>${rightCode}</code></pre></div>
                  </div>`;
                }

                return html;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll(".btn-expand-collapsed").forEach(btn => {
      btn.addEventListener("click", () => {
        this.expandedRanges.add(btn.dataset.range);
        const scrollTop = container.querySelector("#scrollUnified")?.scrollTop || 0;
        this.renderCurrentScript();
        const sc = container.querySelector("#scrollUnified");
        if (sc) sc.scrollTop = scrollTop;
      });
    });
  }

  applyDiffSearch(scrollToFirst = true) {
    const countEl = this.container.querySelector("#modalSearchCount");
    const q = (this.searchQuery || "").trim().toLowerCase();
    this.container.querySelectorAll(".diff-row.row-search-hit").forEach(el => el.classList.remove("row-search-hit"));
    this.searchMatches = [];
    this.searchMatchIdx = -1;

    if (!q || !this.currentDiff) {
      if (countEl) countEl.textContent = "";
      return;
    }

    // Find all matching row indices in the full diff
    for (let i = 0; i < this.currentDiff.alignedRows.length; i++) {
      const r = this.currentDiff.alignedRows[i];
      const hayL = (r.left?.text || "").toLowerCase();
      const hayR = (r.right?.text || "").toLowerCase();
      if (hayL.includes(q) || hayR.includes(q)) {
        this.searchMatches.push(i);
      }
    }

    if (this.searchMatches.length === 0) {
      if (countEl) countEl.textContent = "0 found";
      return;
    }

    this.searchMatchIdx = 0;
    if (countEl) countEl.textContent = `1/${this.searchMatches.length}`;
    if (scrollToFirst) {
      this.revealSearchMatchRow(this.searchMatches[0]);
    } else {
      this.highlightVisibleSearchMatches();
    }
  }

  stepDiffSearch(dir = 1) {
    if (!this.searchMatches.length) {
      this.applyDiffSearch(true);
      return;
    }
    this.searchMatchIdx = (this.searchMatchIdx + dir + this.searchMatches.length) % this.searchMatches.length;
    const countEl = this.container.querySelector("#modalSearchCount");
    if (countEl) countEl.textContent = `${this.searchMatchIdx + 1}/${this.searchMatches.length}`;
    this.revealSearchMatchRow(this.searchMatches[this.searchMatchIdx]);
  }

  revealSearchMatchRow(rowIdx) {
    // Expand collapsed range containing rowIdx if needed
    let targetEl = this.container.querySelector(`.diff-row[data-row="${rowIdx}"]`);
    if (!targetEl && this.collapseUnchanged) {
      this.container.querySelectorAll(".diff-collapsed-row").forEach(ph => {
        const parts = (ph.dataset.range || "").split("-").map(Number);
        if (parts.length === 2 && rowIdx >= parts[0] && rowIdx <= parts[1]) {
          this.expandedRanges.add(ph.dataset.range);
        }
      });
      this.renderCurrentScript();
    }
    this.highlightVisibleSearchMatches();
    const els = this.container.querySelectorAll(`.diff-row[data-row="${rowIdx}"]`);
    if (els.length > 0) {
      els[0].scrollIntoView({ behavior: "smooth", block: "center" });
      els.forEach(el => el.classList.add("row-search-active"));
    }
  }

  highlightVisibleSearchMatches() {
    this.container.querySelectorAll(".diff-row.row-search-hit, .diff-row.row-search-active").forEach(el => {
      el.classList.remove("row-search-hit", "row-search-active");
    });
    for (const idx of this.searchMatches) {
      this.container.querySelectorAll(`.diff-row[data-row="${idx}"]`).forEach(el => {
        el.classList.add("row-search-hit");
      });
    }
  }

  /**
   * Real IDE CodeMirror/Monaco Editor View with Fold All, Unfold All, Search & Real-Time Diagnostics
   */
  renderCodeMirrorEditor(container, leftText, rightText) {
    this.disposeActiveEditors();

    const isFullTab = this.activeScriptKey === FULL_JSON_KEY;
    const hasAnyScripts = this.diffMode === "template"
      ? this.widgetEntries.length > 0
      : this.leftBlocks.length > 0 || this.rightBlocks.length > 0;
    if (isFullTab && this.editorSubMode === "js") {
      this.editorSubMode = "json";
    }
    const isJsMode = this.editorSubMode === "js" && !isFullTab;
    const editingLeftSide = this.singleSideMode === "left" || this.applyTargetOverride === "left";
    const initialCode = isJsMode
      ? editingLeftSide ? leftText : rightText
      : editingLeftSide ? this.leftFullJsonText : this.rightFullJsonText;

    let activeWidgetDisplay = this.activeScriptKey;
    if (this.diffMode === "template" && !isFullTab) {
      const entry = this.widgetEntries.find(w => w.id === this.activeScriptKey);
      if (entry) activeWidgetDisplay = `${entry.widgetLabel} (${entry.widgetName})`;
    }
    const scriptTabLabel = isFullTab
      ? hasAnyScripts
        ? this.diffMode === "template"
          ? "Widget JavaScript Editor"
          : "JavaScript Script Editor"
        : this.diffMode === "template"
        ? "No JS Widgets"
        : "No Clientscripts"
      : `JavaScript (${activeWidgetDisplay})`;
    const jsonTabLabel = this.diffMode === "template" ? "Full Template JSON Editor" : "Full JSON Bundle Editor";

    container.innerHTML = `
      <div class="live-ide-container">
        <!-- Editor Subnav with 'Back to Diff' and Mode Toggles -->
        <div class="editor-subnav">
          <div class="subnav-left">
            <button class="btn-return-diff" id="btnReturnToDiff">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
              <span>◀ Done Editing &bull; Back to Diff State</span>
            </button>
            <div class="editor-type-pills">
              ${hasAnyScripts ? `
              <button class="editor-type-btn ${isJsMode ? "active" : ""}" id="btnEditJsMode">
                ${this.escapeHtml(scriptTabLabel)}
              </button>` : ""}
              <button class="editor-type-btn ${!isJsMode ? "active" : ""}" id="btnEditJsonMode">
                ${this.escapeHtml(jsonTabLabel)}
              </button>
            </div>
            <div class="editor-val-badge val-ok" id="editorValBadge" title="Click to view syntax diagnostics">
              ✓ Valid ${isJsMode ? "JavaScript" : "JSON"}
            </div>
          </div>
          <div class="subnav-right">
            <span class="editor-cursor-pos" id="editorCursorPos">Ln 1, Col 1</span>
            <button class="btn-tool" id="btnModalIdeFoldAll" title="Fold all code blocks">Fold All</button>
            <button class="btn-tool" id="btnModalIdeUnfoldAll" title="Unfold all code blocks">Unfold All</button>
            <button class="btn-tool" id="btnModalIdeSearch" title="Find in editor (Cmd/Ctrl+F)">Search</button>
            <button class="btn-tool" id="btnFormatEditorCode" title="Auto-indent and format code">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/></svg>
              Auto-Format
            </button>
          </div>
        </div>

        <!-- Real-time Diagnostics Drawer -->
        <div class="editor-diagnostics-drawer hidden" id="editorDiagDrawer"></div>

        <!-- Editor Mount Area -->
        <div class="codemirror-mount" id="modalCodeMirrorMount"></div>

        <!-- Editor Bottom Status Bar -->
        <div class="editor-bottom-bar">
          <div class="editor-hint">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>
            <span><strong>IDE Editor</strong>: Syntax Checking, Code Folding, Search (<strong>Cmd/Ctrl+F</strong>), Rainbow Brackets &amp; Auto-Format.</span>
          </div>
          <button class="btn-done-review" id="btnBottomDoneReview">
            <span>✓ Done Editing ➔ Return to Diff</span>
          </button>
        </div>
      </div>
    `;

    const mountEl = container.querySelector("#modalCodeMirrorMount");

    // Live change sync & validation runner
    const runValidation = codeValue => {
      const val =
        codeValue !== undefined
          ? codeValue
          : this.modalMonacoInstance
          ? this.modalMonacoInstance.getValue()
          : this.cmModalInstance
          ? this.cmModalInstance.getValue()
          : "";

      if (this.editorSubMode === "js" && !isFullTab) {
        if (editingLeftSide) {
          this.modifiedLeftScripts.set(this.activeScriptKey, val);
        } else {
          this.modifiedRightScripts.set(this.activeScriptKey, val);
        }
        const diag = Validator.validateJs(val, { allowUrlEncodedPlus: this.diffMode === "template" });
        this.updateEditorDiagnostics(diag);
      } else {
        this.fullJsonModified = true;
        if (editingLeftSide) {
          this.leftFullJsonText = val;
        } else {
          this.rightFullJsonText = val;
        }
        try {
          const parsed = JSON.parse(val);
          if (editingLeftSide) {
            this.leftJsonObj = parsed;
            this.leftBlocks = JsonEngine.findAllClientScripts(parsed);
            this.leftWidgets = JsonEngine.findAllTemplateWidgets(parsed);
          } else {
            this.rightJsonObj = parsed;
            this.rightBlocks = JsonEngine.findAllClientScripts(parsed);
            this.rightWidgets = JsonEngine.findAllTemplateWidgets(parsed);
          }
          this.widgetEntries = this.buildWidgetEntries(this.leftWidgets, this.rightWidgets);
          this.renderWidgetSidebar();
        } catch (e) {}
        const diag = Validator.validateJson(val);
        this.updateEditorDiagnostics(diag);
      }
    };

    // 1. Primary: Initialize VS Code Monaco Editor if loaded
    if (monacoManager && monacoManager.isReady) {
      mountEl.innerHTML = "";
      this.cmModalInstance = null;

      this.modalMonacoInstance = monacoManager.create(mountEl, {
        value: initialCode,
        language: isJsMode ? "javascript" : "json",
        tabSize: isJsMode ? 4 : 2,
        minimap: true,
        onPaste: () => setTimeout(() => runValidation(), 20)
      });

      this.modalMonacoInstance.onDidChangeCursorPosition(e => {
        const posEl = container.querySelector("#editorCursorPos");
        if (posEl) posEl.textContent = `Ln ${e.position.lineNumber}, Col ${e.position.column}`;
      });

      let debounceTimer = null;
      this.modalMonacoInstance.onDidChangeModelContent(() => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => runValidation(), 120);
      });

      setTimeout(() => {
        this.modalMonacoInstance?.layout();
        runValidation();
      }, 60);
    }
    // 2. Fallback: Initialize CodeMirror if Monaco is not available
    else if (typeof CodeMirror !== "undefined") {
      this.modalMonacoInstance = null;
      const braceFold = CodeMirror.fold?.brace;
      this.cmModalInstance = CodeMirror(mountEl, {
        value: initialCode,
        mode: isJsMode ? "javascript" : { name: "javascript", json: true },
        theme: "material-darker",
        lineNumbers: true,
        matchBrackets: true,
        autoCloseBrackets: true,
        styleActiveLine: true,
        foldGutter: true,
        gutters: ["CodeMirror-linenumbers", "CodeMirror-foldgutter"],
        foldOptions: braceFold && !isJsMode ? { rangeFinder: braceFold } : undefined,
        extraKeys: {
          "Ctrl-Q": cm => cm.foldCode && cm.foldCode(cm.getCursor()),
          "Ctrl-F": "findPersistent",
          "Cmd-F": "findPersistent",
          "Ctrl-G": "jumpToLine",
          "Cmd-G": "jumpToLine"
        },
        indentUnit: isJsMode ? 4 : 2,
        tabSize: isJsMode ? 4 : 2,
        indentWithTabs: false,
        lineWrapping: false
      });

      this.cmModalInstance.on("cursorActivity", () => {
        const pos = this.cmModalInstance.getCursor();
        const posEl = container.querySelector("#editorCursorPos");
        if (posEl) posEl.textContent = `Ln ${pos.line + 1}, Col ${pos.ch + 1}`;
      });

      let debounceTimer = null;
      this.cmModalInstance.on("change", () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => runValidation(), 120);
      });

      setTimeout(() => {
        this.cmModalInstance?.refresh();
        runValidation();
      }, 60);
    } else {
      mountEl.innerHTML = `<textarea class="code-textarea" id="scriptTextarea" style="width:100%;height:100%;">${this.escapeHtml(initialCode)}</textarea>`;
      const ta = mountEl.querySelector("#scriptTextarea");
      ta.addEventListener("input", () => {
        runValidation(ta.value);
      });
    }

    // Modal IDE Fold All / Unfold All / Search buttons
    container.querySelector("#btnModalIdeFoldAll")?.addEventListener("click", () => {
      if (this.modalMonacoInstance) {
        monacoManager.runAction(this.modalMonacoInstance, "editor.foldAll");
      } else if (this.cmModalInstance && typeof CodeMirror !== "undefined" && CodeMirror.commands.foldAll) {
        CodeMirror.commands.foldAll(this.cmModalInstance);
      }
    });

    container.querySelector("#btnModalIdeUnfoldAll")?.addEventListener("click", () => {
      if (this.modalMonacoInstance) {
        monacoManager.runAction(this.modalMonacoInstance, "editor.unfoldAll");
      } else if (this.cmModalInstance && typeof CodeMirror !== "undefined" && CodeMirror.commands.unfoldAll) {
        CodeMirror.commands.unfoldAll(this.cmModalInstance);
      }
    });

    container.querySelector("#btnModalIdeSearch")?.addEventListener("click", () => {
      if (this.modalMonacoInstance) {
        monacoManager.runAction(this.modalMonacoInstance, "actions.find");
      } else if (this.cmModalInstance && typeof CodeMirror !== "undefined" && CodeMirror.commands.findPersistent) {
        // Note: do NOT call cm.focus() after findPersistent because dialog closes on blur!
        CodeMirror.commands.findPersistent(this.cmModalInstance);
      }
    });

    // Return to Diff actions with syntax check warning
    const returnToDiffHandler = () => {
      if (this.currentEditorDiag && !this.currentEditorDiag.valid) {
        const proceed = window.confirm(
          `⚠️ ${isJsMode ? "JavaScript" : "JSON"} Syntax Warning:\n` +
          `Your edited code contains a syntax error at Line ${this.currentEditorDiag.line || 1}, Col ${this.currentEditorDiag.column || 1}:\n` +
          `"${this.currentEditorDiag.message}"\n\n` +
          `Fix suggestion: ${this.currentEditorDiag.fixSuggestion || "Please fix syntax before committing."}\n\n` +
          `Do you want to proceed back to Diff state anyway?`
        );
        if (!proceed) {
          this.jumpToErrorInEditor(this.currentEditorDiag.line, this.currentEditorDiag.column);
          return;
        }
      }
      this.switchViewMode("split");
      this.showToast("Returned to Diff & Merge state with your edits!");
    };

    container.querySelector("#btnReturnToDiff")?.addEventListener("click", returnToDiffHandler);
    container.querySelector("#btnBottomDoneReview")?.addEventListener("click", returnToDiffHandler);

    // Switch between JS mode and JSON mode
    container.querySelector("#btnEditJsMode")?.addEventListener("click", () => {
      if (this.activeScriptKey === FULL_JSON_KEY) {
        if (this.diffMode === "template") {
          const nonEmpty = this.widgetEntries.filter(w => w.leftWidget?.hasScriptContent || w.rightWidget?.hasScriptContent);
          const pick = nonEmpty[0]?.id || this.widgetEntries[0]?.id;
          if (pick) this.activeScriptKey = pick;
        } else {
          const block = this.rightBlocks[0] || this.leftBlocks[0];
          const firstKey = block ? Object.keys(block.scripts).find(k => block.scripts[k].exists) : null;
          if (firstKey) this.activeScriptKey = firstKey;
        }
      }
      this.editorSubMode = "js";
      this.renderScriptTabs();
      this.renderWidgetSidebar();
      this.renderCurrentScript();
    });

    container.querySelector("#btnEditJsonMode")?.addEventListener("click", () => {
      if (this.editorSubMode !== "json") {
        this.editorSubMode = "json";
        this.renderCurrentScript();
      }
    });

    // Auto-Format within editor
    container.querySelector("#btnFormatEditorCode")?.addEventListener("click", () => {
      if (this.modalMonacoInstance) {
        if (this.editorSubMode === "json") {
          try {
            const formatted = JSON.stringify(JSON.parse(this.modalMonacoInstance.getValue()), null, 2);
            this.modalMonacoInstance.setValue(formatted);
            runValidation(formatted);
            this.showToast("⚡ Formatted JSON!");
            return;
          } catch (e) {}
        } else {
          const formatted = JsBeautifier.beautify(this.modalMonacoInstance.getValue(), 4);
          this.modalMonacoInstance.setValue(formatted);
          runValidation(formatted);
          this.showToast("⚡ Formatted JavaScript!");
          return;
        }
      }
      if (!this.cmModalInstance) return;
      const val = this.cmModalInstance.getValue();
      let formatted = val;
      if (this.editorSubMode === "js") {
        formatted = JsBeautifier.beautify(val, 4);
      } else {
        try {
          formatted = JSON.stringify(JSON.parse(val), null, 2);
        } catch (e) {}
      }
      this.cmModalInstance.setValue(formatted);
      runValidation(formatted);
      this.showToast("⚡ Formatted code in editor!");
    });
  }

  syncScrollThreeWay(idA, idB, idC) {
    const elA = this.container.querySelector(`#${idA}`);
    const elB = this.container.querySelector(`#${idB}`);
    const elC = this.container.querySelector(`#${idC}`);
    if (!elA || !elB || !elC) return;

    let isSyncing = false;
    const sync = source => {
      if (!isSyncing) {
        isSyncing = true;
        const top = source.scrollTop;
        if (source !== elA) elA.scrollTop = top;
        if (source !== elB) elB.scrollTop = top;
        if (source !== elC) elC.scrollTop = top;
        requestAnimationFrame(() => (isSyncing = false));
      }
    };

    elA.addEventListener("scroll", () => sync(elA));
    elB.addEventListener("scroll", () => sync(elB));
    elC.addEventListener("scroll", () => sync(elC));
  }

  jumpHunk(direction = 1) {
    if (!this.currentDiff || !this.currentDiff.hunks.length) return;

    this.currentHunkIndex += direction;
    if (this.currentHunkIndex >= this.currentDiff.hunks.length) {
      this.currentHunkIndex = 0;
    } else if (this.currentHunkIndex < 0) {
      this.currentHunkIndex = this.currentDiff.hunks.length - 1;
    }

    const hunk = this.currentDiff.hunks[this.currentHunkIndex];
    let targetRow = this.container.querySelector(`.diff-row[data-row="${hunk.startRow}"]`);
    if (!targetRow && this.collapseUnchanged) {
      this.container.querySelectorAll(".diff-collapsed-row").forEach(ph => {
        const parts = (ph.dataset.range || "").split("-").map(Number);
        if (parts.length === 2 && hunk.startRow >= parts[0] && hunk.startRow <= parts[1]) {
          this.expandedRanges.add(ph.dataset.range);
        }
      });
      this.renderCurrentScript();
      targetRow = this.container.querySelector(`.diff-row[data-row="${hunk.startRow}"]`);
    }

    if (targetRow) {
      targetRow.scrollIntoView({ behavior: "smooth", block: "center" });
      targetRow.classList.add("row-highlight-flash");
      setTimeout(() => targetRow.classList.remove("row-highlight-flash"), 1200);
    }

    const statusEl = this.container.querySelector("#hunkStatus");
    if (statusEl) {
      statusEl.textContent = `Hunk ${this.currentHunkIndex + 1} of ${this.currentDiff.hunks.length}`;
    }
  }

  formatCurrentScript() {
    const { isFullJson, leftText, rightText } = this.getCurrentScripts();
    if (isFullJson) {
      let formattedLeft = leftText;
      let formattedRight = rightText;
      try { formattedLeft = JSON.stringify(JSON.parse(leftText), null, 2); } catch (e) {}
      try { formattedRight = JSON.stringify(JSON.parse(rightText), null, 2); } catch (e) {}
      this.leftFullJsonText = formattedLeft;
      this.rightFullJsonText = formattedRight;
      this.fullJsonModified = true;
      this.syncParsedObjectsFromFullJson();
      this.renderScriptTabs();
      this.renderWidgetSidebar();
      this.renderCurrentScript();
      this.showToast(`✨ Formatted both ${this.diffMode === "template" ? "Template" : "JSON"} documents cleanly!`);
      return;
    }

    const formattedLeft = JsBeautifier.beautify(leftText, 4);
    const formattedRight = JsBeautifier.beautify(rightText, 4);

    this.modifiedLeftScripts.set(this.activeScriptKey, formattedLeft);
    this.modifiedRightScripts.set(this.activeScriptKey, formattedRight);

    this.renderScriptTabs();
    this.renderWidgetSidebar();
    this.renderCurrentScript();

    let fmtLabel = this.activeScriptKey;
    if (this.diffMode === "template") {
      const entry = this.widgetEntries.find(w => w.id === this.activeScriptKey);
      if (entry) fmtLabel = `${entry.widgetLabel} (${entry.widgetName})`;
    }
    this.showToast(`✨ Formatted ${fmtLabel} on both sides with clean 4-space indentation!`);
  }

  copyCleanJs() {
    const { isFullJson, widgetEntry, leftText, rightText } = this.getCurrentScripts();
    const toCopy = this.singleSideMode === "right" ? rightText : leftText;
    const copyLabel = widgetEntry ? `${widgetEntry.widgetLabel} (${widgetEntry.widgetName})` : this.activeScriptKey;
    navigator.clipboard.writeText(toCopy).then(() => {
      this.showToast(
        isFullJson ? "📋 Copied JSON document to clipboard!" : `📋 Copied merged readable ${copyLabel} to clipboard!`
      );
    });
  }

  applyMergedChanges(target = "both") {
    let baseObj = this.leftJsonObj;
    let targetObj = this.rightJsonObj;
    let baseRawText = null;
    let targetRawText = null;

    // 1. Handle Full JSON edits/merges first if Full JSON was directly modified
    if (this.fullJsonModified || this.activeScriptKey === FULL_JSON_KEY) {
      const leftSrc =
        (this.singleSideMode === "left" || this.applyTargetOverride === "left") &&
        this.leftFullJsonText === this.initialLeftFullJsonText &&
        this.rightFullJsonText !== this.initialRightFullJsonText
          ? this.rightFullJsonText
          : this.leftFullJsonText;

      if (target === "old" || target === "both") {
        const diagL = Validator.validateJson(leftSrc);
        if (!diagL.valid) {
          const proceed = window.confirm(
            `⚠️ Base JSON has a syntax error at Line ${diagL.line || 1}: "${diagL.message}". Apply raw text anyway?`
          );
          if (!proceed) return false;
          baseRawText = leftSrc;
        } else {
          baseObj = diagL.data;
          baseRawText = leftSrc;
        }
      }
      if (target === "new" || target === "both") {
        const diagR = Validator.validateJson(this.rightFullJsonText);
        if (!diagR.valid) {
          const proceed = window.confirm(
            `⚠️ Target JSON has a syntax error at Line ${diagR.line || 1}: "${diagR.message}". Apply raw text anyway?`
          );
          if (!proceed) return false;
          targetRawText = this.rightFullJsonText;
        } else {
          targetObj = diagR.data;
          targetRawText = this.rightFullJsonText;
        }
      }
    }

    // 2. Also apply any per-script / per-widget edits made in JS tabs
    const modifiedScriptKeys = new Set([
      ...this.modifiedLeftScripts.keys(),
      ...this.modifiedRightScripts.keys()
    ]);

    const skippedMissingWidgets = [];

    if (modifiedScriptKeys.size > 0) {
      if (this.diffMode === "template") {
        for (const widgetId of modifiedScriptKeys) {
          const entry = this.widgetEntries.find(w => w.id === widgetId);
          const widgetLabel = entry ? `${entry.widgetLabel} (${entry.widgetName})` : widgetId;
          const mergedCleanJs =
            this.singleSideMode === "right"
              ? this.modifiedRightScripts.get(widgetId) ?? this.modifiedLeftScripts.get(widgetId) ?? (entry?.rightWidget?.readable || "")
              : this.modifiedLeftScripts.get(widgetId) ?? this.modifiedRightScripts.get(widgetId) ?? (entry?.leftWidget?.readable || "");

          if (mergedCleanJs && mergedCleanJs.trim()) {
            const diag = Validator.validateJs(mergedCleanJs, { allowUrlEncodedPlus: true });
            if (!diag.valid) {
              const proceed = window.confirm(
                `⚠️ JavaScript Syntax Alert:\n` +
                `Widget '${widgetLabel}' contains a syntax error at Line ${diag.line || 1}, Col ${diag.column || 1} (${diag.errorTitle || "Syntax Error"}):\n` +
                `"${diag.message}"\n\n` +
                `How to fix: ${diag.fixSuggestion || "Correct the syntax at the highlighted line."}\n\n` +
                `Saving broken code may cause runtime failures in production. Do you want to apply anyway?`
              );
              if (!proceed) return false;
            }
          }

          if ((target === "old" || target === "both") && baseObj) {
            if (entry?.leftWidget) {
              const originalHadCrLf = entry.leftWidget.hasCrLf ?? true;
              const res = JsonEngine.updateWidgetScript(baseObj, entry.leftWidget.widgetPath || widgetId, mergedCleanJs, {
                lineEndingPreference: this.lineEndingPreference,
                indentation: this.leftIndent || 2,
                originalHadCrLf
              });
              baseObj = res.updatedObj;
              baseRawText = res.updatedJsonString;
            } else {
              skippedMissingWidgets.push(`${widgetLabel} (not in Base JSON)`);
            }
          }

          if ((target === "new" || target === "both") && targetObj) {
            if (entry?.rightWidget) {
              const originalHadCrLf = entry.rightWidget.hasCrLf ?? true;
              const res = JsonEngine.updateWidgetScript(targetObj, entry.rightWidget.widgetPath || widgetId, mergedCleanJs, {
                lineEndingPreference: this.lineEndingPreference,
                indentation: this.rightIndent || 2,
                originalHadCrLf
              });
              targetObj = res.updatedObj;
              targetRawText = res.updatedJsonString;
            } else {
              skippedMissingWidgets.push(`${widgetLabel} (not in Target JSON)`);
            }
          }
        }
      } else {
        const leftBlock = this.leftBlocks[this.activeBlockIndex] || this.leftBlocks[0];
        const rightBlock = this.rightBlocks[this.activeBlockIndex] || this.rightBlocks[0];

        for (const scriptKey of modifiedScriptKeys) {
          const mergedCleanJs =
            this.singleSideMode === "right"
              ? this.modifiedRightScripts.get(scriptKey) ?? this.modifiedLeftScripts.get(scriptKey) ?? (rightBlock?.scripts?.[scriptKey]?.readable || "")
              : this.modifiedLeftScripts.get(scriptKey) ?? this.modifiedRightScripts.get(scriptKey) ?? (leftBlock?.scripts?.[scriptKey]?.readable || "");

          if (mergedCleanJs && mergedCleanJs.trim()) {
            const diag = Validator.validateJs(mergedCleanJs);
            if (!diag.valid) {
              const proceed = window.confirm(
                `⚠️ JavaScript Syntax Alert:\n` +
                `Script '${scriptKey}' contains a syntax error at Line ${diag.line || 1}, Col ${diag.column || 1} (${diag.errorTitle || "Syntax Error"}):\n` +
                `"${diag.message}"\n\n` +
                `How to fix: ${diag.fixSuggestion || "Correct the syntax at the highlighted line."}\n\n` +
                `Saving broken code may cause runtime failures in production. Do you want to apply anyway?`
              );
              if (!proceed) return false;
            }
          }

          if ((target === "old" || target === "both") && baseObj && leftBlock) {
            const originalHadCrLf = leftBlock.scripts[scriptKey]?.hasCrLf ?? true;
            const res = JsonEngine.updateScript(baseObj, leftBlock.path, scriptKey, mergedCleanJs, {
              lineEndingPreference: this.lineEndingPreference,
              indentation: this.leftIndent || 2,
              originalHadCrLf
            });
            baseObj = res.updatedObj;
            baseRawText = res.updatedJsonString;
          }

          if ((target === "new" || target === "both") && targetObj && rightBlock) {
            const originalHadCrLf = rightBlock.scripts[scriptKey]?.hasCrLf ?? true;
            const res = JsonEngine.updateScript(targetObj, rightBlock.path, scriptKey, mergedCleanJs, {
              lineEndingPreference: this.lineEndingPreference,
              indentation: this.rightIndent || 2,
              originalHadCrLf
            });
            targetObj = res.updatedObj;
            targetRawText = res.updatedJsonString;
          }
        }
      }
    }

    this.onApplyCallback({
      baseObj: (target === "old" || target === "both") ? baseObj : null,
      targetObj: (target === "new" || target === "both") ? targetObj : null,
      baseRawText: (target === "old" || target === "both") ? baseRawText : null,
      targetRawText: (target === "new" || target === "both") ? targetRawText : null
    });

    const targetLabel = target === "both" ? "both Base & Target JSONs" : target === "old" ? "Base (Old) JSON" : "Target (New) JSON";
    if (skippedMissingWidgets.length > 0) {
      this.showToast(`💾 Applied to ${targetLabel}. Skipped missing widget(s): ${skippedMissingWidgets.slice(0, 2).join(", ")} (use Full JSON tab to add fields).`);
    } else {
      this.showToast(`💾 Applied changes to ${targetLabel}!`);
    }
    return true;
  }

  updateEditorDiagnostics(diag) {
    this.currentEditorDiag = diag;
    const badge = this.container.querySelector("#editorValBadge");
    const drawer = this.container.querySelector("#editorDiagDrawer");

    if (this.activeCmErrorLine !== null && this.cmModalInstance) {
      this.cmModalInstance.removeLineClass(this.activeCmErrorLine, "background", "cm-val-error-line");
      this.activeCmErrorLine = null;
    }

    // Synchronize VS Code Monaco error markers and minimap decorations
    if (this.modalMonacoInstance && typeof monaco !== "undefined" && monaco.editor) {
      const model = this.modalMonacoInstance.getModel();
      if (model) {
        if (diag.valid) {
          monaco.editor.setModelMarkers(model, "syntax-validator", []);
        } else {
          const errLine = Math.max(1, diag.line || 1);
          const errCol = Math.max(1, diag.column || 1);
          const lineContent = model.getLineContent(errLine) || "";
          monaco.editor.setModelMarkers(model, "syntax-validator", [
            {
              startLineNumber: errLine,
              startColumn: errCol,
              endLineNumber: errLine,
              endColumn: Math.max(errCol + 1, lineContent.length + 1),
              message: `${diag.errorTitle || "Syntax Error"}: ${diag.message}`,
              severity: monaco.MarkerSeverity.Error
            }
          ]);
        }
      }
    }

    if (!badge || !drawer) return;

    if (diag.valid) {
      badge.className = "editor-val-badge val-ok";
      const extraHint = diag.hasUrlEncodedPlus ? " • %2B OK" : "";
      badge.innerHTML = `✓ Valid ${this.editorSubMode === "js" ? "JavaScript" : "JSON"} (0 errors${extraHint})`;
      drawer.classList.add("hidden");
      drawer.innerHTML = "";
    } else {
      badge.className = "editor-val-badge val-err";
      badge.innerHTML = `✖ Line ${diag.line || 1}, Col ${diag.column || 1}: ${this.escapeHtml(diag.errorTitle || "Syntax Error")}`;

      const snippetHtml = diag.snippet
        ? `
        <div class="diag-drawer-snippet">
          ${diag.snippet.lines
            .map(
              l => `
            <div class="val-snippet-line ${l.isError ? "val-error-line" : ""}">
              <span class="val-line-no">${l.lineNum}</span>
              <span class="val-line-code">${this.escapeHtml(l.text)}</span>
            </div>
          `
            )
            .join("")}
          <div class="val-pointer-line">
            <span class="val-line-no"></span>
            <span class="val-pointer">${this.escapeHtml(diag.snippet.pointer)}--- Error here</span>
          </div>
        </div>
      `
        : "";

      drawer.innerHTML = `
        <div class="diag-drawer-header">
          <div class="diag-drawer-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>
            <span>${this.escapeHtml(diag.errorTitle || "Syntax Error")} (Line ${diag.line || 1}, Column ${diag.column || 1})</span>
          </div>
          <div class="diag-drawer-actions">
            <button class="btn-diag-jump" id="btnModalJumpError">
              Jump to Line ${diag.line || 1}
            </button>
          </div>
        </div>
        <div class="diag-drawer-content">
          ${snippetHtml}
          <div class="diag-drawer-advice">
            <div class="diag-advice-why">
              <strong>Why:</strong> ${this.escapeHtml(diag.explanation || diag.message)}
            </div>
            <div class="diag-advice-fix">
              <strong>How to fix:</strong> ${this.escapeHtml(diag.fixSuggestion || "Fix the syntax at the highlighted line.")}
            </div>
          </div>
        </div>
      `;

      drawer.classList.remove("hidden");

      // Highlight error line in CodeMirror
      if (this.cmModalInstance && diag.line) {
        this.activeCmErrorLine = diag.line - 1;
        this.cmModalInstance.addLineClass(this.activeCmErrorLine, "background", "cm-val-error-line");
      }

      // Jump button in drawer & badge click
      drawer.querySelector("#btnModalJumpError")?.addEventListener("click", () => {
        this.jumpToErrorInEditor(diag.line, diag.column);
      });
      badge.onclick = () => {
        this.jumpToErrorInEditor(diag.line, diag.column);
      };
    }
  }

  jumpToErrorInEditor(line = 1, col = 1) {
    if (this.modalMonacoInstance) {
      this.modalMonacoInstance.revealLineInCenter(line);
      this.modalMonacoInstance.setPosition({ lineNumber: line, column: col });
      this.modalMonacoInstance.focus();
      return;
    }
    if (this.cmModalInstance) {
      this.cmModalInstance.setCursor({ line: Math.max(0, line - 1), ch: Math.max(0, col - 1) });
      this.cmModalInstance.scrollIntoView({ line: Math.max(0, line - 1), ch: Math.max(0, col - 1) }, 100);
      this.cmModalInstance.focus();
    }
  }

  escapeHtml(str) {
    if (typeof str !== "string") return "";
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  truncate(str = "", maxLen = 35) {
    const trimmed = (str || "").trim();
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) + "…" : trimmed;
  }

  showToast(message) {
    let toast = document.getElementById("diffToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "diffToast";
      toast.className = "toast-message";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.classList.add("visible");
    setTimeout(() => toast.classList.remove("visible"), 3200);
  }
}

DiffModal.FULL_JSON_KEY = FULL_JSON_KEY;
