// A4 print-copy layout math (pure, unit-tested).
// Job: place N copies of one photo/document image on a single A4 page.
export type A4Orientation = "portrait" | "landscape";
export type A4SizeMode = "fit" | "fill" | "actual";
export const A4_MM = { portrait: { w: 210, h: 297 }, landscape: { w: 297, h: 210 } } as const;
export interface A4Cell { x: number; y: number; w: number; h: number }
export interface A4Layout { pageW: number; pageH: number; cols: number; rows: number; cells: A4Cell[] }

export function clampCopies(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(12, Math.max(1, Math.round(n)));
}

/** Grid that best matches image aspect inside the printable area. */
export function computeA4Layout(opts: {
  copies: number; orientation: A4Orientation; marginMm: number; gapMm: number;
  imageAspect: number; // w/h
}): A4Layout {
  const copies = clampCopies(opts.copies);
  const page = A4_MM[opts.orientation];
  const margin = Math.min(25, Math.max(0, opts.marginMm || 0));
  const gap = Math.min(15, Math.max(0, opts.gapMm || 0));
  const availW = page.w - margin * 2;
  const availH = page.h - margin * 2;
  const aspect = opts.imageAspect > 0 && Number.isFinite(opts.imageAspect) ? opts.imageAspect : 1;
  let best = { cols: 1, rows: copies, score: -1 };
  for (let cols = 1; cols <= copies; cols++) {
    const rows = Math.ceil(copies / cols);
    const cellW = (availW - gap * (cols - 1)) / cols;
    const cellH = (availH - gap * (rows - 1)) / rows;
    if (cellW <= 0 || cellH <= 0) continue;
    // usable image area if fitted into the cell
    const fitW = Math.min(cellW, cellH * aspect);
    const fitH = fitW / aspect;
    const score = fitW * fitH;
    if (score > best.score) best = { cols, rows, score };
  }
  const cellW = (availW - gap * (best.cols - 1)) / best.cols;
  const cellH = (availH - gap * (best.rows - 1)) / best.rows;
  const cells: A4Cell[] = [];
  for (let i = 0; i < copies; i++) {
    const col = i % best.cols, row = Math.floor(i / best.cols);
    cells.push({ x: margin + col * (cellW + gap), y: margin + row * (cellH + gap), w: cellW, h: cellH });
  }
  return { pageW: page.w, pageH: page.h, cols: best.cols, rows: best.rows, cells };
}

/** Draw rect (mm) of the image inside a cell for each size mode. */
export function imageRectInCell(cell: A4Cell, imageAspect: number, mode: A4SizeMode, actualWidthMm: number): A4Cell {
  const aspect = imageAspect > 0 ? imageAspect : 1;
  if (mode === "fill") return { ...cell }; // crop handled at draw time
  let w: number, h: number;
  if (mode === "actual") {
    w = Math.min(actualWidthMm > 0 ? actualWidthMm : cell.w, cell.w);
    h = w / aspect;
    if (h > cell.h) { h = cell.h; w = h * aspect; }
  } else { // fit: whole image visible
    w = Math.min(cell.w, cell.h * aspect);
    h = w / aspect;
  }
  return { x: cell.x + (cell.w - w) / 2, y: cell.y + (cell.h - h) / 2, w, h };
}
