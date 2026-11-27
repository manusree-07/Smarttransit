/**
 * Minimal RFC-4180 style CSV parser that works on streamed text chunks.
 * Handles quoted fields, escaped quotes, CRLF line endings and quoted newlines.
 */
export class CsvStream {
  private pending = "";
  private quoted: string | null = null;
  private bomChecked = false;

  constructor(private readonly onRecord: (fields: string[]) => void) {}

  push(chunk: string, final = false): void {
    let data = this.pending + chunk;
    if (!this.bomChecked && data.length > 0) {
      if (data.charCodeAt(0) === 0xfeff) data = data.slice(1);
      this.bomChecked = true;
    }
    let start = 0;
    for (;;) {
      const nl = data.indexOf("\n", start);
      if (nl === -1) break;
      let line = data.slice(start, nl);
      start = nl + 1;
      if (line.endsWith("\r")) line = line.slice(0, -1);
      this.handleLine(line);
    }
    this.pending = data.slice(start);
    if (final) {
      if (this.pending.length > 0) {
        let line = this.pending;
        if (line.endsWith("\r")) line = line.slice(0, -1);
        this.pending = "";
        this.handleLine(line);
      }
      if (this.quoted !== null) {
        const q = this.quoted;
        this.quoted = null;
        this.emit(parseQuotedLine(q).fields);
      }
    }
  }

  private handleLine(line: string): void {
    if (this.quoted !== null) {
      line = `${this.quoted}\n${line}`;
      this.quoted = null;
    }
    if (line.length === 0) return;
    if (line.indexOf('"') === -1) {
      this.emit(line.split(","));
      return;
    }
    const parsed = parseQuotedLine(line);
    if (parsed.open) {
      this.quoted = line;
      return;
    }
    this.emit(parsed.fields);
  }

  private emit(fields: string[]): void {
    if (fields.length === 1 && fields[0] === "") return;
    this.onRecord(fields);
  }
}

export function parseQuotedLine(line: string): { fields: string[]; open: boolean } {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  fields.push(cur);
  return { fields, open: inQuotes };
}

/** Parses a complete CSV string into records. Intended for small inputs (previews, single files). */
export function parseCsvText(text: string): string[][] {
  const out: string[][] = [];
  const stream = new CsvStream((fields) => out.push(fields));
  stream.push(text, true);
  return out;
}
