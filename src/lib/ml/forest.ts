/**
 * Histogram-based Random Forest regression implemented in TypeScript.
 * Bootstrap sampling, random feature subsets per node, variance-reduction splits on
 * quantile-binned features. Trees are stored as flat arrays so the model can be saved as JSON.
 */

export type PackedTree = { f: number[]; t: number[]; l: number[]; r: number[]; v: number[] };
export type Forest = { nFeatures: number; trees: PackedTree[] };
export type ForestParams = {
  nTrees: number;
  maxDepth: number;
  minLeaf: number;
  mtry: number;
  bins: number;
  seed: number;
};

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lowerBound(arr: number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** X is row-major n x p. */
export function trainForest(X: Float64Array, y: Float64Array, n: number, p: number, params: ForestParams): Forest {
  const rnd = mulberry32(params.seed);
  const cuts: number[][] = [];
  const bin = new Uint8Array(n * p);
  for (let j = 0; j < p; j++) {
    const col = new Float64Array(n);
    for (let i = 0; i < n; i++) col[i] = X[i * p + j];
    col.sort();
    const c: number[] = [];
    for (let b = 1; b < params.bins; b++) {
      const v = col[Math.min(n - 1, Math.floor((b * n) / params.bins))];
      if (c.length === 0 || v > c[c.length - 1]) c.push(v);
    }
    cuts.push(c);
    for (let i = 0; i < n; i++) bin[i * p + j] = lowerBound(c, X[i * p + j]);
  }

  const featPerm = Array.from({ length: p }, (_, i) => i);
  const trees: PackedTree[] = [];

  for (let ti = 0; ti < params.nTrees; ti++) {
    const tree: PackedTree = { f: [], t: [], l: [], r: [], v: [] };
    const newNode = (): number => {
      tree.f.push(-1);
      tree.t.push(0);
      tree.l.push(-1);
      tree.r.push(-1);
      tree.v.push(0);
      return tree.f.length - 1;
    };
    const boot = new Int32Array(n);
    for (let i = 0; i < n; i++) boot[i] = Math.floor(rnd() * n);

    const grow = (node: number, idx: Int32Array, depth: number): void => {
      const cnt = idx.length;
      let sum = 0;
      for (let k = 0; k < cnt; k++) sum += y[idx[k]];
      tree.v[node] = sum / cnt;
      if (depth >= params.maxDepth || cnt < 2 * params.minLeaf) return;

      for (let k = p - 1; k > 0; k--) {
        const j = Math.floor(rnd() * (k + 1));
        const tmp = featPerm[k];
        featPerm[k] = featPerm[j];
        featPerm[j] = tmp;
      }

      let bestGain = 1e-12;
      let bestF = -1;
      let bestB = -1;
      for (let m = 0; m < params.mtry && m < p; m++) {
        const f = featPerm[m];
        const nb = cuts[f].length + 1;
        const cntH = new Float64Array(nb);
        const sumH = new Float64Array(nb);
        for (let k = 0; k < cnt; k++) {
          const i = idx[k];
          const b = bin[i * p + f];
          cntH[b] += 1;
          sumH[b] += y[i];
        }
        let nL = 0;
        let sL = 0;
        for (let b = 0; b < nb - 1; b++) {
          nL += cntH[b];
          sL += sumH[b];
          const nR = cnt - nL;
          if (nL < params.minLeaf || nR < params.minLeaf) continue;
          const sR = sum - sL;
          const gain = (sL * sL) / nL + (sR * sR) / nR - (sum * sum) / cnt;
          if (gain > bestGain) {
            bestGain = gain;
            bestF = f;
            bestB = b;
          }
        }
      }
      if (bestF < 0) return;

      let nLeft = 0;
      for (let k = 0; k < cnt; k++) if (bin[idx[k] * p + bestF] <= bestB) nLeft++;
      const left = new Int32Array(nLeft);
      const right = new Int32Array(cnt - nLeft);
      let a = 0;
      let b2 = 0;
      for (let k = 0; k < cnt; k++) {
        const i = idx[k];
        if (bin[i * p + bestF] <= bestB) left[a++] = i;
        else right[b2++] = i;
      }
      tree.f[node] = bestF;
      tree.t[node] = cuts[bestF][bestB];
      const ln = newNode();
      tree.l[node] = ln;
      grow(ln, left, depth + 1);
      const rn = newNode();
      tree.r[node] = rn;
      grow(rn, right, depth + 1);
    };

    const root = newNode();
    grow(root, boot, 0);
    trees.push(tree);
  }
  return { nFeatures: p, trees };
}

export function predictForest(forest: Forest, x: ArrayLike<number>): number {
  let s = 0;
  for (const tr of forest.trees) {
    let node = 0;
    while (tr.f[node] >= 0) {
      node = x[tr.f[node]] <= tr.t[node] ? tr.l[node] : tr.r[node];
    }
    s += tr.v[node];
  }
  return s / forest.trees.length;
}

/** Streaming regression metrics accumulator. */
export class MetricAcc {
  n = 0;
  private sae = 0;
  private sse = 0;
  private sy = 0;
  private syy = 0;

  add(actual: number, predicted: number): void {
    const e = actual - predicted;
    this.n++;
    this.sae += Math.abs(e);
    this.sse += e * e;
    this.sy += actual;
    this.syy += actual * actual;
  }

  result(): { rows: number; mae: number | null; rmse: number | null; r2: number | null } {
    if (this.n === 0) return { rows: 0, mae: null, rmse: null, r2: null };
    const sst = this.syy - (this.sy * this.sy) / this.n;
    return {
      rows: this.n,
      mae: Number((this.sae / this.n).toFixed(4)),
      rmse: Number(Math.sqrt(this.sse / this.n).toFixed(4)),
      r2: sst > 0 ? Number((1 - this.sse / sst).toFixed(4)) : null,
    };
  }
}
