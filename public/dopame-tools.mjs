// Pure helper functions for Dopame Grist extensions (JSON/Markdown I/O,
// Data Quality Profiler, and Formula Assistant).

export function sanitizeColId(name, used = new Set()) {
  let id = String(name ?? "").trim().replace(/[^A-Za-z0-9_]/g, "_");
  if (!id || /^[0-9]/.test(id)) id = `Col_${id}`;
  if (id.startsWith("gristHelper_") || id === "id" || id === "manualSort") {
    id = `Col_${id}`;
  }
  let candidate = id;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${id}_${n++}`;
  }
  used.add(candidate);
  return candidate;
}

export function inferColumnType(values) {
  let hasNumeric = false;
  let hasBool = false;
  let hasString = false;
  for (const v of values) {
    if (v === null || v === undefined || v === "") continue;
    if (typeof v === "boolean") hasBool = true;
    else if (typeof v === "number" && Number.isFinite(v)) hasNumeric = true;
    else hasString = true;
  }
  if (hasString) return "Text";
  if (hasNumeric && !hasBool) return "Numeric";
  if (hasBool && !hasNumeric) return "Bool";
  return "Text";
}

export function parseJsonTable(jsonText, fallbackTableName = "ImportedJson") {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const rows = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === "object" && Array.isArray(parsed.records) ? parsed.records : null);
  if (!rows || rows.length === 0) {
    throw new Error("JSON must be a non-empty array of objects.");
  }
  const normalizedRows = rows.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error(`Row ${index + 1} must be a JSON object.`);
    }
    return row.fields && typeof row.fields === "object" && !Array.isArray(row.fields) && Object.keys(row).every(k => k === "id" || k === "fields")
      ? row.fields
      : row;
  });

  const keys = [];
  const seenKeys = new Set();
  for (const row of normalizedRows) {
    for (const key of Object.keys(row)) {
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        keys.push(key);
      }
    }
  }
  if (keys.length === 0) {
    throw new Error("JSON objects must contain at least one property.");
  }

  const usedIds = new Set();
  const columns = keys.map(label => {
    const id = sanitizeColId(label, usedIds);
    const values = normalizedRows.map(r => r[label]);
    const type = inferColumnType(values);
    return { id, label, type };
  });

  const records = normalizedRows.map(row => {
    const fields = {};
    for (const col of columns) {
      const val = row[col.label];
      if (val === undefined) continue;
      if (val !== null && typeof val === "object") {
        fields[col.id] = JSON.stringify(val);
      } else {
        fields[col.id] = val;
      }
    }
    return { fields };
  });

  const tableId = sanitizeColId(fallbackTableName || "ImportedJson");
  return { tableId, columns, records };
}

function escapeMarkdownCell(value) {
  if (value === null || value === undefined) return "";
  const str = typeof value === "object" ? JSON.stringify(value) : String(value);
  return str.replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
}

export function recordsToMarkdown(columns, records) {
  const visibleCols = columns.filter(c => !c.id.startsWith("gristHelper_") && c.id !== "manualSort");
  if (visibleCols.length === 0) return "";
  const header = `| ${visibleCols.map(c => escapeMarkdownCell(c.label || c.id)).join(" | ")} |`;
  const sep = `| ${visibleCols.map(() => "---").join(" | ")} |`;
  const body = records.map(rec => {
    const fields = rec.fields ?? rec;
    return `| ${visibleCols.map(c => escapeMarkdownCell(fields[c.id])).join(" | ")} |`;
  });
  return [header, sep, ...body].join("\n") + "\n";
}

export function profileTable(tableName, columns, records) {
  const visibleCols = columns.filter(c => !c.id.startsWith("gristHelper_") && c.id !== "manualSort");
  const totalRows = records.length;
  const colProfiles = visibleCols.map(col => {
    let emptyCount = 0;
    const seen = new Set();
    let duplicateCount = 0;
    const nums = [];
    let errorCount = 0;

    for (const rec of records) {
      const v = (rec.fields ?? rec)[col.id];
      if (v === null || v === undefined || v === "") {
        emptyCount += 1;
        continue;
      }
      if (Array.isArray(v) && v[0] === "E") {
        errorCount += 1;
        continue;
      }
      const key = typeof v === "object" ? JSON.stringify(v) : `${typeof v}:${v}`;
      if (seen.has(key)) duplicateCount += 1;
      else seen.add(key);

      if (typeof v === "number" && Number.isFinite(v)) {
        nums.push(v);
      }
    }

    const missingRate = totalRows === 0 ? 0 : Math.round((emptyCount / totalRows) * 1000) / 10;
    const stats = nums.length > 0
      ? {
          min: Math.min(...nums),
          max: Math.max(...nums),
          sum: Math.round(nums.reduce((a, b) => a + b, 0) * 10000) / 10000,
          avg: Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10000) / 10000,
        }
      : null;

    return {
      id: col.id,
      label: col.label || col.id,
      type: col.type || "Any",
      isFormula: Boolean(col.isFormula),
      emptyCount,
      missingRate,
      uniqueCount: seen.size,
      duplicateCount,
      errorCount,
      stats,
    };
  });

  return { tableName, totalRows, columns: colProfiles };
}

export function profileToMarkdown(profile) {
  const lines = [
    `# Data Quality Report: ${profile.tableName}`,
    "",
    `- Total rows: ${profile.totalRows}`,
    `- Columns analyzed: ${profile.columns.length}`,
    "",
    "| Column | Type | Empty | Missing % | Unique | Duplicates | Errors | Numeric Stats |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const c of profile.columns) {
    const statsText = c.stats
      ? `min=${c.stats.min}, max=${c.stats.max}, avg=${c.stats.avg}, sum=${c.stats.sum}`
      : "-";
    lines.push(
      `| ${escapeMarkdownCell(c.label)} | ${c.type}${c.isFormula ? " (formula)" : ""} | ${c.emptyCount} | ${c.missingRate}% | ${c.uniqueCount} | ${c.duplicateCount} | ${c.errorCount} | ${statsText} |`,
    );
  }
  return lines.join("\n") + "\n";
}

