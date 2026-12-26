/**
 * Recovery attempt against a published density grid, run by the exporter and the tests.
 *
 * A density grid is a sum of identical Gaussian bumps, one per cast. Whoever knows the bandwidth
 * and the cast count can try to undo that sum: place the bumps greedily on the peaks, refine them
 * with damped least squares, and keep the points the fit pins down. Nothing here needs data that
 * is not in the published file, so a result means that anybody could get it too.
 */

export interface PublishedDensity {
  gridSize: number;
  bandwidth: number;
  /** Decoded cell values relative to the peak, 0..1. */
  values: ArrayLike<number>;
  sampleCount: number;
  /** Number of steps between 0 and the peak in the published values. */
  levels: number;
  /** Cells where fewer casts than this overlap were published as empty; the attacker knows that rule. */
  overlapFloor?: number;
  /** Peak height in casts, if the attacker knows or guesses it. Estimated from the total otherwise. */
  peak?: number;
}

export interface RecoveredCast {
  x: number;
  y: number;
  /** One standard deviation of the fitted position, in map widths. */
  uncertainty: number;
}

export interface RecoveryAttempt {
  /** Fit error in units of one rounding step. */
  misfit: number;
  casts: RecoveredCast[];
}

/** Kernel support used by `computeKdeHeatmap`, in bandwidths. */
const KERNEL_CUTOFF = 3.2;

interface Footprint {
  cells: number[];
  k: number[];
  dx: number[];
  dy: number[];
}

/**
 * The peak follows from the cast count: every bump adds the same volume, so the total of the grid
 * says how much one cast weighs. Leaving `maxDensity` out of a file therefore hides little.
 */
export function estimatePeak({ gridSize, bandwidth, values, sampleCount }: PublishedDensity): number {
  let total = 0;
  for (let i = 0; i < values.length; i += 1) total += values[i]!;
  const bumpVolume = 2 * Math.PI * bandwidth * bandwidth * gridSize * gridSize;
  return total > 0 ? (sampleCount * bumpVolume) / total : 0;
}

