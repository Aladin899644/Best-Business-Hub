// Local chart data helpers for the Datawrapper-style tool.
// Parses CSV / manual rows "label,value" (Bengali digits accepted).

export interface ChartRow {
  label: string;
  value: number;
}

export function bnDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => "০১২৩৪৫৬৭৮৯"[Number(d)]);
}

export function parseChartCsv(input: string): { rows: ChartRow[]; error: string } {
  const rows: ChartRow[] = [];
  const lines = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const parts = line.split(/[,\t;]/).map((p) => p.trim());
    if (parts.length < 2) continue;
    const rawValue = parts[parts.length - 1]
      .replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d)))
      .replace(/[^0-9.\-]/g, "");
    const value = Number(rawValue);
    const label = parts.slice(0, -1).join(", ").trim();
    if (!label || !Number.isFinite(value)) continue;
    rows.push({ label, value });
  }
  if (rows.length === 0) {
    return { rows, error: "ডেটা পাওয়া যায়নি। প্রতি লাইনে লিখুন: নাম, মান (যেমন: জানুয়ারি, ১২০)।" };
  }
  if (rows.length > 50) {
    return { rows: rows.slice(0, 50), error: "সর্বোচ্চ ৫০টি সারি দেখানো হচ্ছে।" };
  }
  return { rows, error: "" };
}

export function rowsToCsv(rows: ChartRow[], title: string): string {
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ["label,value", ...rows.map((r) => `${esc(r.label)},${r.value}`)].join("\n") + (title ? "\n" : "");
}

export const CHART_COLORS = [
  "#10b981", "#38bdf8", "#f59e0b", "#f472b6", "#a78bfa",
  "#34d399", "#60a5fa", "#fbbf24", "#fb7185", "#2dd4bf"
];
