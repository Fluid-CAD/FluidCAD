import { describe, it, expect, beforeEach } from "vitest";
import { getSceneManager } from "../scene-manager.js";
import sketch from "../core/sketch.js";
import extrude from "../core/extrude.js";
import select from "../core/select.js";
import part from "../core/part.js";
import connector from "../core/connector.js";
import expose from "../core/expose.js";
import insert from "../core/insert.js";
import mate from "../core/mate.js";
import param from "../core/param.js";
import { testRect } from "./helpers/profiles.js";
import { face } from "../filters/index.js";
import { Part } from "../features/part.js";
import { Connector } from "../features/connector.js";
import { AssemblyScene } from "../rendering/assembly-scene.js";
import { implicitMateConnectors } from "../selection/mate-pick.js";
import { SceneObject } from "../common/scene-object.js";

// `connector(definition, 'name', part => source)` at assembly top level: the
// assembly adds a connector to a part it cannot edit (a package's part, a
// generated part). Every variant the assembly builds takes it at the end of
// its own body, and instances carry it as `instance.connectors.<name>`.

/** A definition as `connector(definition, …)` takes it. */
type Definition = { getType(): string };

/** A box with one connector of its own and one exposure, as a package would ship it. */
function buildBlock(): Part {
  return part("block", () => {
    const height = param("Height", 10) as unknown as number;
    sketch("xy", () => { testRect(20, 20); });
    const body = extrude(height);
    connector("base", select(face().planar().onPlane("xy", 0)));
    expose("lid", body.endFaces());
  }) as unknown as Part;
}

function startAssembly(): { def: Definition; scene: AssemblyScene } {
  getSceneManager().startScene();
  const def = buildBlock() as unknown as Definition;
  const scene = getSceneManager().startAssemblyScene();
  return { def, scene };
}

function render(scene: AssemblyScene): void {
  getSceneManager().renderScene(scene);
}

function errors(scene: AssemblyScene): string[] {
  return scene.getAllSceneObjects()
    .filter(o => o.getError())
    .map(o => `${o.getUniqueType()}: ${o.getError()}`);
}

function connectorNamed(instance: { record: { part: Part } }, name: string): Connector {
  return instance.record.part.getNamedConnectors()[name];
}

describe("connector(definition, name, source) — an assembly's connector on a part it inserts", () => {
  beforeEach(() => {
    getSceneManager().startScene();
  });

  it("puts the connector on every instance, framed on the selected face", () => {
    const { def, scene } = startAssembly();
    connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center());
    const a = insert(def as never) as any;
    const b = insert(def as never) as any;
    render(scene);

    expect(errors(scene)).toEqual([]);
    expect(Object.keys(a.connectors).sort()).toEqual(["base", "top"]);
    expect(Object.keys(b.connectors).sort()).toEqual(["base", "top"]);
    const frame = connectorNamed(a, "top").getFrame();
    expect(frame.origin.z).toBeCloseTo(10, 6);
    expect(frame.normal.z).toBeCloseTo(1, 6);
  });

  it("runs once per variant, on that variant's own geometry", () => {
    const { def, scene } = startAssembly();
    connector(def, "top", (p: any) => p.features.lid.center());
    const short = insert(def as never) as any;
    const tall = insert(def as never, { Height: 30 } as never) as any;
    render(scene);

    expect(errors(scene)).toEqual([]);
    expect(connectorNamed(short, "top").getFrame().origin.z).toBeCloseTo(10, 6);
    expect(connectorNamed(tall, "top").getFrame().origin.z).toBeCloseTo(30, 6);
  });

  it("is a mate side like the part's own connectors", () => {
    const { def, scene } = startAssembly();
    connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center());
    const a = insert(def as never) as any;
    const b = insert(def as never) as any;
    mate("fastened", a.connectors.top, b.connectors.base);
    render(scene);

    expect(errors(scene)).toEqual([]);
    const [record] = scene.getMates();
    expect(record.connectorA?.connector.connectorName).toBe("top");
    expect(record.connectorB?.connector.connectorName).toBe("base");
  });

  it("applies the chained rotate, offset and implicit mark to the connector it makes", () => {
    const { def, scene } = startAssembly();
    connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center())
      .offset(0, 0, 5)
      .implicit();
    const a = insert(def as never) as any;
    render(scene);

    expect(errors(scene)).toEqual([]);
    const made = connectorNamed(a, "top");
    expect(made.getFrame().origin.z).toBeCloseTo(15, 6);
    expect(made.isImplicit()).toBe(true);
    expect(made.serialize().implicit).toBe(true);
    expect(connectorNamed(a, "base").isImplicit()).toBe(false);
    expect(connectorNamed(a, "base").serialize().implicit).toBeUndefined();
  });

  it("makes the connector a child of the variant's part", () => {
    const { def, scene } = startAssembly();
    const declared = connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center());
    const a = insert(def as never) as any;
    render(scene);

    expect(declared).toBeDefined();
    const made = connectorNamed(a, "top");
    expect(made.getParent()).toBe(a.record.part);
  });

  it("refuses a declaration that comes after the part was inserted", () => {
    const { def } = startAssembly();
    insert(def as never);
    expect(() => {
      connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center());
    }).toThrow(/before the first insert\(\)/);
  });

  it("refuses a name declared twice on one definition", () => {
    const { def } = startAssembly();
    connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center());
    expect(() => {
      connector(def, "top", () => select(face().planar().onPlane("xy", 0)).center());
    }).toThrow(/already adds a connector named "top"/);
  });

  it("refuses a name the part already uses, at the insert that builds it", () => {
    const { def } = startAssembly();
    connector(def, "base", () => select(face().planar().onPlane("xy", 10)).center());
    expect(() => insert(def as never)).toThrow(/already has a connector named "base"/);
  });

  it("refuses a callback that returns no connector geometry", () => {
    const { def } = startAssembly();
    connector(def, "top", (() => 42) as never);
    expect(() => insert(def as never)).toThrow(/must return what the connector stands on/);
  });

  it("refuses a source that is not a callback", () => {
    const { def } = startAssembly();
    expect(() => {
      connector(def, "top", [0, 0, 10] as never);
    }).toThrow(/third argument is a callback/);
  });

  it("refuses the form inside a part body", () => {
    getSceneManager().startScene();
    const def = buildBlock() as unknown as Definition;
    getSceneManager().startAssemblyScene();
    const host = part("host", () => {
      connector(def, "top", () => select(face().planar()).center());
    });
    expect(() => insert(host as never)).toThrow(/top level of an \*\.assembly\.js file/);
  });
});

