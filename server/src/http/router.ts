/**
 * The routes of the server, declared without saying what carries a request
 * to them. A {@link Router} only records its declarations; a transport
 * answers them:
 *
 * - Express, for the HTTP server: `toExpress` (`express.ts`) declares them
 *   again on an `express.Router`, which parses, matches and answers;
 * - no server at all: `dispatch` (`dispatch.ts`) runs one call through them
 *   and resolves with its reply.
 *
 * Handlers are written as Express handlers are, against the part of its
 * request and response both transports offer: {@link RouteRequest} and
 * {@link RouteResponse}. Paths are in the syntax of Express 5
 * (`path-to-regexp`).
 */

/** A request's parameters: the text of a `:name`, the decoded segments of a `*name`. */
export type RouteParams = Record<string, string | string[]>;

/** Header values by lower-case name. */
export type RouteHeaders = Record<string, string | string[] | undefined>;

/** The parameters a path names, read from its text; those of a `{…}` group may be missing. */
export type PathParams<Path extends string> =
  string extends Path ? RouteParams
    : Path extends `${infer Before}{${infer Optional}}${infer After}` ? PathParams<Before> & Partial<PathParams<Optional>> & PathParams<After>
      : Path extends `${infer Before}/${infer After}` ? PathParams<Before> & PathParams<After>
        : Path extends `:${infer Name}` ? { [K in Name]: string }
          : Path extends `*${infer Name}` ? { [K in Name]: string[] }
            : {};

export interface RouteRequest<Params = RouteParams> {
  readonly method: string;
  /** Path and query below the mount point: `baseUrl` + `url` is `originalUrl`. */
  readonly url: string;
  /** {@link url} without its query. */
  readonly path: string;
  /** The path the running router is mounted at; empty at the top. */
  readonly baseUrl: string;
  readonly originalUrl: string;
  readonly protocol: string;
  readonly headers: RouteHeaders;
  readonly params: Params;
  /** A name given once is a string, one repeated an array of them; `a[b]` is a name like any other. */
  readonly query: Record<string, any>;
  /** The parsed JSON body; undefined when the request carried none. */
  readonly body: any;
  get(name: string): string | undefined;
  /** `type` when it is the media type of the request's body, else false (null without a body). */
  is(type: string): string | false | null;
}

export interface RouteResponse {
  statusCode: number;
  readonly headersSent: boolean;
  /** The answer was given. */
  readonly writableEnded: boolean;
  /** The answer went out. Still false at `close` when the caller left before it did. */
  readonly writableFinished: boolean;
  readonly destroyed: boolean;
  status(code: number): this;
  setHeader(name: string, value: string | number): this;
  json(value: unknown): this;
  /** Text goes out as HTML and bytes as `application/octet-stream` unless a `Content-Type` was set; an object goes out as JSON. */
  send(body?: unknown): this;
  redirect(status: number, location: string): void;
  /** `finish`: the answer went out. `close`: nothing more will happen to this response, answered or not. */
  on(event: 'finish' | 'close', listener: () => void): this;
}

/** Moves on to the next handler; with an error, to the next one that takes errors. */
export type NextFunction = (error?: unknown) => void;

/** A handler that throws, or whose promise rejects, calls `next` with the reason. */
export type RouteHandler<Params = RouteParams> = (req: RouteRequest<Params>, res: RouteResponse, next: NextFunction) => unknown;

/** Told apart from a {@link RouteHandler} by its four parameters, so all four must be declared. */
export type RouteErrorHandler = (error: any, req: RouteRequest, res: RouteResponse, next: NextFunction) => unknown;

export type RouteMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** What a router was told, in the order it was told: a transport reads these. */
export type RouteDeclaration =
  | { kind: 'route'; method: RouteMethod; path: string | string[]; handlers: RouteHandler<any>[] }
  | { kind: 'mount'; path: string; handler: RouteHandler | RouteErrorHandler | Router };

export class Router {
  readonly declarations: RouteDeclaration[] = [];

  /** Answers `GET`, and `HEAD` with the same headers and no body. */
  get<Path extends string>(path: Path | Path[], ...handlers: RouteHandler<PathParams<Path>>[]): this {
    return this.route('get', path, handlers);
  }

  post<Path extends string>(path: Path | Path[], ...handlers: RouteHandler<PathParams<Path>>[]): this {
    return this.route('post', path, handlers);
  }

  put<Path extends string>(path: Path | Path[], ...handlers: RouteHandler<PathParams<Path>>[]): this {
    return this.route('put', path, handlers);
  }

  patch<Path extends string>(path: Path | Path[], ...handlers: RouteHandler<PathParams<Path>>[]): this {
    return this.route('patch', path, handlers);
  }

  delete<Path extends string>(path: Path | Path[], ...handlers: RouteHandler<PathParams<Path>>[]): this {
    return this.route('delete', path, handlers);
  }

  /** Runs a handler, or another router, for every request below `path` (everything, without one), whatever its method. */
  use(handler: RouteHandler | Router): this;
  use(handler: RouteErrorHandler): this;
  use(path: string, handler: RouteHandler | Router): this;
  use(path: string, handler: RouteErrorHandler): this;
  use(...args: [RouteHandler | RouteErrorHandler | Router] | [string, RouteHandler | RouteErrorHandler | Router]): this {
    const [path, handler] = args.length === 1 ? ['/', args[0]] as const : args;
    this.declarations.push({ kind: 'mount', path, handler });
    return this;
  }

  private route(method: RouteMethod, path: string | string[], handlers: RouteHandler<any>[]): this {
    this.declarations.push({ kind: 'route', method, path, handlers });
    return this;
  }
}
