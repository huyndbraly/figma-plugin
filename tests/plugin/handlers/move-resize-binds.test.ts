import { beforeEach, describe, expect, it, vi } from "vitest";
import { move, modify, resize } from "../../../src/plugin/handlers/write.js";
import { makeContext } from "../../../src/plugin/context.js";
import { invert, multiply, relativeForAbsolute, type Affine } from "../../../src/plugin/transform-util.js";

/**
 * move(keepPosition) — reparenting kept the LOCAL x/y, so the node jumped on
 * the canvas; and resize/modify — Figma can drop size variable binds.
 */

const ctx = (params: Record<string, unknown>) => makeContext(params, () => {});
const I: Affine = [[1, 0, 0], [0, 1, 0]];
let nodes: Record<string, any>;
let variables: Record<string, any>;

function fake(id: string, type: string, rel: Affine = I, extra: Record<string, unknown> = {}): any {
  const n: any = {
    id, type, name: id, children: [], parent: null, relativeTransform: rel, width: 100, height: 100,
    boundVariables: {} as Record<string, unknown>,
    get absoluteTransform(): Affine {
      return this.parent && this.parent.type !== "PAGE" ? multiply(this.parent.absoluteTransform, this.relativeTransform) : this.relativeTransform;
    },
    get x() { return this.relativeTransform[0][2]; },
    set x(v: number) { this.relativeTransform = [[...this.relativeTransform[0].slice(0, 2), v], this.relativeTransform[1]]; },
    get y() { return this.relativeTransform[1][2]; },
    set y(v: number) { this.relativeTransform = [this.relativeTransform[0], [...this.relativeTransform[1].slice(0, 2), v]]; },
    appendChild(c: any) {
      if (c.parent) c.parent.children = c.parent.children.filter((x: any) => x !== c);
      this.children.push(c); c.parent = this;
    },
    insertChild(i: number, c: any) { this.appendChild(c); },
    resize(w: number, h: number) { this.width = w; this.height = h; this.boundVariables = {}; },
    setBoundVariable(f: string, v: any) { this.boundVariables[f] = { type: "VARIABLE_ALIAS", id: v.id }; },
    ...extra,
  };
  nodes[id] = n;
  return n;
}

let page: any;
beforeEach(() => {
  nodes = {};
  variables = { "V:1": { id: "V:1" }, "V:2": { id: "V:2" } };
  page = fake("0:1", "PAGE");
  (globalThis as any).figma = {
    mixed: Symbol("mixed"),
    currentPage: page,
    getNodeByIdAsync: vi.fn(async (id: string) => nodes[id] ?? null),
    variables: { getVariableByIdAsync: vi.fn(async (id: string) => variables[id] ?? null) },
  };
});

describe("transform-util", () => {
  it("relativeForAbsolute undoes a rotated, translated parent", () => {
    const c = Math.cos(0.5), s = Math.sin(0.5);
    const parent: Affine = [[c, -s, 300], [s, c, 200]];
    const want: Affine = [[1, 0, 40], [0, 1, 70]];
    const rel = relativeForAbsolute(I, parent, want); // node currently at local identity
    const abs = multiply(parent, rel);
    for (let r = 0; r < 2; r++) for (let k = 0; k < 3; k++) expect(abs[r]![k]!).toBeCloseTo(want[r]![k]!, 9);
    expect(() => invert([[0, 0, 0], [0, 0, 0]])).toThrow();
  });
});

