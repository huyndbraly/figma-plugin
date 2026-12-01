/**
 * 2×3 affine transforms, as Figma stores them: [[a, c, tx], [b, d, ty]].
 * Pure — tested directly.
 */
export type Affine = [[number, number, number], [number, number, number]];

export function multiply(m: Affine, n: Affine): Affine {
  const [[a, c, e], [b, d, f]] = m;
  const [[a2, c2, e2], [b2, d2, f2]] = n;
  return [
    [a * a2 + c * b2, a * c2 + c * d2, a * e2 + c * f2 + e],
    [b * a2 + d * b2, b * c2 + d * d2, b * e2 + d * f2 + f],
  ];
}

export function invert(m: Affine): Affine {
  const [[a, c, e], [b, d, f]] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) throw new Error("transform is not invertible");
  return [
    [d / det, -c / det, (c * f - d * e) / det],
    [-b / det, a / det, (b * e - a * f) / det],
  ];
}

/**
 * The relativeTransform that puts a node back where `wantAbs` was on the
 * canvas, given where it is now (`rel`, `abs`).
 *
 * abs = P · rel, where P is the space the node's relativeTransform is in —
 * its parent's, or for a child of a GROUP the group's containing frame's.
 * Deriving P from the node itself (P = abs · rel⁻¹) means the GROUP case and a
 * rotated parent need no special handling.
 */
export function relativeForAbsolute(rel: Affine, abs: Affine, wantAbs: Affine): Affine {
  const parentSpace = multiply(abs, invert(rel));
  return multiply(invert(parentSpace), wantAbs);
}

/** Put `node` back at the canvas transform it had before a reparent. */
export function keepCanvasPosition(
  node: { relativeTransform: Transform; absoluteTransform: Transform },
  before: Transform,
): void {
  node.relativeTransform = relativeForAbsolute(
    node.relativeTransform as unknown as Affine,
    node.absoluteTransform as unknown as Affine,
    before as unknown as Affine,
  ) as unknown as Transform;
}