export function recoverCasts(density: PublishedDensity, maxIterations = 60): RecoveryAttempt {
  const { gridSize: g, bandwidth, sampleCount: n } = density;
  const peak = density.peak ?? estimatePeak(density);
  const step = peak / density.levels;
  if (n === 0 || peak <= 0) return { misfit: Number.POSITIVE_INFINITY, casts: [] };
  const target = Float64Array.from({ length: g * g }, (_, i) => density.values[i]! * peak);
  const floor = density.overlapFloor ?? 0;
  const invVar = 1 / (bandwidth * bandwidth);
  const reach = KERNEL_CUTOFF * bandwidth;

  const footprint = (x: number, y: number): Footprint => {
    const f: Footprint = { cells: [], k: [], dx: [], dy: [] };
    const from = (v: number) => Math.max(0, Math.ceil((v - reach) * g - 0.5));
    const to = (v: number) => Math.min(g - 1, Math.floor((v + reach) * g - 0.5));
    for (let row = from(y); row <= to(y); row += 1) {
      const dy = (row + 0.5) / g - y;
      for (let col = from(x); col <= to(x); col += 1) {
        const dx = (col + 0.5) / g - x;
        const d = dx * dx + dy * dy;
        if (d > reach * reach) continue;
        const k = Math.exp(-0.5 * d * invVar);
        f.cells.push(row * g + col);
        f.k.push(k);
        f.dx.push(k * dx * invVar);
        f.dy.push(k * dy * invVar);
      }
    }
    return f;
  };
  // An empty cell of a floored grid only says that the density stays under the floor.
  const residualAt = (model: Float64Array, i: number) =>
    target[i] === 0 && floor > 0 ? Math.min(0, floor - model[i]!) : target[i]! - model[i]!;
  const evaluate = (prints: Footprint[]) => {
    const model = new Float64Array(g * g);
    for (const f of prints) for (let c = 0; c < f.cells.length; c += 1) model[f.cells[c]!]! += f.k[c]!;
    const residual = Float64Array.from(model, (_, i) => residualAt(model, i));
    return { residual, error: residual.reduce((sum, r) => sum + r * r, 0) };
  };

  // Greedy start: one bump at a time on the highest remaining cell.
  let points: Array<[number, number]> = [];
  const rest = Float64Array.from(target);
  for (let i = 0; i < n; i += 1) {
    let best = 0;
    for (let c = 1; c < rest.length; c += 1) if (rest[c]! > rest[best]!) best = c;
    const point: [number, number] = [((best % g) + 0.5) / g, (Math.floor(best / g) + 0.5) / g];
    points.push(point);
    const f = footprint(...point);
    for (let c = 0; c < f.cells.length; c += 1) rest[f.cells[c]!]! -= f.k[c]!;
  }

  let prints = points.map((p) => footprint(...p));
  let { residual, error } = evaluate(prints);
  const usable = (i: number) => !(target[i] === 0 && floor > 0 && residual[i] === 0);
  const normal = () => {
    const size = 2 * n;
    const a = new Float64Array(size * size);
    const b = new Float64Array(size);
    const gx = new Float64Array(g * g);
    const gy = new Float64Array(g * g);
    for (let i = 0; i < n; i += 1) {
      const fi = prints[i]!;
      for (let c = 0; c < fi.cells.length; c += 1) {
        const cell = fi.cells[c]!;
        if (!usable(cell)) continue;
        gx[cell] = fi.dx[c]!;
        gy[cell] = fi.dy[c]!;
        b[2 * i]! += fi.dx[c]! * residual[cell]!;
        b[2 * i + 1]! += fi.dy[c]! * residual[cell]!;
      }
      for (let j = 0; j <= i; j += 1) {
        if (Math.hypot(points[i]![0] - points[j]![0], points[i]![1] - points[j]![1]) > 2 * reach) continue;
        const fj = prints[j]!;
        let xx = 0;
        let xy = 0;
        let yx = 0;
        let yy = 0;
        for (let c = 0; c < fj.cells.length; c += 1) {
          const cell = fj.cells[c]!;
          const px = gx[cell]!;
          const py = gy[cell]!;
          xx += px * fj.dx[c]!;
          xy += px * fj.dy[c]!;
          yx += py * fj.dx[c]!;
          yy += py * fj.dy[c]!;
        }
        a[2 * i * size + 2 * j] = xx;
        a[2 * i * size + 2 * j + 1] = xy;
        a[(2 * i + 1) * size + 2 * j] = yx;
        a[(2 * i + 1) * size + 2 * j + 1] = yy;
      }
      for (const cell of fi.cells) gx[cell] = gy[cell] = 0;
    }
    return { a, b, size };
  };

  let damping = 0.1;
  const goal = (g * g * step * step) / 12;
  for (let round = 0; round < maxIterations && error > goal; round += 1) {
    const { a, b, size } = normal();
    let improved = false;
    let gain = 0;
    for (let attempt = 0; attempt < 6 && !improved; attempt += 1) {
      const factor = Float64Array.from(a);
      for (let i = 0; i < size; i += 1) factor[i * size + i]! += damping * (1 + a[i * size + i]!);
      if (cholesky(factor, size)) {
        const move = solve(factor, size, b);
        const limit = (v: number) => Math.max(-0.05, Math.min(0.05, v));
        const nextPoints = points.map(([x, y], i): [number, number] => [x + limit(move[2 * i]!), y + limit(move[2 * i + 1]!)]);
        const nextPrints = nextPoints.map((p) => footprint(...p));
        const next = evaluate(nextPrints);
        if (next.error < error) {
          gain = (error - next.error) / error;
          points = nextPoints;
          prints = nextPrints;
          ({ residual, error } = next);
          damping = Math.max(1e-7, damping / 4);
          improved = true;
          continue;
        }
      }
      damping *= 5;
    }
    if (!improved || gain < 1e-5) break;
  }

  const rms = Math.sqrt(error / (g * g));
  const { a, size } = normal();
  for (let i = 0; i < size; i += 1) a[i * size + i]! += 1e-6;
  if (!cholesky(a, size)) return { misfit: rms / step, casts: [] };
  const noise = Math.max(rms, step / Math.sqrt(12));
  const variance = inverseDiagonal(a, size);
  return {
    misfit: rms / step,
    casts: points.map(([x, y], i) => ({
      x,
      y,
      uncertainty: noise * Math.sqrt(Math.max(variance[2 * i]!, variance[2 * i + 1]!)),
    })),
  };
}

/** In-place lower Cholesky factor; false when the matrix is not positive definite. */
function cholesky(a: Float64Array, n: number): boolean {
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = a[i * n + j]!;
      for (let k = 0; k < j; k += 1) sum -= a[i * n + k]! * a[j * n + k]!;
      if (i !== j) a[i * n + j] = sum / a[j * n + j]!;
      else if (sum <= 0) return false;
      else a[i * n + i] = Math.sqrt(sum);
    }
  }
  return true;
}

function solve(l: Float64Array, n: number, b: Float64Array): Float64Array {
  const x = Float64Array.from(b);
  for (let i = 0; i < n; i += 1) {
    for (let k = 0; k < i; k += 1) x[i]! -= l[i * n + k]! * x[k]!;
    x[i]! /= l[i * n + i]!;
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let k = i + 1; k < n; k += 1) x[i]! -= l[k * n + i]! * x[k]!;
    x[i]! /= l[i * n + i]!;
  }
  return x;
}

/** Diagonal of the inverse of a matrix given by its Cholesky factor. */
function inverseDiagonal(l: Float64Array, n: number): Float64Array {
  const out = new Float64Array(n);
  const column = new Float64Array(n);
  for (let j = 0; j < n; j += 1) {
    column.fill(0);
    column[j] = 1 / l[j * n + j]!;
    out[j] = column[j]! ** 2;
    for (let i = j + 1; i < n; i += 1) {
      let sum = 0;
      for (let k = j; k < i; k += 1) sum -= l[i * n + k]! * column[k]!;
      column[i] = sum / l[i * n + i]!;
      out[j]! += column[i]! ** 2;
    }
  }
  return out;
}
