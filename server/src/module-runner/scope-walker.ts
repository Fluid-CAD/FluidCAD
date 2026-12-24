import type { AnyNode } from 'acorn';

/** An identifier that reads or writes a binding of the module's top level or a global. */
export type Reference = {
  node: AnyNode & { name: string };
  parent: AnyNode;
};

/** What {@link ScopeWalker} found in one module. */
export type ScopeFacts = {
  /** The references to the asked-for names that no inner scope shadows. */
  references: Reference[];
  /** `await` expressions of the module's own body, outermost first. */
  topLevelAwaits: AnyNode[];
  /** `for await` loops of the module's own body. */
  topLevelForAwaits: AnyNode[];
  dynamicImports: AnyNode[];
  importMetas: AnyNode[];
  /** Every call, `new` and tagged template. */
  calls: AnyNode[];
  /** Return statements and arrow functions that give back a call's result as it is. */
  tailCallers: AnyNode[];
  /** Class fields whose value is computed. A function or class is not: it takes the field's name. */
  computedFields: AnyNode[];
  /** Every statement list: the module's, a block's, a case's. */
  statementLists: AnyNode[][];
};

/** The names one scope declares. */
class Scope {
  readonly names = new Set<string>();

  constructor(
    readonly parent: Scope | null,
    /** Whether a `var` stops here: a function body, a static block, the module. */
    readonly holdsVars: boolean,
  ) {}

  get varScope(): Scope {
    return this.holdsVars || !this.parent ? this : this.parent.varScope;
  }
}

const NAMED_BY_FIELD = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'ClassExpression', 'Literal']);

/**
 * Finds the uses of a module's imported names, shadowing respected. All
 * declarations are collected before any use is judged, so a use above its
 * hoisted or not-yet-initialised declaration is still a use of that one.
 */
export class ScopeWalker {
  private readonly module = new Scope(null, true);
  private readonly uses: (Reference & { scope: Scope })[] = [];
  private readonly facts: ScopeFacts = {
    references: [], topLevelAwaits: [], topLevelForAwaits: [], dynamicImports: [], importMetas: [], calls: [], tailCallers: [], computedFields: [],
    statementLists: [],
  };
  private functionDepth = 0;

  private constructor(private readonly names: ReadonlySet<string>) {}

  /** The facts of `program`; `names` are the bindings whose uses are wanted. */
  static walk(program: AnyNode, names: ReadonlySet<string>): ScopeFacts {
    const walker = new ScopeWalker(names);
    walker.statements((program as { body: AnyNode[] }).body, walker.module, program);
    walker.facts.references = walker.uses.filter(use => !walker.isShadowed(use));
    return walker.facts;
  }

  /** Imported names live in the module scope, so any inner scope that holds the name shadows it. */
  private isShadowed({ node, scope }: { node: { name: string }; scope: Scope }): boolean {
    for (let at: Scope | null = scope; at && at !== this.module; at = at.parent) {
      if (at.names.has(node.name)) {
        return true;
      }
    }
    return false;
  }

  private statements(list: AnyNode[], scope: Scope, parent: AnyNode): void {
    this.facts.statementLists.push(list);
    for (const statement of list) {
      this.visit(statement, scope, parent);
    }
  }

