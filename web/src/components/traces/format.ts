function needsQuotes(str: string): boolean {
  if (str === "") return true;
  if (/^(true|false|null|yes|no|on|off|~)$/i.test(str)) return true;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(str)) return true;
  if (/^[\s>|*&!%@#`'"[\]{},?-]|[\s:]$/.test(str)) return true;
  if (/[:#]\s|\s#/.test(str)) return true;
  return false;
}

export function toYaml(value: unknown, indent = 0): string {
  const pad = "  ".repeat(indent);

  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";

  if (typeof value === "string") {
    if (value.includes("\n")) {
      const lines = value.replace(/\r\n/g, "\n").split("\n");
      const blockPad = "  ".repeat(indent + 1);
      return `|\n${lines.map((l) => `${blockPad}${l}`).join("\n")}`;
    }
    return needsQuotes(value) ? JSON.stringify(value) : value;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return value
      .map((item) => {
        if (item !== null && typeof item === "object") {
          const nested = toYaml(item, indent + 1);
          const firstTrimmed = nested.trimStart();
          if (firstTrimmed === "[]" || firstTrimmed === "{}") {
            return `${pad}- ${firstTrimmed}`;
          }
          const lines = nested.split("\n");
          const head = lines[0].slice(pad.length + 2);
          const tail = lines.slice(1).join("\n");
          return tail ? `${pad}- ${head}\n${tail}` : `${pad}- ${head}`;
        }
        return `${pad}- ${toYaml(item, indent + 1)}`;
      })
      .join("\n");
  }

  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return entries
      .map(([k, v]) => {
        const key = /^[a-zA-Z0-9_.-]+$/.test(k) ? k : JSON.stringify(k);
        if (v !== null && typeof v === "object") {
          const isEmpty = Array.isArray(v)
            ? v.length === 0
            : Object.keys(v as object).length === 0;
          if (isEmpty) {
            return `${pad}${key}: ${Array.isArray(v) ? "[]" : "{}"}`;
          }
          return `${pad}${key}:\n${toYaml(v, indent + 1)}`;
        }
        return `${pad}${key}: ${toYaml(v, indent)}`;
      })
      .join("\n");
  }

  return JSON.stringify(String(value));
}