describe("move", () => {
  function scene() {
    const frame = fake("1:1", "FRAME", [[1, 0, 500], [0, 1, 300]], { layoutMode: "NONE" });
    page.appendChild(frame);
    const node = fake("2:1", "RECTANGLE", [[1, 0, 520], [0, 1, 340]]);
    page.appendChild(node);
    return { frame, node };
  }

  it("default: keeps the LOCAL x/y (the instantiate-then-move workflow relies on it)", async () => {
    const { node } = scene();
    await move(ctx({ nodeId: "2:1", parentId: "1:1" }));
    expect([node.x, node.y]).toEqual([520, 340]);
  });

  it("keepPosition: stays where it was on the canvas", async () => {
    const { node, frame } = scene();
    await move(ctx({ nodeId: "2:1", parentId: "1:1", keepPosition: true }));
    expect(node.parent).toBe(frame);
    expect([node.x, node.y]).toEqual([20, 40]);
    expect(node.absoluteTransform[0][2]).toBe(520);
  });

  it("x/y are coordinates in the NEW parent, and win over keepPosition (with a warning)", async () => {
    scene();
    const c = ctx({ nodeId: "2:1", parentId: "1:1", keepPosition: true, x: 8, y: 9 });
    await move(c);
    expect([nodes["2:1"].x, nodes["2:1"].y]).toEqual([8, 9]);
    expect(c.warnings.join(" ")).toMatch(/keepPosition ignored/);
  });

  it("keepPosition into an auto-layout parent is ignored with a warning", async () => {
    const { frame } = scene();
    frame.layoutMode = "VERTICAL";
    const c = ctx({ nodeId: "2:1", parentId: "1:1", keepPosition: true });
    await move(c);
    expect(c.warnings.join(" ")).toMatch(/auto-layout/);
  });
});

describe("size variable binds survive resize / modify", () => {
  function bound() {
    const n = fake("3:1", "FRAME");
    page.appendChild(n);
    n.boundVariables = { width: { type: "VARIABLE_ALIAS", id: "V:1" }, minHeight: { type: "VARIABLE_ALIAS", id: "V:2" } };
    return n;
  }

  it("resize(h) re-binds width and minHeight; only the explicit axis loses its bind", async () => {
    const n = bound();
    n.boundVariables.height = { type: "VARIABLE_ALIAS", id: "V:2" };
    const c = ctx({ nodeId: "3:1", h: 50 });
    await resize(c);
    expect(n.boundVariables.width?.id).toBe("V:1");
    expect(n.boundVariables.minHeight?.id).toBe("V:2");
    expect(n.boundVariables.height).toBeUndefined();
    expect(c.warnings.join(" ")).toMatch(/"height" was bound/);
  });

  it("modify({w}) keeps the other size binds", async () => {
    const n = bound();
    const c = ctx({ nodeId: "3:1", props: { w: 240 } });
    await modify(c);
    expect(n.width).toBe(240);
    expect(n.boundVariables.width).toBeUndefined();
    expect(n.boundVariables.minHeight?.id).toBe("V:2");
  });

  it("asking an axis to HUG is not undone by re-binding it (live Figma, 2026-12-01)", async () => {
    // Live: a width-bound HORIZONTAL frame given primaryAxisSizingMode:"AUTO"
    // came back FIXED 240 — Figma dropped the bind, the restore put it back,
    // and the bind flipped the axis to FIXED again. The fake does the same.
    const n = bound();
    n.layoutMode = "HORIZONTAL";
    let primary = "FIXED";
    Object.defineProperty(n, "primaryAxisSizingMode", {
      get: () => primary,
      set: (v: string) => { primary = v; if (v !== "FIXED") delete n.boundVariables.width; },
    });
    const bind = n.setBoundVariable.bind(n);
    n.setBoundVariable = (f: string, v: any) => { bind(f, v); if (f === "width") primary = "FIXED"; };
    const c = ctx({ nodeId: "3:1", props: { primaryAxisSizingMode: "AUTO" } });
    await modify(c);
    expect(primary).toBe("AUTO");
    expect(n.boundVariables.width).toBeUndefined();
    expect(n.boundVariables.minHeight?.id).toBe("V:2");
    expect(c.warnings.join(" ")).toMatch(/"width" was bound/);
  });

  it("a variable that no longer exists becomes a warning, not a failure", async () => {
    const n = bound();
    delete variables["V:2"];
    const c = ctx({ nodeId: "3:1", w: 10 });
    await resize(c);
    expect(n.boundVariables.minHeight).toBeUndefined();
    expect(c.warnings.join(" ")).toMatch(/"minHeight" lost its variable binding/);
  });
});
