/**
 * JSON Engine for InoJson Script Compare & Diff
 * Handles JSON parsing, deep traversal to find clientscripts blocks,
 * accurate unescaping to readable JS, and re-serializing to production JSON.
 */

export const JsonEngine = {
  /**
   * Parse JSON string safely with precise error reporting
   */
  parse(jsonStr) {
    if (!jsonStr || !jsonStr.trim()) {
      return { ok: false, error: "Input is empty", data: null };
    }

    try {
      const data = JSON.parse(jsonStr);
      const indent = this.detectIndentation(jsonStr);
      const lineEnding = jsonStr.includes("\r\n") ? "\r\n" : "\n";
      return { ok: true, data, indent, lineEnding, error: null };
    } catch (err) {
      return {
        ok: false,
        error: this.formatParseError(err.message, jsonStr),
        data: null
      };
    }
  },

  /**
   * Detect JSON indentation (spaces count or tab)
   */
  detectIndentation(jsonStr) {
    const lines = jsonStr.split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(/^(\s+)\S/);
      if (match) {
        const indentStr = match[1];
        if (indentStr.startsWith("\t")) return "\t";
        return indentStr.length; // e.g. 2 or 4
      }
    }
    return 2; // default
  },

  /**
   * Formats a JSON parse error with approximate line & column
   */
  formatParseError(rawMessage, text) {
    const posMatch = rawMessage.match(/position\s+(\d+)/i);
    if (posMatch) {
      const pos = parseInt(posMatch[1], 10);
      const lines = text.slice(0, pos).split(/\r?\n/);
      const lineNum = lines.length;
      const colNum = lines[lines.length - 1].length + 1;
      return `Syntax Error at line ${lineNum}, column ${colNum}: ${rawMessage}`;
    }
    return rawMessage;
  },

  /**
   * Find all `clientscripts` blocks across the JSON hierarchy
   * Handles root, nested sections, steps, forms, or direct script objects
   */
  findAllClientScripts(rootObj, path = "$") {
    const results = [];
    if (!rootObj) return results;

    // If user pasted a single raw script string: e.g. "debugger;\r\nconsole.info..."
    if (typeof rootObj === "string" && (rootObj.includes("\n") || rootObj.includes(";") || rootObj.includes("function") || rootObj.includes("editor"))) {
      results.push(this.buildClientScriptEntry({ prescript: rootObj }, null, null, "$ (Single Script)"));
      return results;
    }

    if (typeof rootObj !== "object") return results;

    // Check if the current object IS a clientscripts object (e.g. if user pasted just the clientscripts block)
    const isDirectClientScripts =
      ("prescript" in rootObj || "postscript" in rootObj || "onSaveScript" in rootObj) &&
      !("clientscripts" in rootObj);

    if (isDirectClientScripts) {
      results.push(this.buildClientScriptEntry(rootObj, null, null, path));
      return results;
    }

    // Traverse recursively
    const search = (current, currentPath, parent, parentKey) => {
      if (!current || typeof current !== "object") return;

      if (current.clientscripts && typeof current.clientscripts === "object") {
        const csPath = currentPath === "$" ? "$.clientscripts" : `${currentPath}.clientscripts`;
        results.push(this.buildClientScriptEntry(current.clientscripts, current, "clientscripts", csPath));
      }

      if (Array.isArray(current)) {
        current.forEach((item, index) => {
          search(item, `${currentPath}[${index}]`, current, index);
        });
      } else {
        for (const [key, val] of Object.entries(current)) {
          if (key === "clientscripts") continue; // already processed above
          if (val && typeof val === "object") {
            search(val, `${currentPath}.${key}`, current, key);
          }
        }
      }
    };

    search(rootObj, path, null, null);
    return results;
  },

  /**
   * Helper to build a normalized clientscript description
   */
  buildClientScriptEntry(csObj, parent, key, path) {
    const knownKeys = ["prescript", "postscript", "onSaveScript"];
    const scripts = {};

    // Standard low-code scripts
    knownKeys.forEach(k => {
      if (typeof csObj[k] === "string") {
        scripts[k] = {
          name: k,
          exists: true,
          raw: csObj[k],
          hasCrLf: csObj[k].includes("\r\n"),
          readable: this.toReadableJs(csObj[k])
        };
      } else {
        scripts[k] = {
          name: k,
          exists: false,
          raw: "",
          hasCrLf: false,
          readable: ""
        };
      }
    });

    // Check for any extra custom script strings inside clientscripts
    Object.keys(csObj).forEach(k => {
      if (!knownKeys.includes(k) && typeof csObj[k] === "string" && (k.toLowerCase().includes("script") || csObj[k].includes("\n") || csObj[k].includes(";"))) {
        scripts[k] = {
          name: k,
          exists: true,
          raw: csObj[k],
          hasCrLf: csObj[k].includes("\r\n"),
          readable: this.toReadableJs(csObj[k]),
          isCustom: true
        };
      }
    });

    return {
      path,
      targetObj: csObj,
      parentObj: parent,
      parentKey: key,
      scripts
    };
  },

  /**
   * Convert an escaped JavaScript string from JSON into clean, readable JS
   * Normalizes line breaks to '\n' for consistent editor handling
   */
  toReadableJs(raw) {
    if (typeof raw !== "string") return "";

    let processed = raw;

    // Check if the input is a raw JSON-escaped string with literal backslash-r and backslash-n
    // (e.g. if the user pasted a raw string literal like "debugger;\r\nconsole.log...")
    if (processed.startsWith('"') && processed.endsWith('"')) {
      try {
        processed = JSON.parse(processed);
      } catch (e) {
        // Fallback manual unescape
      }
    }

    if (processed.includes("\\r\\n") || processed.includes("\\n")) {
      processed = processed
        .replace(/\\r\\n/g, "\n")
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }

    // Normalize CRLF to LF for editing
    return processed.replace(/\r\n/g, "\n");
  },

  /**
   * Convert clean readable JS back to production JSON format with specified line endings
   * @param {string} cleanJs - The readable JS code
   * @param {string} lineEndingPreference - 'crlf', 'lf', or 'preserve'
   * @param {boolean} originalHadCrLf - Whether original script had \r\n
   */
  toSerializedJs(cleanJs, lineEndingPreference = "preserve", originalHadCrLf = true) {
    if (typeof cleanJs !== "string") return "";

    // Normalize first to LF
    let normalized = cleanJs.replace(/\r\n/g, "\n");

    const useCrLf =
      lineEndingPreference === "crlf" ||
      (lineEndingPreference === "preserve" && originalHadCrLf);

    if (useCrLf) {
      // Convert LF to CRLF (\r\n)
      normalized = normalized.replace(/\n/g, "\r\n");
    }

    return normalized;
  },

  /**
   * Generates the raw JSON-escaped string representation:
   * e.g. "debugger;\r\nconsole.info(\"model====>\", model);\r\n..."
   */
  toRawEscapedString(cleanJs, useCrLf = true) {
    const serialized = this.toSerializedJs(cleanJs, useCrLf ? "crlf" : "lf", useCrLf);
    return JSON.stringify(serialized);
  },

  /**
   * Updates a specific script in the JSON bundle and produces the updated JSON string
   */
  updateScript(rootObj, csPath, scriptKey, newCleanJs, options = {}) {
    const {
      lineEndingPreference = "preserve",
      indentation = 2,
      originalHadCrLf = true
    } = options;

    const normalizedScript = this.toSerializedJs(
      newCleanJs,
      lineEndingPreference,
      originalHadCrLf
    );

    // Deep clone to not mutate base unpredictably
    const cloned = JSON.parse(JSON.stringify(rootObj));

    // Find the target block in the cloned tree
    const foundBlocks = this.findAllClientScripts(cloned);
    const targetBlock = foundBlocks.find(b => b.path === csPath) || foundBlocks[0];

    if (!targetBlock) {
      throw new Error(`Could not locate clientscripts at path ${csPath}`);
    }

    // Set updated script
    targetBlock.targetObj[scriptKey] = normalizedScript;

    // Serialize with matching indentation
    const indent = typeof indentation === "string" ? indentation : (indentation || 2);
    const updatedJsonString = JSON.stringify(cloned, null, indent);

    return {
      updatedObj: cloned,
      updatedJsonString
    };
  },

  /**
   * Detect whether a parsed JSON document is a Bundle (clientscripts), Template (widget javascript),
   * both, or plain JSON.
   */
  detectDocumentType(rootObj) {
    const bundleBlocks = this.findAllClientScripts(rootObj);
    const templateWidgets = this.findAllTemplateWidgets(rootObj);
    const hasBundle = bundleBlocks.length > 0;
    const hasTemplate = templateWidgets.length > 0;

    let type = "json";
    if (hasBundle && hasTemplate) type = "both";
    else if (hasTemplate) type = "template";
    else if (hasBundle) type = "bundle";

    return { type, hasBundle, hasTemplate, bundleBlocks, templateWidgets };
  },

  /**
   * Find all widget-level JavaScript entries inside a Form/Template JSON
   * (e.g. desktopView.schema.tabs[].fields[].javascript, nested fields/containers,
   * pasted tabs/fields arrays, or single widget objects).
   */
  findAllTemplateWidgets(rootObj, path = "$") {
    const results = [];
    if (!rootObj || typeof rootObj !== "object") return results;

    const seenObjects = new WeakSet();
    const keyCounts = new Map();
    const templateName = typeof rootObj.name === "string" ? rootObj.name : "";
    const templateId = rootObj.id !== undefined ? String(rootObj.id) : "";

    const registerWidget = (widgetObj, ctx) => {
      if (!widgetObj || typeof widgetObj !== "object" || seenObjects.has(widgetObj)) return;
      seenObjects.add(widgetObj);

      const hasJsProp = typeof widgetObj.javascript === "string";
      const hasJsFlag = widgetObj.isJavascript === true;
      if (!hasJsProp && !hasJsFlag) return;

      const widgetName = typeof widgetObj.name === "string" && widgetObj.name.trim() ? widgetObj.name.trim() : "(unnamed)";
      const widgetLabel =
        (typeof widgetObj.text === "string" && widgetObj.text.trim()) ||
        (typeof widgetObj.label === "string" && widgetObj.label.trim()) ||
        widgetName;
      const widgetType =
        (typeof widgetObj.widget === "string" && widgetObj.widget.trim()) || "widget";

      const baseIdParts = [];
      if (ctx.viewName && ctx.viewName !== "desktopView") baseIdParts.push(ctx.viewName);
      if (ctx.tabName) baseIdParts.push(ctx.tabName);
      baseIdParts.push(widgetName);
      const baseId = baseIdParts.join("::");
      const count = (keyCounts.get(baseId) || 0) + 1;
      keyCounts.set(baseId, count);
      const id = count > 1 ? `${baseId}#${count}` : baseId;

      const raw = typeof widgetObj.javascript === "string" ? widgetObj.javascript : "";
      const hasCrLf = raw.includes("\r\n");

      results.push({
        id,
        widgetName,
        widgetLabel,
        widgetType,
        tabName: ctx.tabName || "",
        tabLabel: ctx.tabLabel || ctx.tabName || "",
        viewName: ctx.viewName || "",
        templateName,
        templateId,
        widgetPath: ctx.currentPath,
        path: `${ctx.currentPath}.javascript`,
        isJavascript: Boolean(widgetObj.isJavascript),
        exists: hasJsProp,
        hasScriptContent: raw.trim().length > 0,
        raw,
        hasCrLf,
        readable: this.toReadableJs(raw),
        targetObj: widgetObj
      });
    };

    const traverse = (node, currentPath, ctx) => {
      if (!node || typeof node !== "object") return;

      if (Array.isArray(node)) {
        node.forEach((item, idx) => {
          traverse(item, `${currentPath}[${idx}]`, ctx);
        });
        return;
      }

      // Check if this object itself is a widget/field descriptor
      const looksLikeWidget =
        typeof node.widget === "string" ||
        (typeof node.name === "string" && ("javascript" in node || node.isJavascript === true) && !Array.isArray(node.fields) && !Array.isArray(node.tabs));

      if (looksLikeWidget) {
        registerWidget(node, { ...ctx, currentPath });
      }

      // Update context when entering views, schema tabs, or buttons
      for (const [k, val] of Object.entries(node)) {
        if (!val || typeof val !== "object") continue;
        // Skip unrelated metadata/lookup arrays that don't define widgets
        if (k === "bundleInfo" || k === "properties" || k === "filters" || k === "displayList" || k === "clientscripts") {
          continue;
        }

        const nextPath = `${currentPath}.${k}`;
        let nextCtx = ctx;

        if (/View$/i.test(k) && val.schema) {
          nextCtx = { ...ctx, viewName: k };
        } else if (k === "tabs" && Array.isArray(val)) {
          val.forEach((tab, tIdx) => {
            if (tab && typeof tab === "object") {
              const tabCtx = {
                ...ctx,
                tabName: typeof tab.name === "string" ? tab.name : `tab_${tIdx}`,
                tabLabel: (typeof tab.text === "string" && tab.text.trim()) || tab.name || `Tab ${tIdx + 1}`
              };
              traverse(tab, `${nextPath}[${tIdx}]`, tabCtx);
            }
          });
          continue;
        } else if (Array.isArray(node.fields) && k === "fields") {
          val.forEach((field, fIdx) => {
            if (field && typeof field === "object") {
              const fieldCtx = { ...ctx, currentPath: `${nextPath}[${fIdx}]` };
              registerWidget(field, fieldCtx);
              // Traverse nested fields/buttons inside widget
              traverse(field, `${nextPath}[${fIdx}]`, ctx);
            }
          });
          continue;
        } else if (k === "buttons" && Array.isArray(val)) {
          val.forEach((btn, bIdx) => {
            if (btn && typeof btn === "object" && (typeof btn.javascript === "string" || btn.isJavascript === true)) {
              registerWidget(
                { ...btn, widget: btn.widget || "button", text: btn.label || btn.text || btn.name },
                { ...ctx, currentPath: `${nextPath}[${bIdx}]` }
              );
              // Keep reference to real button object
              const last = results[results.length - 1];
              if (last) last.targetObj = btn;
            }
          });
          continue;
        }

        traverse(val, nextPath, nextCtx);
      }
    };

    traverse(rootObj, path, { viewName: "", tabName: "", tabLabel: "" });
    return results;
  },

  /**
   * Update a specific widget's `javascript` string inside a Template JSON object
   */
  updateWidgetScript(rootObj, widgetIdOrPath, newCleanJs, options = {}) {
    const {
      lineEndingPreference = "preserve",
      indentation = 2,
      originalHadCrLf = true
    } = options;

    const normalizedScript = this.toSerializedJs(
      newCleanJs,
      lineEndingPreference,
      originalHadCrLf
    );

    const cloned = JSON.parse(JSON.stringify(rootObj));
    const widgets = this.findAllTemplateWidgets(cloned);
    const targetWidget = widgets.find(
      w => w.id === widgetIdOrPath || w.path === widgetIdOrPath || w.widgetPath === widgetIdOrPath
    );

    if (!targetWidget) {
      throw new Error(`Could not locate template widget '${widgetIdOrPath}'`);
    }

    targetWidget.targetObj.javascript = normalizedScript;
    if (normalizedScript.trim().length > 0 && targetWidget.targetObj.isJavascript === false) {
      targetWidget.targetObj.isJavascript = true;
    }

    const indent = typeof indentation === "string" ? indentation : (indentation || 2);
    const updatedJsonString = JSON.stringify(cloned, null, indent);

    return {
      updatedObj: cloned,
      updatedJsonString
    };
  }
};
