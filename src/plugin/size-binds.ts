/// <reference types="@figma/plugin-typings" />

/**
 * Size variable binds that a resize or a layout change silently drops.
 *
 * Figma can clear a node's width/height/min/max variable binds when it is
 * resized or its layoutMode / sizing modes change — undocumented, in both
 * directions. A token-bound card that went through `modify({layoutMode})`
 * came back with literal sizes and nothing said so.
 *
 * Capture before the write, re-apply after. A field the SAME call sets
 * explicitly (`w`, `minWidth: null`…) is not restored: the literal is what was
 * asked for. Dropping such a bind is reported, so the agent knows the token
 * link is gone.
 */
export const SIZE_BIND_FIELDS = ["width", "height", "minWidth", "maxWidth", "minHeight", "maxHeight"] as const;
export type SizeBindField = (typeof SIZE_BIND_FIELDS)[number];

/** field → variable id, for the size fields bound right now. */
export type SizeBinds = Partial<Record<SizeBindField, string>>;

function aliasId(node: SceneNode, field: SizeBindField): string | undefined {
  const bv = (node as { boundVariables?: Record<string, unknown> }).boundVariables;
  const a = bv?.[field] as { id?: unknown } | Array<{ id?: unknown }> | undefined;
  const one = Array.isArray(a) ? a[0] : a;
  return typeof one?.id === "string" ? one.id : undefined;
}

export function captureSizeBinds(node: SceneNode): SizeBinds {
  const out: SizeBinds = {};
  for (const f of SIZE_BIND_FIELDS) {
    const id = aliasId(node, f);
    if (id) out[f] = id;
  }
  return out;
}

/**
 * Re-apply every captured bind that is gone, except the `explicit` fields.
 * Returns what was put back; anything that could not be is a warning.
 */
export async function restoreSizeBinds(
  node: SceneNode,
  captured: SizeBinds,
  explicit: ReadonlySet<string>,
  warn: (m: string) => void,
): Promise<SizeBindField[]> {
  const rebound: SizeBindField[] = [];
  for (const f of SIZE_BIND_FIELDS) {
    const id = captured[f];
    if (!id || aliasId(node, f) === id) continue;
    if (explicit.has(f)) {
      warn(`"${f}" was bound to a variable; the size you set (a value, or hug/fill) replaced the binding. Bind it again with tokens:{${f}:"$name"} if the token should drive it.`);
      continue;
    }
    try {
      const variable = await figma.variables.getVariableByIdAsync(id);
      if (!variable) throw new Error("variable not found");
      (node as unknown as { setBoundVariable(f: string, v: Variable): void }).setBoundVariable(f, variable);
      if (aliasId(node, f) !== id) throw new Error("bind did not read back");
      rebound.push(f);
    } catch (e) {
      warn(`"${f}" lost its variable binding during this change and could not be re-bound (${(e as Error).message}); it is a literal now.`);
    }
  }
  return rebound;
}

/**
 * Which size fields `props` sets on purpose (so their binds are not restored).
 *
 * Asking an axis to HUG or FILL counts: Figma drops that axis's bind when it
 * stops being FIXED, and re-binding it flips the axis straight back to FIXED —
 * on live Figma, modify({primaryAxisSizingMode:"AUTO"}) on a width-bound
 * horizontal frame came back FIXED 240 with no word said.
 *
 * `layoutMode` is the node's mode AFTER the change (primary/counter axis map
 * to width/height through it); `parentLayoutMode` places layoutGrow/Align.
 */
export function explicitSizeFields(
  props: Record<string, unknown>,
  layoutMode?: string,
  parentLayoutMode?: string,
): Set<string> {
  const s = new Set<string>();
  if (props.w !== undefined || props.width !== undefined) s.add("width");
  if (props.h !== undefined || props.height !== undefined) s.add("height");
  const notFixed = (v: unknown) => v !== undefined && v !== "FIXED";
  if (notFixed(props.layoutSizingHorizontal)) s.add("width");
  if (notFixed(props.layoutSizingVertical)) s.add("height");
  const primary = layoutMode === "HORIZONTAL" ? "width" : layoutMode === "VERTICAL" ? "height" : undefined;
  const counter = primary === "width" ? "height" : primary === "height" ? "width" : undefined;
  if (primary && notFixed(props.primaryAxisSizingMode)) s.add(primary);
  if (counter && notFixed(props.counterAxisSizingMode)) s.add(counter);
  // Children: grow along the parent's main axis, stretch across it.
  const pPrimary = parentLayoutMode === "HORIZONTAL" ? "width" : parentLayoutMode === "VERTICAL" ? "height" : undefined;
  const pCounter = pPrimary === "width" ? "height" : pPrimary === "height" ? "width" : undefined;
  if (pPrimary && typeof props.layoutGrow === "number" && props.layoutGrow > 0) s.add(pPrimary);
  if (pCounter && props.layoutAlign === "STRETCH") s.add(pCounter);
  for (const f of ["minWidth", "maxWidth", "minHeight", "maxHeight"]) if (f in props) s.add(f);
  // A token bound in this same call is set on purpose too (and already landed).
  const tokens = props.tokens;
  if (tokens && typeof tokens === "object") for (const k of Object.keys(tokens)) s.add(k);
  return s;
}