export function buildFormulaFromTemplate(templateId, { colA, colB, param }) {
  switch (templateId) {
    case "multiply":
      if (!colA || !colB) throw new Error("Select both Column A and Column B.");
      return { formula: `$${colA} * $${colB}`, type: "Numeric" };
    case "add":
      if (!colA || !colB) throw new Error("Select both Column A and Column B.");
      return { formula: `$${colA} + $${colB}`, type: "Numeric" };
    case "subtract":
      if (!colA || !colB) throw new Error("Select both Column A and Column B.");
      return { formula: `$${colA} - $${colB}`, type: "Numeric" };
    case "ratio":
      if (!colA || !colB) throw new Error("Select both Column A and Column B.");
      return { formula: `$${colA} / $${colB} if $${colB} else 0`, type: "Numeric" };
    case "tax": {
      if (!colA) throw new Error("Select Column A.");
      const rate = Number(param);
      const safeRate = Number.isFinite(rate) ? rate : 0.13;
      return { formula: `round($${colA} * (1 + ${safeRate}), 2)`, type: "Numeric" };
    }
    case "concat": {
      if (!colA || !colB) throw new Error("Select both Column A and Column B.");
      const sep = JSON.stringify(param ?? " - ");
      return { formula: `str($${colA} or "") + ${sep} + str($${colB} or "")`, type: "Text" };
    }
    case "threshold": {
      if (!colA) throw new Error("Select Column A.");
      const limit = Number(param);
      const safeLimit = Number.isFinite(limit) ? limit : 100;
      return { formula: `"High" if ($${colA} or 0) >= ${safeLimit} else "Normal"`, type: "Text" };
    }
    default:
      throw new Error(`Unknown formula template: ${templateId}`);
  }
}

export function extractDocIdFromUrl(pathname, gristConfig) {
  const fromConfig = gristConfig?.getDoc?.id;
  if (typeof fromConfig === "string" && fromConfig) return fromConfig;
  const docMatch = pathname.match(/\/(?:o\/[^/]+\/)?doc\/([A-Za-z0-9_-]+)/);
  if (docMatch) return docMatch[1];
  const shortMatch = pathname.match(/^\/o\/[^/]+\/([A-Za-z0-9_-]{8,})(?:\/|$)/);
  if (shortMatch && !["docs", "templates", "trash", "settings"].includes(shortMatch[1])) {
    return shortMatch[1];
  }
  return null;
}
