import {
  FeatureEntry, TypeEntry, FilterEntry, ConstraintGroup,
  resolveTypeName, typeSlug, hasTypePage, getInheritanceChain,
  optionsTypeProperties, OptionsProperty,
} from './api-doc-config.ts';

export interface SignatureInfo {
  description: string;
  params: ParamInfo[];
  returnType: string;
  isPlaneVariant: boolean;
}

export interface ParamInfo {
  name: string;
  type: string;
  description: string;
  optional: boolean;
}

export interface MethodInfo {
  name: string;
  description: string;
  params: ParamInfo[];
  returnType: string;
  signatures: string[];
}

export interface ExampleFile {
  importName: string;
  relativePath: string;
  screenshotPath?: string;
}

function escapeForTable(text: string): string {
  return cleanDescription(text).replace(/\|/g, '\\|').replace(/\n/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function cleanDescription(text: string): string {
  // Strip leading "- " from @param descriptions
  let cleaned = text.replace(/^-\s+/, '');
  // Resolve {@link Foo} to just Foo
  cleaned = cleaned.replace(/\{@link\s+([^}]+)\}/g, '$1');
  return cleaned;
}

function escapeAngleBrackets(text: string): string {
  return text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatParamType(raw: string): string {
  // Inline object types: wrap in code backticks and escape pipe for table cells
  if (raw.includes('{')) {
    return '`' + raw.replace(/\|/g, '\\|') + '`';
  }

  // Handle array types like "(number | FaceFilterBuilder)[]" — before the
  // union split, which would cut it at its inner bar
  const parenArrayMatch = raw.match(/^\((.+)\)\[\]$/);
  if (parenArrayMatch) {
    return `(${formatParamType(parenArrayMatch[1])})[]`;
  }

  // Handle union types like "number | FaceFilterBuilder"
  if (raw.includes('|')) {
    const parts = raw.split('|').map(p => p.trim());
    return parts.map(p => {
      const display = resolveTypeName(p);
      if (hasTypePage(p)) {
        return `[${escapeAngleBrackets(display)}](/docs/api/types/${typeSlug(display)})`;
      }
      return escapeAngleBrackets(display);
    }).join(' \\| ');
  }

  // Handle simple array types like "ISceneObject[]"
  const simpleArrayMatch = raw.match(/^(.+)\[\]$/);
  if (simpleArrayMatch) {
    return `${formatParamType(simpleArrayMatch[1])}[]`;
  }

  const display = resolveTypeName(raw);
  if (hasTypePage(raw)) {
    return `[${escapeAngleBrackets(display)}](/docs/api/types/${typeSlug(display)})`;
  }
  return escapeAngleBrackets(display);
}

function renderSignatureCode(name: string, sig: SignatureInfo): string {
  const params = sig.params.map(p => {
    const opt = p.optional ? '?' : '';
    const displayType = resolveTypeName(p.type);
    if (p.name.startsWith('...')) {
      // Rest param type already includes [], don't double it
      return `${p.name}: ${displayType}`;
    }
    return `${p.name}${opt}: ${displayType}`;
  }).join(', ');

  const retDisplay = resolveTypeName(sig.returnType);
  return `${name}(${params}): ${retDisplay}`;
}

function renderParamsTable(params: ParamInfo[]): string {
  if (params.length === 0) {
    return '';
  }

  const rows = params.map(p => {
    const name = p.name.startsWith('...') ? p.name : p.name;
    const opt = p.optional ? ' *(optional)*' : '';
    const desc = escapeForTable(p.description) + opt;
    const typeDisplay = formatParamType(p.type);
    return `| \`${name}\` | ${typeDisplay} | ${desc} |`;
  });

  return [
    '| Parameter | Type | Description |',
    '|-----------|------|-------------|',
    ...rows,
  ].join('\n');
}

function renderOptionsTable(properties: OptionsProperty[]): string {
  const rows = properties.map(p => {
    const opt = p.optional ? ' *(optional)*' : '';
    const desc = escapeForTable(p.description) + opt;
    const typeDisplay = formatParamType(p.type);
    return `| \`${p.name}\` | ${typeDisplay} | ${desc} |`;
  });

  return [
    '| Property | Type | Description |',
    '|----------|------|-------------|',
    ...rows,
  ].join('\n');
}

// ── Feature Page ──

export function renderFeaturePage(
  feature: FeatureEntry,
  signatures: SignatureInfo[],
  examples: ExampleFile[],
  sidebarPositionOverride?: number,
): string {
  const nonPlaneSignatures = signatures.filter(s => !s.isPlaneVariant);
  const hasPlaneVariants = signatures.some(s => s.isPlaneVariant);

  // Use first signature's description as page intro
  const introDesc = nonPlaneSignatures[0]?.description || signatures[0]?.description || '';

  const returnLink = feature.returnType.includes(' | ')
    ? feature.returnType.split(' | ').map(part => {
        const display = resolveTypeName(part.trim());
        return hasTypePage(part.trim())
          ? `[**\`${display}\`**](/docs/api/types/${typeSlug(display)})`
          : `**\`${display}\`**`;
      }).join(' \\| ')
    : (() => {
        const returnDisplay = resolveTypeName(feature.returnType);
        return hasTypePage(feature.returnType)
          ? `[**\`${returnDisplay}\`**](/docs/api/types/${typeSlug(returnDisplay)})`
          : `**\`${returnDisplay}\`**`;
      })();

  const lines: string[] = [];

  // Frontmatter
  lines.push('---');
  lines.push(`sidebar_position: ${sidebarPositionOverride ?? feature.sidebarPosition}`);
  lines.push(`title: "${feature.displayName}"`);
  if (introDesc) {
    // The meta description is the first paragraph only — a long JSDoc with
    // tables and examples would otherwise land in the page's <meta>.
    const firstParagraph = introDesc.split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, ' ');
    lines.push(`description: "${escapeForTable(firstParagraph)}"`);
  }
  lines.push('---');
  lines.push('');

  // Imports for examples
  for (const ex of examples) {
    lines.push(`import ${ex.importName} from '!!raw-loader!${ex.relativePath}';`);
  }
  if (examples.length > 0) {
    lines.push(`import CodeBlock from '@theme/CodeBlock';`);
    lines.push('');
  }

  // Title
  lines.push(`# ${feature.displayName}()`);
  lines.push('');

  if (introDesc) {
    lines.push(introDesc);
    lines.push('');
  }

  if (feature.returnType !== 'void') {
    lines.push(`**Returns**: ${returnLink}`);
    lines.push('');
  }

  // Related guide link
  if (feature.relatedGuide) {
    lines.push(':::tip');
    lines.push(`See the [guide](${feature.relatedGuide}) for detailed usage examples.`);
    lines.push(':::');
    lines.push('');
  }

  // Signatures
  lines.push('## Signatures');
  lines.push('');

  const renderedOptionsTypes = new Set<string>();

  for (let i = 0; i < nonPlaneSignatures.length; i++) {
    const sig = nonPlaneSignatures[i];
    lines.push('```ts');
    lines.push(renderSignatureCode(feature.displayName, sig));
    lines.push('```');
    lines.push('');

    if (sig.description) {
      lines.push(sig.description);
      lines.push('');
    }

    const table = renderParamsTable(sig.params);
    if (table) {
      lines.push(table);
      lines.push('');
    }

    // Expand options types into property tables (once per type)
    for (const p of sig.params) {
      const props = optionsTypeProperties[p.type];
      if (props && !renderedOptionsTypes.has(p.type)) {
        // Defer if the next signature also uses this same type
        const nextSig = nonPlaneSignatures[i + 1];
        if (nextSig?.params.some(np => np.type === p.type)) {
          continue;
        }
        renderedOptionsTypes.add(p.type);
        lines.push(`#### ${p.type}`);
        lines.push('');
        lines.push(renderOptionsTable(props));
        lines.push('');
      }
    }

    if (i < nonPlaneSignatures.length - 1) {
      lines.push('---');
      lines.push('');
    }
  }

  if (hasPlaneVariants) {
    lines.push('');
    lines.push(':::note');
    lines.push('All signatures also accept an optional `targetPlane` parameter as the last argument to draw on a specific plane.');
    lines.push(':::');
    lines.push('');
  }

  // Examples
  if (examples.length > 0) {
    lines.push('## Examples');
    lines.push('');

    for (const ex of examples) {
      lines.push(`<CodeBlock language="js">{${ex.importName}}</CodeBlock>`);
      lines.push('');
      if (ex.screenshotPath) {
        lines.push(`![${feature.displayName} example](${ex.screenshotPath})`);
        lines.push('');
      }
    }
  }

  return lines.join('\n');
}

// ── Type Page ──

export interface InheritedMethodGroup {
  parentType: TypeEntry;
  methods: MethodInfo[];
}

export function renderTypePage(
  type: TypeEntry,
  methods: MethodInfo[],
  inheritedGroups: InheritedMethodGroup[],
): string {
  const lines: string[] = [];

  // Frontmatter
  lines.push('---');
  lines.push(`sidebar_position: ${type.sidebarPosition}`);
  lines.push(`title: "${type.displayName}"`);
  const extendsDesc = type.extendsType ? ` Extends ${resolveTypeName(type.extendsType)}.` : '';
  lines.push(`description: "The ${type.displayName} type.${extendsDesc}"`);
  lines.push('---');
  lines.push('');

  // Title
  lines.push(`# ${type.displayName}`);
  lines.push('');

  // Extends
  if (type.extendsType) {
    const parentDisplay = resolveTypeName(type.extendsType);
    if (hasTypePage(type.extendsType)) {
      lines.push(`Extends [\`${parentDisplay}\`](/docs/api/types/${typeSlug(parentDisplay)})`);
    } else {
      lines.push(`Extends \`${parentDisplay}\``);
    }
    lines.push('');
  }

  // Inherited methods in collapsible sections (before own methods)
  for (const group of inheritedGroups) {
    if (group.methods.length === 0) {
      continue;
    }
    const parentDisplay = group.parentType.displayName;
    const parentLink = hasTypePage(group.parentType.name)
      ? `[\`${parentDisplay}\`](/docs/api/types/${typeSlug(parentDisplay)})`
      : `\`${parentDisplay}\``;

    lines.push('');
    lines.push(`<details>`);
    lines.push(`<summary>Inherited from ${parentLink}</summary>`);
    lines.push('');
    renderMethodsList(lines, group.methods);
    lines.push('</details>');
    lines.push('');
  }

  // Own methods
  if (methods.length > 0) {
    lines.push('## Methods');
    lines.push('');
    renderMethodsList(lines, methods);
  }

  if (methods.length === 0 && inheritedGroups.every(g => g.methods.length === 0)) {
    lines.push('*This type has no methods.*');
    lines.push('');
  }

  return lines.join('\n');
}

function renderMethodsList(lines: string[], methods: MethodInfo[]) {
  for (const method of methods) {
    lines.push(`### ${method.name}()`);
    lines.push('');

    for (const sig of method.signatures) {
      lines.push('```ts');
      lines.push(sig);
      lines.push('```');
      lines.push('');
    }

    if (method.description) {
      lines.push(method.description);
      lines.push('');
    }

    // Return type line (skip for 'this' since it's the same type)
    if (method.returnType && method.returnType !== 'this') {
      const retDisplay = resolveTypeName(method.returnType);
      if (hasTypePage(method.returnType)) {
        lines.push(`**Returns**: [\`${retDisplay}\`](/docs/api/types/${typeSlug(retDisplay)})`);
      } else {
        lines.push(`**Returns**: \`${retDisplay}\``);
      }
      lines.push('');
    }

    const table = renderParamsTable(method.params);
    if (table) {
      lines.push(table);
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  }

  // Remove trailing ---
  if (lines[lines.length - 2] === '---') {
    lines.splice(lines.length - 2, 1);
  }
}

// ── Filter Page ──

export function renderFilterPage(
  filter: FilterEntry,
  methods: MethodInfo[],
): string {
  const lines: string[] = [];

  // Frontmatter
  lines.push('---');
  lines.push(`sidebar_position: ${filter.sidebarPosition}`);
  lines.push(`title: "${filter.displayName}"`);
  lines.push(`description: "${filter.factoryDescription}"`);
  lines.push('---');
  lines.push('');

  // Title
  lines.push(`# ${filter.displayName}`);
  lines.push('');
  lines.push(filter.factoryDescription);
  lines.push('');

  // Import example
  lines.push('```ts');
  lines.push(`import { ${filter.factoryName} } from 'fluidcad/filters';`);
  lines.push('```');
  lines.push('');

  // Methods
  lines.push('## Methods');
  lines.push('');

  // Group methods: pair each method with its "not" variant
  const methodMap = new Map<string, MethodInfo>();
  for (const m of methods) {
    methodMap.set(m.name, m);
  }

  const processed = new Set<string>();
  for (const method of methods) {
    if (processed.has(method.name)) {
      continue;
    }

    const isNotVariant = method.name.startsWith('not')
      && method.name[3] === method.name[3]?.toUpperCase();

    if (isNotVariant) {
      // Skip — will be rendered alongside the positive variant
      continue;
    }

    processed.add(method.name);

    // Render positive variant
    lines.push(`### .${method.name}()`);
    lines.push('');

    for (const sig of method.signatures) {
      lines.push('```ts');
      lines.push(sig);
      lines.push('```');
      lines.push('');
    }

    if (method.description) {
      lines.push(method.description);
      lines.push('');
    }

    const table = renderParamsTable(method.params);
    if (table) {
      lines.push(table);
      lines.push('');
    }

    // Find and render "not" variant
    const notName = 'not' + method.name.charAt(0).toUpperCase() + method.name.slice(1);
    const notVariant = methodMap.get(notName);
    if (notVariant) {
      processed.add(notName);
      lines.push(`### .${notName}()`);
      lines.push('');

      for (const sig of notVariant.signatures) {
        lines.push('```ts');
        lines.push(sig);
        lines.push('```');
        lines.push('');
      }

      if (notVariant.description) {
        lines.push(notVariant.description);
        lines.push('');
      }

      const notTable = renderParamsTable(notVariant.params);
      if (notTable) {
        lines.push(notTable);
        lines.push('');
      }
    }

    lines.push('---');
    lines.push('');
  }

  // Also render any remaining "not" variants not paired
  for (const method of methods) {
    if (!processed.has(method.name)) {
      processed.add(method.name);
      lines.push(`### .${method.name}()`);
      lines.push('');

      for (const sig of method.signatures) {
        lines.push('```ts');
        lines.push(sig);
        lines.push('```');
        lines.push('');
      }

      if (method.description) {
        lines.push(method.description);
        lines.push('');
      }

      const table = renderParamsTable(method.params);
      if (table) {
        lines.push(table);
        lines.push('');
      }

      lines.push('---');
      lines.push('');
    }
  }

  // Remove trailing ---
  if (lines[lines.length - 2] === '---') {
    lines.splice(lines.length - 2, 1);
  }

  return lines.join('\n');
}

// ── Constraints Page ──

export interface ConstraintInfo {
  name: string;
  group: ConstraintGroup;
  description: string;
  params: ParamInfo[];
  returnType: string;
}

const constraintGroupHeadings: Record<ConstraintGroup, string> = {
  geometric: 'Geometric constraints',
  dimension: 'Dimensions',
};

// In constraint params tables, ConstraintTarget links to the on-page section.
function formatConstraintParamType(raw: string): string {
  if (raw === 'ConstraintTarget') {
    return '[ConstraintTarget](#constraint-targets)';
  }
  return formatParamType(raw);
}

function renderConstraintParamsTable(params: ParamInfo[]): string {
  if (params.length === 0) {
    return '';
  }
  const rows = params.map(p => {
    const opt = p.optional ? ' *(optional)*' : '';
    const desc = escapeForTable(p.description) + opt;
    return `| \`${p.name}\` | ${formatConstraintParamType(p.type)} | ${desc} |`;
  });
  return [
    '| Parameter | Type | Description |',
    '|-----------|------|-------------|',
    ...rows,
  ].join('\n');
}

export function renderConstraintsPage(
  constraintInfos: ConstraintInfo[],
): string {
  const lines: string[] = [];

  lines.push('---');
  lines.push('sidebar_position: 4');
  lines.push('title: "Constraints"');
  lines.push('description: "Solver constraint statements for 2D sketches — geometric constraints and dimensions."');
  lines.push('---');
  lines.push('');

  lines.push('# Constraints');
  lines.push('');
  lines.push('Constraint statements declare relationships between the entities of a 2D sketch.');
  lines.push('The coordinates written in `line()`, `arc()`, `circle()`, and `point()` statements');
  lines.push('are guesses; the sketch solver moves the entities so every constraint holds.');
  lines.push('Each statement appears in the timeline like any other feature.');
  lines.push('');

  const importNames = constraintInfos.map(c => c.name).join(', ');
  lines.push('```ts');
  lines.push(`import { ${importNames} } from 'fluidcad/constraints';`);
  lines.push('```');
  lines.push('');

  // ── Constraint targets ──
  lines.push('## Constraint targets');
  lines.push('');
  lines.push('Every entity argument accepts a `ConstraintTarget` — one of the following forms:');
  lines.push('');
  lines.push('| Form | Example | Description |');
  lines.push('|------|---------|-------------|');
  lines.push('| Entity statement | `const l = line([0, 0], [40, 0]); horizontal(l)` | A [`SolvedLine`](/docs/api/types/solved-line), [`SolvedArc`](/docs/api/types/solved-arc), [`SolvedCircle`](/docs/api/types/solved-circle), or `point()` statement — the entity itself. |');
  lines.push('| Point accessor | `l.start()`, `l.end()`, `c.center()` | A [`Vertex`](/docs/api/types/vertex) naming one of an entity\'s solver points. `l.mid()` is accepted by `coincident()` only (it lowers to the midpoint constraint). |');
  lines.push('| Datum | `origin()`, `xAxis()`, `yAxis()` | The sketch plane\'s fixed origin point and infinite axis lines — see [origin](/docs/api/features/2d/origin), [xAxis](/docs/api/features/2d/xAxis), [yAxis](/docs/api/features/2d/yAxis). |');
  lines.push('| Fixed reference | `project(bore)`, `p.ref(i)`, `p.ref(i).start()` | A [`Reference`](/docs/api/types/reference) from `project()`/`intersect()` — the statement itself when it produced exactly one edge, a [`ReferenceEntity`](/docs/api/types/reference-entity) via `.ref(i)`, or one of their point accessors. |');
  lines.push('');
  lines.push(':::note');
  lines.push('Datums and fixed references never move. A constraint must reference at least one');
  lines.push('drawn (free) entity — a constraint over only fixed targets is an error.');
  lines.push('Cross-sketch targets are not supported.');
  lines.push(':::');
  lines.push('');

  // ── Function sections, grouped ──
  const groups: ConstraintGroup[] = ['geometric', 'dimension'];
  for (const group of groups) {
    const infos = constraintInfos.filter(c => c.group === group);
    if (infos.length === 0) {
      continue;
    }

    lines.push(`## ${constraintGroupHeadings[group]}`);
    lines.push('');

    for (const c of infos) {
      lines.push(`### ${c.name}()`);
      lines.push('');

      const retDisplay = resolveTypeName(c.returnType);
      const paramStr = c.params.map(p => {
        const opt = p.optional ? '?' : '';
        return `${p.name}${opt}: ${resolveTypeName(p.type)}`;
      }).join(', ');
      lines.push('```ts');
      lines.push(`${c.name}(${paramStr}): ${retDisplay}`);
      lines.push('```');
      lines.push('');

      if (c.description) {
        lines.push(c.description);
        lines.push('');
      }

      if (c.returnType !== 'ISceneObject' && hasTypePage(c.returnType)) {
        lines.push(`**Returns**: [\`${retDisplay}\`](/docs/api/types/${typeSlug(retDisplay)})`);
        lines.push('');
      }

      const table = renderConstraintParamsTable(c.params);
      if (table) {
        lines.push(table);
        lines.push('');
      }

      lines.push('---');
      lines.push('');
    }

    // Remove the group's trailing ---
    if (lines[lines.length - 2] === '---') {
      lines.splice(lines.length - 2, 1);
    }
  }

  return lines.join('\n');
}

// ── Index Page ──

export function renderIndexPage(): string {
  const lines: string[] = [];

  lines.push('---');
  lines.push('sidebar_position: 0');
  lines.push('title: "API Reference"');
  lines.push('description: "FluidCAD API Reference - complete documentation for all features, types, and filters."');
  lines.push('slug: "/api"');
  lines.push('---');
  lines.push('');
  lines.push('# API Reference');
  lines.push('');
  lines.push('Complete API documentation for FluidCAD.');
  lines.push('');
  lines.push('## Features');
  lines.push('');
  lines.push('Functions for creating and manipulating geometry.');
  lines.push('');
  lines.push('- **2D Sketching** - Lines, circles, arcs, rectangles, and other 2D geometry');
  lines.push('- **3D Operations** - Extrude, revolve, loft, sweep, booleans, and modifications');
  lines.push('- **Transforms** - Translate, rotate, mirror, copy, and repeat');
  lines.push('- **Utilities** - Select, color, remove, load, and other utilities');
  lines.push('- **Sheet Metal** - The rules of a sheet metal part, imported from `fluidcad/sheet-metal`');
  lines.push('- **Drawings** - The sheets and views of a drawing file, imported from `fluidcad/drawing`');
  lines.push('');
  lines.push('## Types');
  lines.push('');
  lines.push('Return types from feature functions. These provide methods for further operations on created geometry.');
  lines.push('');
  lines.push('- [**SceneObject**](/docs/api/types/scene-object) - Base type for all scene objects');
  lines.push('- [**Extrude**](/docs/api/types/extrude) - Return type for `extrude()`');
  lines.push('- [**Revolve**](/docs/api/types/revolve) - Return type for `revolve()`');
  lines.push('- [**Loft**](/docs/api/types/loft) - Return type for `loft()`');
  lines.push('- [**Sweep**](/docs/api/types/sweep) - Return type for `sweep()`');
  lines.push('');
  lines.push('## Filters');
  lines.push('');
  lines.push('Filter builders for selecting specific faces and edges.');
  lines.push('');
  lines.push('- [**FaceFilter**](/docs/api/filters/face-filter) - Filter faces by shape, plane, and orientation');
  lines.push('- [**EdgeFilter**](/docs/api/filters/edge-filter) - Filter edges by curve type, plane, and orientation');
  lines.push('');
  lines.push('## Constraints');
  lines.push('');
  lines.push('Solver constraint statements for 2D sketches.');
  lines.push('');
  lines.push('- [**Constraints**](/docs/api/constraints) - Geometric constraints (`coincident()`, `tangent()`, `symmetric()`, ...) and dimensions (`distance()`, `angle()`, `radius()`, `diameter()`)');
  lines.push('');
  lines.push('## Node API');
  lines.push('');
  lines.push('Driving FluidCAD from your own Node script.');
  lines.push('');
  lines.push('- [**FluidCadServer**](/docs/node-api) - Render, inspect, check and export models without the editor, imported from `fluidcad/server/api`');
  lines.push('');

  return lines.join('\n');
}

// ── Custom Type Pages ──

function renderOptionsTypePage(type: TypeEntry, shortDescription: string, bodyDescription: string): string {
  const props = optionsTypeProperties[type.displayName];
  if (!props) {
    return '';
  }

  const rows = props.map(p => {
    const opt = p.optional ? ' *(optional)*' : '';
    const desc = escapeForTable(p.description) + opt;
    const typeDisplay = formatParamType(p.type);
    return `| \`${p.name}\` | ${typeDisplay} | ${desc} |`;
  }).join('\n');

  return `---
sidebar_position: ${type.sidebarPosition}
sidebar_label: "${type.displayName}"
title: "${type.displayName}"
description: "${shortDescription}"
---

# ${type.displayName}

${bodyDescription}

## Properties

| Property | Type | Description |
|----------|------|-------------|
${rows}
`;
}

const customTypePages: Record<string, (type: TypeEntry) => string> = {
  Point2DLike: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A 2D point accepted by sketching functions."
---

# ${type.displayName}

A 2D point used by all sketching functions. Any of the following formats are accepted:

| Format | Example | Description |
|--------|---------|-------------|
| \`[number, number]\` | \`[10, 20]\` | Tuple of x, y coordinates |
| \`number[]\` | \`[10, 20]\` | Array of x, y coordinates |
| \`{ x, y }\` | \`{ x: 10, y: 20 }\` | Object with x, y properties |
| [\`Vertex\`](/docs/api/types/vertex) | \`line(...).end()\` | A vertex returned by a geometry method |
`,

  PointLike: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A 3D point accepted by translate and other 3D operations."
---

# ${type.displayName}

A 3D point used by operations like \`translate()\`. Any of the following formats are accepted:

| Format | Example | Description |
|--------|---------|-------------|
| \`[number, number, number]\` | \`[10, 20, 30]\` | Tuple of x, y, z coordinates |
| \`{ x, y, z }\` | \`{ x: 10, y: 20, z: 30 }\` | Object with x, y, z properties |
`,

  PlaneLike: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A plane reference accepted by 3D operations and sketching functions."
---

# ${type.displayName}

A plane reference used by \`sketch()\`, filters, and other operations. Any of the following formats are accepted:

| Format | Example | Description |
|--------|---------|-------------|
| Standard plane string | \`"xy"\`, \`"xz"\`, \`"yz"\` | The three principal planes |
| Negative plane string | \`"-xy"\`, \`"-xz"\`, \`"-yz"\` | Principal planes with flipped normals |
| Named plane string | \`"top"\`, \`"bottom"\`, \`"front"\`, \`"back"\`, \`"left"\`, \`"right"\` | Descriptive aliases for the principal planes |
| [\`Plane\`](/docs/api/types/plane) | \`plane("xy", 10)\` | A plane object created with \`plane()\` |
| [\`SceneObject\`](/docs/api/types/scene-object) | A face selection | A planar face to use as reference |
`,

  AxisLike: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "An axis reference accepted by revolve and other axis-based operations."
---

# ${type.displayName}

An axis reference used by \`revolve()\` and other axis-based operations. Any of the following formats are accepted:

| Format | Example | Description |
|--------|---------|-------------|
| Standard axis string | \`"x"\`, \`"y"\`, \`"z"\` | The three principal axes |
| [\`Axis\`](/docs/api/types/axis) | \`axis("z", { offsetX: 50 })\` | An axis object created with \`axis()\` |
| Sketch axis datum | [\`xAxis()\`](/docs/api/features/2d/xAxis), [\`yAxis()\`](/docs/api/features/2d/yAxis) | The sketch's own X / Y axis — for \`mirror()\` and \`copy("linear", …)\` inside a sketch, where a bare string means the world axis |
`,

  DirectionInputLike: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A direction, given as an axis or as a plane's normal."
---

# ${type.displayName}

A direction, as \`.direction()\` of a [projected curve](/docs/api/types/projected-curve) takes it: an axis gives its own direction, a plane its normal. A direction is a line, not an arrow — what uses it decides which way along it matters. Any of the following are accepted:

| Format | Example | Description |
|--------|---------|-------------|
| Standard axis string | \`"x"\`, \`"y"\`, \`"z"\` | The three principal axes |
| [\`Axis\`](/docs/api/types/axis) | \`axis("z", { offsetX: 50 })\` | An axis object created with \`axis()\` |
| [\`SceneObject\`](/docs/api/types/scene-object) | \`select(edge().line().first())\` | A straight edge, along its line |
| [\`Connector\`](/docs/api/types/connector) | \`connector("pin", …)\` | The connector's Z axis |
| Standard plane string | \`"xy"\`, \`"xz"\`, \`"yz"\` | The normal of a principal plane |
| [\`Plane\`](/docs/api/types/plane) | \`plane("xy", { rotateX: 30 })\` | The normal of a plane object created with \`plane()\` |
| [\`SceneObject\`](/docs/api/types/scene-object) | \`select(face().planar().first())\` | The normal of a planar face |

A curved edge or face gives no direction and is refused when the feature builds.
`,

  LinearRepeatOptions: (type) => renderOptionsTypePage(type,
    'Options for linear repeat.',
    'Options for [`repeat("linear", ...)`](/docs/api/features/transforms/repeat).',
  ),

  CircularRepeatOptions: (type) => renderOptionsTypePage(type,
    'Options for circular repeat.',
    'Options for [`repeat("circular", ...)`](/docs/api/features/transforms/repeat).',
  ),

  PlaneTransformOptions: (type) => renderOptionsTypePage(type,
    'Options for transforming a plane with offset and rotation.',
    'Options accepted by [`plane()`](/docs/api/features/utilities/plane) to offset and rotate a plane. The offset is applied first. The rotations are around the plane\'s own axes by default — X first, then Y and the normal as the earlier turns left them — which pass through the plane\'s origin, so it tilts in place. With `rotationAxes: \'world\'` they are around the world X, Y and Z axes through the world origin, so an offset plane orbits it.',
  ),

  Sheet: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "One sheet of a drawing, returned by sheet()."
---

# ${type.displayName}

One sheet of a drawing, returned by [\`sheet()\`](/docs/api/features/drawing/sheet). The views written after it, up to the next \`sheet()\`, are on it. See the [guide](/docs/drawings/sheets).

## Methods

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the sheet. The name is shown in the Sheets list and the timeline, and an export takes it to pick the sheet. A sheet with no name is "Sheet 1", "Sheet 2", … by its place in the drawing.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The sheet's name |
`,

  DrawingView: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A view of a part on a sheet, returned by view() and projectedView()."
---

# ${type.displayName}

A view of a part on a sheet, returned by [\`view()\`](/docs/api/features/drawing/view) and [\`projectedView()\`](/docs/api/features/drawing/projectedView). Every method returns the view, so they chain. See the [guide](/docs/drawings/views).

A projected view takes its parent's scale, hidden lines and tangent edges unless it sets its own.

## Methods

### at()

\`\`\`ts
at(x: number, y: number): this
\`\`\`

Places the view: where the part's origin, seen in this view, lands on the sheet, in paper millimetres from the bottom-left corner, Y up. A view never placed is centred in its sheet's frame. A projected view stays lined up with its parent: only \`x\` counts for a view on the left or the right, only \`y\` for one above or below. One never placed sits 20 mm from its parent's edge.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`x\` | \`number\` | Millimetres from the left edge of the paper |
| \`y\` | \`number\` | Millimetres from the bottom edge of the paper |

### scale()

\`\`\`ts
scale(paper: number, model: number): this
\`\`\`

The view's scale, paper to model: \`.scale(1, 2)\` is 1:2, half size; \`.scale(2, 1)\` is 2:1. A ratio of true lengths, whatever unit the part is in. 1:1 when never set.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`paper\` | \`number\` | The length on the paper, greater than 0 |
| \`model\` | \`number\` | The same length on the part, greater than 0 |

### hiddenLines()

\`\`\`ts
hiddenLines(show?: boolean): this
\`\`\`

Whether the edges behind the part are drawn, dashed. On when never set.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`show\` | \`boolean\` | \`true\` (the default) draws them, \`false\` leaves them out *(optional)* |

### tangentEdges()

\`\`\`ts
tangentEdges(mode: 'solid' | 'phantom' | 'hidden'): this
\`\`\`

How the smooth joins between faces, such as the borders of a fillet, are drawn: \`'solid'\` (narrow unbroken lines, the default), \`'phantom'\` (narrow lines of a long dash and two short ones) or \`'hidden'\` (not drawn).

| Parameter | Type | Description |
|-----------|------|-------------|
| \`mode\` | \`'solid' \\| 'phantom' \\| 'hidden'\` | How the smooth joins are drawn |

### rotate()

\`\`\`ts
rotate(degrees: number): this
\`\`\`

Turns the view on the paper, counter-clockwise, about the part's origin. Not for a projected view.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`degrees\` | \`number\` | The angle, in degrees |

### configuration()

\`\`\`ts
configuration(name: string): this
\`\`\`

The row of the part's [\`configurations()\`](/docs/part/configurations) table the view draws. \`'Default'\`, or never set, is the part as its file writes it. Not for a projected view, which draws what its parent draws.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`name\` | \`string\` | The name of a row of the part's configurations |

### aligned()

\`\`\`ts
aligned(on: boolean = true): this
\`\`\`

Whether a projected view stays lined up with its parent. Lined up — the default, and \`.aligned(true)\` — \`.at(x, y)\` moves it along the line between the two only. \`.aligned(false)\` frees it: \`.at(x, y)\` then places it anywhere on the sheet, both numbers counting, while it still shows the same face and still takes its parent's scale, hidden lines and tangent edges. Freed and never placed, it sits where a lined up one would. Not for a \`view()\`, which is lined up with nothing.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`false\` frees the view from its parent's line; \`true\` lines it up again |

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the view's row in the timeline. A view with no name is "View 1", "Projected view 1", ….

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The view's name |
`,

  Vertex: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A lazy-evaluated vertex representing a point on geometry."
---

# ${type.displayName}

A lazy-evaluated vertex representing a point on geometry. Vertices are returned by methods like \`start()\`, \`end()\`, and \`tangent()\` on [\`Geometry\`](/docs/api/types/geometry) types.

Vertices can be passed as a [\`Point2DLike\`](/docs/api/types/point2dlike) to any function that accepts a 2D point, allowing you to reference points on existing geometry.
`,
};

export function getCustomTypePage(type: TypeEntry): string | null {
  const renderer = customTypePages[type.displayName];
  return renderer ? renderer(type) : null;
}