describe("Connector.implicit()", () => {
  it("marks a part's own connector and tells it apart from an unmarked twin", () => {
    getSceneManager().startScene();
    let marked!: Connector;
    let plain!: Connector;
    const def = part("marked", () => {
      sketch("xy", () => { testRect(20, 20); });
      extrude(10);
      marked = connector("a", select(face().planar().onPlane("xy", 10))).implicit() as unknown as Connector;
      plain = connector("b", select(face().planar().onPlane("xy", 0))) as unknown as Connector;
    });
    const scene = getSceneManager().startAssemblyScene();
    insert(def as never);
    render(scene);

    expect(marked.isImplicit()).toBe(true);
    expect(plain.isImplicit()).toBe(false);
    expect(marked.serialize().implicit).toBe(true);
    expect("implicit" in JSON.parse(JSON.stringify(plain.serialize()))).toBe(false);
  });
});

describe("implicitMateConnectors — the connectors a scene's mates read that a mate dialog made", () => {
  const at = (obj: unknown, filePath: string, line: number) =>
    (obj as SceneObject).setSourceLocation({ filePath, line, column: 2 });

  it("lists each implicit connector a mate reads once, where its statement stands", () => {
    getSceneManager().startScene();
    const def = part("arm", () => {
      sketch("xy", () => { testRect(20, 20); });
      extrude(10);
      at(connector("c1", select(face().planar().onPlane("xy", 10))).implicit(), "/ws/arm.part.js", 7);
      at(connector("hinge", select(face().planar().onPlane("xy", 0))), "/ws/arm.part.js", 8);
      at(connector("spare", select(face().planar().onPlane("xz", 0))).implicit(), "/ws/arm.part.js", 9);
    });
    const scene = getSceneManager().startAssemblyScene();
    const a = insert(def as never) as any;
    const b = insert(def as never) as any;
    const c = insert(def as never) as any;
    // Two mates read c1; one side is the part's own connector; nothing reads `spare`.
    mate("fastened", a.connectors.c1, b.connectors.hinge);
    mate("fastened", b.connectors.c1, c.connectors.hinge);
    render(scene);

    expect(implicitMateConnectors(scene)).toEqual([
      { name: "c1", filePath: "/ws/arm.part.js", line: 7, column: 2 },
    ]);
  });

  it("lists a connector the assembly declared on a definition at the declaration", () => {
    const { def, scene } = startAssembly();
    const declared = connector(def, "top", () => select(face().planar().onPlane("xy", 10)).center()).implicit();
    // Tests run with no script frame to locate the statement by: stamp it.
    (declared as unknown as { sourceLocation: unknown }).sourceLocation = { filePath: "/ws/rig.assembly.js", line: 4, column: 0 };
    const a = insert(def as never) as any;
    const b = insert(def as never) as any;
    mate("fastened", a.connectors.top, b.connectors.base);
    render(scene);

    expect(implicitMateConnectors(scene)).toEqual([
      { name: "top", filePath: "/ws/rig.assembly.js", line: 4, column: 0 },
    ]);
  });

  it("is empty for an assembly whose mates read only connectors the parts declare", () => {
    const { def, scene } = startAssembly();
    const a = insert(def as never) as any;
    const b = insert(def as never) as any;
    mate("fastened", a.connectors.base, b.connectors.base).flip();
    render(scene);
    expect(implicitMateConnectors(scene)).toEqual([]);
  });
});
