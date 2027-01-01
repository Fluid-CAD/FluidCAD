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
  lines.push('- **Drawings** - The sheets, views, section, detail and auxiliary views, dimensions, centerlines and notes of a drawing file, imported from `fluidcad/drawing`');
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

/** The methods every dimension of a sheet has (`DimensionBase`): where its value goes and how it is stated. */
function dimensionMethods(what: string): string {
  const frame = what === 'the dimension line'
    ? '`u` slides the value along the dimension line from its middle, and `v` is how far the dimension line stands off what it measures: positive is above the measured span, or to its left.'
    : what === 'the circle'
      ? 'On a circle seen along its axis the value sits `(u, v)` from the centre, across and up the sheet, and the leader turns to pass through it. A diameter across a cylinder seen from the side reads them as a linear dimension does: `u` along the dimension line from its middle, `v` how far the line stands off.'
      : 'The value sits `u` out along the bisector of the measured angle from its corner and `v` to its side, and the arc is drawn through it.';
  return `
### labelAt()

\`\`\`ts
labelAt(u: number, v: number): this
\`\`\`

Places the value, in the dimension's own frame, so the placement follows the geometry when the part changes or the view moves. Both numbers are millimetres of paper, whatever the view's scale. ${frame} Without it the sheet places the value: outside its view, clear of the other views, dimensions, notes, labels and letters, and again in every render, so it moves out when the part grows and may move when a dimension is added beside it. \`.labelAt()\` pins it: the value stays where it was put, and what the sheet places keeps clear of it.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`u\` | \`number\` | Millimetres of paper, in the dimension's frame |
| \`v\` | \`number\` | Millimetres of paper, in the dimension's frame |

### precision()

\`\`\`ts
precision(decimals: number): this
\`\`\`

How many decimals the value is stated to, every one of them written: \`.precision(2)\` states 12.5 as "12.50". Without it a value has its unit's usual decimals at most, and no zeros at its end.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`decimals\` | \`number\` | A whole number from 0 to 8 |

### prefix()

\`\`\`ts
prefix(text: string): this
\`\`\`

What is written before the value, and before its ⌀ or R: \`.prefix('4× ')\` states "4× ⌀6".

| Parameter | Type | Description |
|-----------|------|-------------|
| \`text\` | \`string\` | One line of text |

### suffix()

\`\`\`ts
suffix(text: string): this
\`\`\`

What is written after the value: \`.suffix(' H7')\` states "⌀12 H7".

| Parameter | Type | Description |
|-----------|------|-------------|
| \`text\` | \`string\` | One line of text |

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the dimension's row in the timeline. One with no name is "Dimension 1", "Diameter 1", "Radius 1", "Angle 1", … by its kind.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The row's name |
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

A projected view takes its parent's scale, hidden lines, tangent edges and centerlines unless it sets its own.

A [\`SectionView\`](/docs/api/types/section-view), a [\`DetailView\`](/docs/api/types/detail-view) and an [\`AuxiliaryView\`](/docs/api/types/auxiliary-view) are views too: each has the methods of this page beside its own.

The view is also how a dimension, a centerline or a note names the part's geometry: \`feature()\`, \`edges()\`, \`faces()\` and \`exposed()\` return a [\`ViewReference\`](/docs/api/types/view-reference) and do not chain on. See [References](/docs/drawings/references).

## Methods

### at()

\`\`\`ts
at(x: number, y: number): this
\`\`\`

Places the view: where the part's origin, seen in this view, lands on the sheet, in paper millimetres from the bottom-left corner, Y up. A view never placed is centred in its sheet's frame. A projected view stays lined up with its parent: only \`x\` counts for a view on the left or the right, only \`y\` for one above or below. One never placed sits 20 mm from its parent's edge, and further out along the same line where another view or the title block is in the way.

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

Whether a projected view, a section view or an auxiliary view stays lined up with its parent. Lined up — the default, and \`.aligned(true)\` — \`.at(x, y)\` moves it along the line between the two only. \`.aligned(false)\` frees it: \`.at(x, y)\` then places it anywhere on the sheet, both numbers counting, while it still shows the same face and still takes its parent's scale, hidden lines and tangent edges. Freed and never placed, it sits where a lined up one would. Not for a \`view()\` or a detail view, which are lined up with nothing.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`false\` frees the view from its parent's line; \`true\` lines it up again |

### centerlines()

\`\`\`ts
centerlines(show?: boolean): this
\`\`\`

Whether the view draws centerlines and center marks by itself: a center mark on every whole cylinder it sees along its axis, such as a hole or a boss, and a centerline along every one it sees from the side. On when never set. [\`centerline()\`](/docs/api/features/drawing/centerline) and [\`centerMark()\`](/docs/api/features/drawing/centerMark) draw what this leaves out.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`show\` | \`boolean\` | \`true\` (the default) draws them, \`false\` leaves them out *(optional)* |

### crop()

\`\`\`ts
crop(shape: { center: [number, number]; radius: number } | { from: [number, number]; to: [number, number] }, options?: { boundary?: boolean }): this
\`\`\`

Shows only what lies inside a circle or a rectangle of the view: a partial view. The shape is in the view's plane, in the model's unit, from where the model's origin is seen. The curves are cut where they cross it, and a section's hatch with them. No boundary is drawn unless \`{ boundary: true }\` asks for one: a narrow unbroken line round what is kept. A view has one crop: a second call replaces the first. A crop that holds nothing of the view is the view's error. See the [guide](/docs/drawings/auxiliary-crop-break#cropped-views).

\`\`\`js
projectedView(front, 'right').crop({ from: [-10, 0], to: [10, 30] });
auxiliaryView(front, [58, 12], [40, 30]).crop({ center: [0, 20], radius: 25 }, { boundary: true });
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`shape\` | \`{ center, radius }\` \\| \`{ from, to }\` | A circle, by its centre \`[x, y]\` and a radius greater than 0, or a rectangle, by two opposite corners |
| \`options.boundary\` | \`boolean\` | \`true\` draws the shape round what is kept; \`false\` when left out *(optional)* |

### break()

\`\`\`ts
break(spec: { from: number; to: number; direction?: 'horizontal' | 'vertical'; gap?: number }): this
\`\`\`

Leaves a strip of the view out and closes the two sides up: a long part drawn short. A break line is drawn on either side of the blank. A dimension across the break still states the model's length; what lies in the strip is not in the view. Several breaks are several calls; two along one direction may not overlap. See the [guide](/docs/drawings/auxiliary-crop-break#broken-views).

\`\`\`js
view(shaft, 'front').break({ from: 40, to: 160 });
view(column, 'front').break({ from: 30, to: 200, direction: 'vertical', gap: 4 });
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`spec.from\`, \`spec.to\` | \`number\` | The two sides of the strip left out: two different coordinates of the view's plane, in the model's unit, from where the model's origin is seen |
| \`spec.direction\` | \`'horizontal' \\| 'vertical'\` | The way the view gets shorter: \`'horizontal'\` (the default) leaves out what lies between two coordinates across the paper, \`'vertical'\` between two heights *(optional)* |
| \`spec.gap\` | \`number\` | The blank left between the two sides, in millimetres of paper, 0 or more; the sheet's own (\`section.breakGap\` of its style, 6) when left out *(optional)* |

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the view's row in the timeline. A view with no name is "View 1", "Projected view 1", ….

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The view's name |

### feature()

\`\`\`ts
feature(name: string): ViewFeature
\`\`\`

A feature of the part the view draws, for naming its geometry: \`front.feature('Boss').endEdges()\`. Returns a [\`ViewFeature\`](/docs/api/types/view-feature), which answers the feature's own buckets. The name is looked up when the annotation builds: a name the part does not have, or has twice, leaves that annotation's row dangling.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`name\` | \`string\` | The feature's \`.name()\`, else its numbered label in the part's timeline (\`'Extrude 2'\`) |

### edges()

\`\`\`ts
edges(...filters: EdgeFilter[]): ViewReference
\`\`\`

Edges of the whole part the view draws, by [edge filter](/docs/api/filters/edge-filter): for geometry no feature's bucket names, and for a part with no features, such as a STEP import. The least durable reference: prefer \`feature()\`.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`filters\` | \`EdgeFilter[]\` | \`edge()\` filters from \`fluidcad/filters\` |

### faces()

\`\`\`ts
faces(...filters: FaceFilter[]): ViewReference
\`\`\`

Faces of the whole part the view draws, by [face filter](/docs/api/filters/face-filter): as \`edges()\`.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`filters\` | \`FaceFilter[]\` | \`face()\` filters from \`fluidcad/filters\` |

### exposed()

\`\`\`ts
exposed(name: string): ViewReference
\`\`\`

What the part published under \`name\` with [\`expose()\`](/docs/api/features/assembly/expose). It reads the exposure and changes nothing in the part.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`name\` | \`string\` | The name of one of the part's \`expose()\` statements |
`,

  SectionView: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A section of a view, returned by sectionView()."
---

# ${type.displayName}

A section of a view, returned by [\`sectionView()\`](/docs/api/features/drawing/sectionView): the model its parent draws, cut along a line of the parent by the plane through that line along the parent's line of sight, and seen square to the cut. Every method returns the view, so they chain. See the [guide](/docs/drawings/section-views).

A section view is a [\`DrawingView\`](/docs/api/types/drawing-view): \`at()\`, \`scale()\`, \`hiddenLines()\`, \`tangentEdges()\`, \`centerlines()\`, \`aligned()\`, \`crop()\`, \`break()\`, \`name()\` and the references \`feature()\`, \`edges()\`, \`faces()\` and \`exposed()\` work on it as on any view. It takes its parent's scale, tangent edges and centerlines unless it sets its own, and draws no hidden lines unless \`.hiddenLines(true)\` asks. \`rotate()\` and \`configuration()\` are refused: turn the parent, or set the configuration on it. A section with no name is "Section view 1", "Section view 2", ….

Which kind of section it is follows from the points and from one of \`stepped()\`, \`half()\` and \`unfolded()\`; a view is one of them.

| Kind | Written as |
|------|------------|
| Full | \`.through(point)\` with \`.vertical()\` or \`.horizontal()\`, or \`.through(a, b)\` |
| Offset | \`.through(...)\` with four points or more, the corners of a stepped line, or \`.through(...).stepped()\` with points the cut passes through |
| Half | \`.through(...)\` with one point or two, and \`.half()\` |
| Unfolded (the aligned section of drafting practice) | \`.through(...)\` with three points or more, and \`.unfolded()\` |
| From the part | \`.section(name)\`, with none of the others |

## Methods

### through()

\`\`\`ts
through(...points: ([number, number] | ViewReference)[]): this
\`\`\`

Where the section cuts. One point, with \`.vertical()\` (the default) or \`.horizontal()\`, is a line through it; two points are the line itself, and the ends it is drawn between. The cut runs through the whole model whatever the length of the line. Four points or more are the corners of a stepped line: the stretches cut and step in turn, the cutting ones parallel and the steps square to them, ending on one that cuts.

\`\`\`js
sectionView(front).through([0, 0]).vertical();
sectionView(front).through([-40, 10], [40, 10]);
sectionView(front).through(front.feature('Bore').internalFaces()).horizontal();
sectionView(top).through([-10, 18], [40, 18], [40, -18], [110, -18]);
\`\`\`

The section is seen to the left of the line as it runs from its first point to its second.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`points\` | \`[number, number]\` \\| [\`ViewReference\`](/docs/api/types/view-reference) | Each \`[x, y]\` in the parent's plane, in the model's unit, from where the model's origin is seen, X to the right and Y up on the paper; or a reference of the parent view, which stands for one point of what it names (a circle's centre, the middle of an edge, a \`.center()\`), so the cut follows the model |

### vertical()

\`\`\`ts
vertical(): this
\`\`\`

A line through one point runs up the paper: the section is seen from the right, looking left. The default. With \`.stepped()\`: the stepped line runs up the paper. Not with two points or more otherwise, which already say which way the line runs.

### horizontal()

\`\`\`ts
horizontal(): this
\`\`\`

A line through one point runs across the paper: the section is seen from above, looking down. With \`.stepped()\`: the stepped line runs across the paper.

### flip()

\`\`\`ts
flip(on?: boolean): this
\`\`\`

Looks the other way: the arrows turn round, the other half of the model is kept, and a section lined up with its parent moves to the other side of it. A half section keeps its cut and is seen from the other side.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`true\` (the default) looks the other way *(optional)* |

### stepped()

\`\`\`ts
stepped(on?: boolean): this
\`\`\`

An offset section through the points of \`.through()\`: the cutting line runs up the paper (\`.vertical()\`, the default) or across it (\`.horizontal()\`), passes through each point in turn and steps sideways halfway between one and the next. The points are usually references, so the cut follows the holes it is meant to show. The steps are not drawn in the section.

\`\`\`js
sectionView(top).through(top.feature('Bore').internalFaces(), top.feature('Holes').internalFaces(0)).stepped().horizontal();
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`true\` (the default) works the corners out from the points *(optional)* |

### half()

\`\`\`ts
half(which?: 'end' | 'start' | boolean): this
\`\`\`

A half section: the cut runs only from the line's middle (the point of a line through one point, half-way between two) to its end, so a quarter of the model is taken away and the other half of the view shows the outside, with a centerline where the two meet. The line's end is where it runs to: up the paper when \`.vertical()\`, to the left when \`.horizontal()\`, the second of two points. \`.flip()\` looks at the same cut from the other side and does not change which half is cut. Only for a straight line: one point or two.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`which\` | \`'end' \\| 'start' \\| boolean\` | \`'end'\` (the default, also \`true\`) cuts from the middle to the line's end, \`'start'\` the other half, \`false\` is a full section *(optional)* |

### unfolded()

\`\`\`ts
unfolded(on?: boolean): this
\`\`\`

Every stretch of a line with a bend cuts, each is seen square to itself, and the pictures are laid side by side along the first stretch, as if the cut were unfolded flat about each corner. The view is as wide as the stretches are long together. Takes three points or more. This is what drafting practice calls an aligned section; it is named \`unfolded\` because \`aligned()\` already says whether a view is lined up with its parent.

\`\`\`js
sectionView(front).through([0, 40], [0, 0], [28, -28]).unfolded();
\`\`\`

An unfolded section can leave out or draw twice what lies in the wedge behind a corner of the line.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`true\` (the default) unfolds the cut *(optional)* |

### section()

\`\`\`ts
section(name: string): this
\`\`\`

Cuts where a [\`section()\`](/docs/api/features/utilities/section) statement of the part cuts: the plane saved under \`name\`, moved by its offset, seen from the side the statement keeps. The statement has to be written at the top level of the part, and its plane has to be square to the parent view: seen edge-on in it, as a line. The cut follows the plane when the part moves it. Not together with \`through()\`, \`vertical()\`, \`horizontal()\`, \`stepped()\`, \`unfolded()\` or \`half()\`.

\`\`\`js
sectionView(front).section('A-A');
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`name\` | \`string\` | The name of one of the part's \`section()\` statements |

### label()

\`\`\`ts
label(text: string): this
\`\`\`

The letter the section is named with, at the cutting line and under the view: \`A–A\`, or \`SECTION A–A\` on a sheet whose standard is \`'asme'\`; the label also states the view's scale when it is not its parent's. Without it the drawing hands out the next letter no section or detail has: \`A\`, \`B\`, … without \`I\`, \`O\` and \`Q\`.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`text\` | \`string\` | The letter, on one line |

### hatch()

\`\`\`ts
hatch(pattern?: { angle?: number; spacing?: number } | boolean): this
\`\`\`

How the cut faces are hatched. Left out, the sheet's own: 45° and 3 mm, or \`section.hatchAngle\` and \`section.hatchSpacing\` of its style. Every body is hatched with the one pattern.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`pattern.angle\` | \`number\` | Degrees counter-clockwise from the paper's X axis; the sheet's own when left out *(optional)* |
| \`pattern.spacing\` | \`number\` | Millimetres of paper between lines, greater than 0; the sheet's own when left out *(optional)* |
| \`pattern\` | \`boolean\` | \`false\` leaves the cut faces blank; \`true\` is the sheet's own pattern again |

## Placement

The view is lined up with its parent across the cutting line, on the side the sheet's projection puts a view seen that way (first angle: where the arrows point; third angle: behind them), 20 mm from the parent's edge unless \`.at(x, y)\` moves it along that line. \`.aligned(false)\` frees it: \`.at(x, y)\` then places it anywhere.

## What can be referenced

A dimension, a centerline or a note on a section names the part's own features, as on any view: \`a.feature('Bore').internalFaces()\`. The faces the cut itself makes are not features of the part and cannot be named. A reference to something the cut took away leaves its annotation dangling: "… is not visible in this view. The cut took it away, or the view does not draw it: dimension it in a view that shows it."

## Errors

A section that cannot be built is an error on its own row, and the rest of the sheet is drawn. Among them:

| Message | When |
|---------|------|
| \`sectionView(): nothing says where it cuts.\` | Neither \`through()\` nor \`section()\` |
| \`sectionView(): the cutting line does not pass through the model.\` | The cut meets no solid |
| \`sectionView(): two points already say which way the line runs — .vertical() is for a line through one point.\` | \`vertical()\` or \`horizontal()\` with two points or more and no \`stepped()\` |
| \`sectionView(): .stepped(), .unfolded() and .half() are three kinds of section — a view is one of them.\` | Two of them on one view |
| \`sectionView(): the part 'Name' has no section('A-A').\` | \`section(name)\` names no \`section()\` at the top level of the part |
| \`sectionView(): section('A-A') is not square to this view — its plane has to be seen edge-on, as a line, in the view it cuts.\` | The part's plane is not seen as a line in the parent |

## Limits

- A section of a section cuts the whole model again: the first cut is not kept.
- One hatch pattern for all the bodies of the part.
- A cutting line through two stated points is not lengthened: its letters stand at the ends given. One through a single point, or a stepped one, is lengthened until its arrow and letter are clear.
`,

  DetailView: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A detail of a view, returned by detailView()."
---

# ${type.displayName}

A detail of a view, returned by [\`detailView()\`](/docs/api/features/drawing/detailView): what the parent draws inside a circle or a rectangle, drawn larger elsewhere on the sheet. Every method returns the view, so they chain. See the [guide](/docs/drawings/detail-views).

A detail view is a [\`DrawingView\`](/docs/api/types/drawing-view): \`scale()\`, \`hiddenLines()\`, \`tangentEdges()\`, \`centerlines()\`, \`crop()\`, \`break()\`, \`name()\` and the references \`feature()\`, \`edges()\`, \`faces()\` and \`exposed()\` work on it as on any view. Its scale is twice its parent's unless \`.scale(paper, model)\` states one; hidden lines, tangent edges and centerlines are the parent's unless set. \`rotate()\`, \`configuration()\` and \`aligned()\` are refused: a detail is lined up with nothing. A detail with no name is "Detail view 1", "Detail view 2", ….

The parent shows the circle or the rectangle with the detail's letter beside it; the detail has its boundary drawn round it and a label under it that states its scale: \`B (2 : 1)\`, or \`DETAIL B  SCALE 2 : 1\` on a sheet whose standard is \`'asme'\`. A detail of a section is hatched as the section is. Nothing is projected for a detail: its curves are the parent's, cut where they cross the boundary.

## Methods

### circle()

\`\`\`ts
circle(center: [number, number] | ViewReference, radius: number): this
\`\`\`

The part of the parent the detail shows, as a circle.

\`\`\`js
detailView(front).circle([30, 12], 8);
detailView(front).circle(front.feature('Bore').internalFaces(), 10);
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`center\` | \`[number, number]\` \\| [\`ViewReference\`](/docs/api/types/view-reference) | \`[x, y]\` in the parent's plane, in the model's unit, from where the model's origin is seen; or a reference of the parent view, which stands for one point of what it names |
| \`radius\` | \`number\` | A model length, greater than 0 |

### rectangle()

\`\`\`ts
rectangle(from: [number, number] | ViewReference, to: [number, number] | ViewReference): this
\`\`\`

The part of the parent the detail shows, as a rectangle instead of a circle. The later of \`circle()\` and \`rectangle()\` counts.

\`\`\`js
detailView(front).rectangle([20, 0], [45, 14]);
\`\`\`

| Parameter | Type | Description |
|-----------|------|-------------|
| \`from\`, \`to\` | \`[number, number]\` \\| [\`ViewReference\`](/docs/api/types/view-reference) | Two opposite corners, each \`[x, y]\` in the parent's plane or a reference of the parent view; not in one line across or up the paper |

### at()

\`\`\`ts
at(x: number, y: number): this
\`\`\`

Where the middle of the circle or the rectangle lands on the sheet, in paper millimetres from the bottom-left corner, Y up. Both numbers count. A detail never placed sits to the right of its parent, 20 mm from its edge, level with the circle on the parent, further to the right where another view is in the way, and at the nearest free place where that line has no room.

### label()

\`\`\`ts
label(text: string): this
\`\`\`

The letter the detail is named with, at its circle on the parent and under the view. Without it the drawing hands out the next letter no section or detail has; sections and details share the drawing's letters.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`text\` | \`string\` | The letter, on one line |

## Errors

| Message | When |
|---------|------|
| \`detailView(): nothing says what it shows.\` | Neither \`circle()\` nor \`rectangle()\` |
| \`detailView(): the circle holds nothing of the parent view.\` | The circle (or \`the rectangle\`) lies off the part |
| \`detailView(): the two corners of the rectangle are in one line.\` | The corners share an X or a Y |
`,

  AuxiliaryView: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "An auxiliary view, returned by auxiliaryView()."
---

# ${type.displayName}

An auxiliary view, returned by [\`auxiliaryView()\`](/docs/api/features/drawing/auxiliaryView): the model seen square to a straight edge of its parent view, so a face the parent sees edge-on and at a slant is seen from the front, at its true size. Every method returns the view, so they chain. See the [guide](/docs/drawings/auxiliary-crop-break#auxiliary-views).

An auxiliary view is a [\`DrawingView\`](/docs/api/types/drawing-view): \`at()\`, \`scale()\`, \`hiddenLines()\`, \`tangentEdges()\`, \`centerlines()\`, \`aligned()\`, \`crop()\`, \`break()\`, \`name()\` and the references \`feature()\`, \`edges()\`, \`faces()\` and \`exposed()\` work on it as on any view. It takes its parent's scale, hidden lines, tangent edges and centerlines unless it sets its own. \`rotate()\` and \`configuration()\` are refused. A view with no name is "Auxiliary view 1", "Auxiliary view 2", ….

The view is the parent's, folded about the edge: it sits lined up with its parent square to the edge, on the side the sheet's projection puts a view seen that way, 20 mm from the parent's edge unless \`.at(x, y)\` moves it along that line; \`.aligned(false)\` frees it. The whole model is drawn: [\`crop()\`](/docs/api/types/drawing-view#crop) keeps the part the view is for. Nothing is drawn on the parent for it: no arrow and no letter.

## Methods

### flip()

\`\`\`ts
flip(on?: boolean): this
\`\`\`

Looks the other way. A view folded about a referenced edge looks at the model from outside, from the side of the edge away from the middle of the parent; one folded about two points looks to the left of the line from the first to the second. Flipped, each looks from the other side and sits on the other side of its parent.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`on\` | \`boolean\` | \`true\` (the default) looks the other way *(optional)* |

## Errors

| Message | When |
|---------|------|
| \`auxiliaryView(): one point is no edge — give a reference to something straight in the parent, or two points.\` | One \`[x, y]\` after the parent |
| \`auxiliaryView(): … is one point in the parent view — an auxiliary view is folded about something straight there.\` | The reference is seen as a point, or as a cylinder from the side, in the parent |
| \`auxiliaryView(): the two points of the edge are the same point.\` | Two points in one place |
`,

  ViewReference: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "Geometry of a view's part, named for a dimension, a centerline or a note."
---

# ${type.displayName}

Geometry of a view's part, named for a dimension, a centerline or a note: what [\`view.feature(name).<bucket>()\`](/docs/api/types/view-feature), \`view.edges(filter)\`, \`view.faces(filter)\` and \`view.exposed(name)\` of a [\`DrawingView\`](/docs/api/types/drawing-view) return. See the [guide](/docs/drawings/references).

A reference is a name, not geometry. Nothing is looked up until the annotation that holds it builds, and nothing is selected or changed in the part. A reference that names nothing when the annotation builds leaves the annotation's row dangling.

\`\`\`js
dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges());
diameter(top.feature('Bore').internalFaces());
dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center());
\`\`\`

## Methods

Each returns a new reference narrowed to one point, as the same methods do on a selection in a part file.

### start()

\`\`\`ts
start(): ViewReference
\`\`\`

The start of the edge the reference names: its first, when it names several.

### end()

\`\`\`ts
end(): ViewReference
\`\`\`

The end of the edge the reference names: its first, when it names several.

### center()

\`\`\`ts
center(): ViewReference
\`\`\`

The centre of the edge or the face the reference names: a circle's centre, a point on a cylinder's axis, the middle of anything else.
`,

  ViewFeature: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A feature of a view's part, returned by view.feature(name), for naming its geometry."
---

# ${type.displayName}

A feature of a view's part, returned by \`feature(name)\` of a [\`DrawingView\`](/docs/api/types/drawing-view). It answers the feature's own bucket accessors, with the indices and filters they take in a part file, each returning a [\`ViewReference\`](/docs/api/types/view-reference). There is nothing else on it. See the [guide](/docs/drawings/references).

\`\`\`js
front.feature('Base').startFaces();                      // every face of the bucket
top.feature('Holes').internalFaces(0);                   // one of them, by index
front.feature('Body').sideFaces(face().onPlane('xy'));   // those a filter keeps
\`\`\`

## Methods

\`\`\`ts
startEdges(...args: (number | EdgeFilter)[]): ViewReference
endEdges(...args: (number | EdgeFilter)[]): ViewReference
sideEdges(...args: (number | EdgeFilter)[]): ViewReference
capEdges(...args: (number | EdgeFilter)[]): ViewReference
internalEdges(...args: (number | EdgeFilter)[]): ViewReference
boundaryEdges(...args: (number | EdgeFilter)[]): ViewReference
edges(...args: (number | EdgeFilter)[]): ViewReference
startFaces(...args: (number | FaceFilter)[]): ViewReference
endFaces(...args: (number | FaceFilter)[]): ViewReference
sideFaces(...args: (number | FaceFilter)[]): ViewReference
capFaces(...args: (number | FaceFilter)[]): ViewReference
internalFaces(...args: (number | FaceFilter)[]): ViewReference
bendFaces(...args: (number | FaceFilter)[]): ViewReference
faces(...args: (number | FaceFilter)[]): ViewReference
\`\`\`

A bucket a custom feature declares is read the same way, by its accessor's name.

Which of these a feature answers depends on the feature: an extrude or a cut has start, end, side, cap and internal buckets, and a feature with no buckets of its own, such as a fillet, has none. A bucket the feature does not have leaves the annotation's row dangling, and the row's message lists the ones it has. For geometry no bucket names, use \`edges(filter)\` or \`faces(filter)\` of the view.
`,

  DrawingDimension: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A linear dimension on a sheet, returned by dimension()."
---

# ${type.displayName}

A linear dimension on a sheet, returned by [\`dimension()\`](/docs/api/features/drawing/dimension). Every method returns the dimension, so they chain. See the [guide](/docs/drawings/dimensions).

## Methods

### horizontal()

\`\`\`ts
horizontal(): this
\`\`\`

Measures across the paper: the distance between the two references from left to right, whatever lies between them up and down.

### vertical()

\`\`\`ts
vertical(): this
\`\`\`

Measures up the paper.

### aligned()

\`\`\`ts
aligned(): this
\`\`\`

Measures along the line between two points, or square to a line. This is what a dimension does when no orientation is set.
${dimensionMethods('the dimension line')}`,

  RadialDimension: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A diameter or a radius dimension on a sheet, returned by diameter() and radius()."
---

# ${type.displayName}

A diameter or a radius dimension on a sheet, returned by [\`diameter()\`](/docs/api/features/drawing/diameter) and [\`radius()\`](/docs/api/features/drawing/radius). Every method returns the dimension, so they chain. See the [guide](/docs/drawings/dimensions).

## Methods
${dimensionMethods('the circle')}`,

  AngularDimension: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "An angle dimension on a sheet, returned by angle()."
---

# ${type.displayName}

An angle dimension on a sheet, returned by [\`angle()\`](/docs/api/features/drawing/angle). Every method returns the dimension, so they chain. See the [guide](/docs/drawings/dimensions).

## Methods

### supplement()

\`\`\`ts
supplement(): this
\`\`\`

Measures the angle beside the one that holds both lines, what is left of a half turn: the 45° of a ramp that meets a floor at 135°.
${dimensionMethods('the angle')}`,

  Centerline: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A centerline or a center mark on a view, returned by centerline() and centerMark()."
---

# ${type.displayName}

A centerline or a center mark on a view, returned by [\`centerline()\`](/docs/api/features/drawing/centerline) and [\`centerMark()\`](/docs/api/features/drawing/centerMark). See the [guide](/docs/drawings/centerlines).

## Methods

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the row in the timeline. One with no name is "Centerline 1", "Center mark 1", ….

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The row's name |
`,

  Note: (type) => `---
sidebar_position: ${type.sidebarPosition}
title: "${type.displayName}"
description: "A note on a sheet, returned by note()."
---

# ${type.displayName}

A note on a sheet, returned by [\`note()\`](/docs/api/features/drawing/note). Every method returns the note, so they chain. See the [guide](/docs/drawings/notes).

## Methods

### at()

\`\`\`ts
at(x: number, y: number): this
\`\`\`

Places the note: where its first line starts, on its baseline, in paper millimetres from the sheet's bottom-left corner, Y up. Further lines follow below. Without it a note with a leader is put outside the view it points into, and one without a leader in the top-left corner of the sheet's frame.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`x\` | \`number\` | Millimetres from the left edge of the paper |
| \`y\` | \`number\` | Millimetres from the bottom edge of the paper |

### leader()

\`\`\`ts
leader(reference: ViewReference): this
\`\`\`

Points the note at geometry of a view on the same sheet: an arrowhead on a point, on the middle of an edge, or on the rim of a circle or a hole; a dot on a face seen from the front. A reference that names nothing, or geometry its view does not show, leaves the note dangling.

| Parameter | Type | Description |
|-----------|------|-------------|
| \`reference\` | [\`ViewReference\`](/docs/api/types/view-reference) | What the leader points at |

### name()

\`\`\`ts
name(value: string): this
\`\`\`

Names the note's row in the timeline. A note with no name is "Note 1", "Note 2", ….

| Parameter | Type | Description |
|-----------|------|-------------|
| \`value\` | \`string\` | The note's name |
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