  private children(node: AnyNode, scope: Scope): void {
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          this.visit(item, scope, node);
        }
      } else {
        this.visit(value, scope, node);
      }
    }
  }

  private visit(value: unknown, scope: Scope, parent: AnyNode): void {
    if (!value || typeof (value as AnyNode).type !== 'string') {
      return;
    }
    const node = value as AnyNode;
    switch (node.type) {
      case 'Identifier':
        if (this.names.has(node.name)) {
          this.uses.push({ node, parent, scope });
        }
        return;
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'BreakStatement':
      case 'ContinueStatement':
        return;
      case 'ExportNamedDeclaration':
        this.visit(node.declaration, scope, node);
        return;
      case 'LabeledStatement':
        this.visit(node.body, scope, node);
        return;
      case 'MetaProperty':
        if (node.meta.name === 'import') {
          this.facts.importMetas.push(node);
        }
        return;
      case 'MemberExpression':
        this.visit(node.object, scope, node);
        if (node.computed) {
          this.visit(node.property, scope, node);
        }
        return;
      case 'Property':
        if (node.computed) {
          this.visit(node.key, scope, node);
        }
        this.visit(node.value, scope, node);
        return;
      case 'MethodDefinition':
      case 'PropertyDefinition':
        if (node.computed) {
          this.visit(node.key, scope, node);
        }
        if (node.type === 'PropertyDefinition' && node.value && !NAMED_BY_FIELD.has(node.value.type)) {
          this.facts.computedFields.push(node);
        }
        this.inFunction(() => this.visit(node.value, scope, node));
        return;
      case 'FunctionDeclaration':
        if (node.id) {
          scope.names.add(node.id.name);
        }
        this.functionLike(node, scope);
        return;
      case 'FunctionExpression': {
        const own = new Scope(scope, false);
        if (node.id) {
          own.names.add(node.id.name);
        }
        this.functionLike(node, own);
        return;
      }
      case 'ReturnStatement':
        if (ScopeWalker.endsInCall(node.argument)) {
          this.facts.tailCallers.push(node);
        }
        this.visit(node.argument, scope, node);
        return;
      case 'ArrowFunctionExpression':
        if (ScopeWalker.endsInCall(node.body)) {
          this.facts.tailCallers.push(node);
        }
        this.functionLike(node, scope);
        return;
      case 'ClassDeclaration':
      case 'ClassExpression': {
        const own = new Scope(scope, false);
        if (node.id) {
          own.names.add(node.id.name);
          if (node.type === 'ClassDeclaration') {
            scope.names.add(node.id.name);
          }
        }
        this.visit(node.superClass, own, node);
        for (const member of node.body.body) {
          this.visit(member, own, node.body);
        }
        return;
      }
      case 'StaticBlock':
        this.inFunction(() => this.statements(node.body, new Scope(scope, true), node));
        return;
      case 'BlockStatement':
        this.statements(node.body, new Scope(scope, false), node);
        return;
      case 'SwitchStatement': {
        this.visit(node.discriminant, scope, node);
        const own = new Scope(scope, false);
        for (const branch of node.cases) {
          this.visit(branch.test, own, branch);
          this.statements(branch.consequent, own, branch);
        }
        return;
      }
      case 'ForOfStatement':
        if (node.await && this.functionDepth === 0) {
          this.facts.topLevelForAwaits.push(node);
        }
        this.children(node, new Scope(scope, false));
        return;
      case 'ForStatement':
      case 'ForInStatement':
        this.children(node, new Scope(scope, false));
        return;
      case 'CatchClause': {
        const own = new Scope(scope, false);
        if (node.param) {
          this.declare(node.param, own, own, node);
        }
        this.visit(node.body, own, node);
        return;
      }
      case 'VariableDeclaration':
        for (const declarator of node.declarations) {
          this.declare(declarator.id, node.kind === 'var' ? scope.varScope : scope, scope, declarator);
          this.visit(declarator.init, scope, declarator);
        }
        return;
      case 'AwaitExpression':
        if (this.functionDepth === 0) {
          this.facts.topLevelAwaits.push(node);
        }
        this.children(node, scope);
        return;
      case 'CallExpression':
      case 'NewExpression':
      case 'TaggedTemplateExpression':
        this.facts.calls.push(node);
        this.children(node, scope);
        return;
      case 'ImportExpression':
        this.facts.dynamicImports.push(node);
        this.children(node, scope);
        return;
      default:
        this.children(node, scope);
    }
  }

  /** Parameters get a scope of their own: a default value does not see the body's declarations. */
  private functionLike(node: AnyNode & { params: AnyNode[]; body: AnyNode }, scope: Scope): void {
    this.inFunction(() => {
      const params = new Scope(scope, true);
      for (const param of node.params) {
        this.declare(param, params, params, node);
      }
      if (node.body.type === 'BlockStatement') {
        this.statements(node.body.body, new Scope(params, true), node.body);
      } else {
        this.visit(node.body, params, node);
      }
    });
  }

  private inFunction(body: () => void): void {
    this.functionDepth++;
    body();
    this.functionDepth--;
  }

  /** Declares a pattern's names in `target`; its defaults and computed keys are read in `scope`. */
  private declare(pattern: AnyNode, target: Scope, scope: Scope, parent: AnyNode): void {
    switch (pattern.type) {
      case 'Identifier':
        target.names.add(pattern.name);
        return;
      case 'AssignmentPattern':
        this.declare(pattern.left, target, scope, pattern);
        this.visit(pattern.right, scope, pattern);
        return;
      case 'RestElement':
        this.declare(pattern.argument, target, scope, pattern);
        return;
      case 'ArrayPattern':
        for (const element of pattern.elements) {
          if (element) {
            this.declare(element, target, scope, pattern);
          }
        }
        return;
      case 'ObjectPattern':
        for (const property of pattern.properties) {
          if (property.type === 'RestElement') {
            this.declare(property.argument, target, scope, property);
          } else {
            if (property.computed) {
              this.visit(property.key, scope, property);
            }
            this.declare(property.value, target, scope, property);
          }
        }
        return;
      default:
        this.visit(pattern, scope, parent);
    }
  }

  /** Whether the last thing an expression does is a call whose result it is. */
  private static endsInCall(node: AnyNode | null | undefined): boolean {
    switch (node?.type) {
      case 'CallExpression':
      case 'TaggedTemplateExpression':
        return true;
      case 'ChainExpression':
        return ScopeWalker.endsInCall(node.expression);
      case 'ConditionalExpression':
        return ScopeWalker.endsInCall(node.consequent) || ScopeWalker.endsInCall(node.alternate);
      case 'LogicalExpression':
        return ScopeWalker.endsInCall(node.right);
      case 'SequenceExpression':
        return ScopeWalker.endsInCall(node.expressions.at(-1));
      default:
        return false;
    }
  }

  /** The names a declared pattern binds, in source order. */
  static namesOf(pattern: AnyNode): string[] {
    const scope = new Scope(null, true);
    new ScopeWalker(new Set()).declare(pattern, scope, scope, pattern);
    return [...scope.names];
  }
}
