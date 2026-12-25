// The one way the frontend talks to the backend. Every failure becomes an
// ApiError: the server's problem details as sent, or the page's own — rcman not
// reached, the sign-in ended, or an answer it could not read — which is also
// reported to rcman (clientErrors.ts).
import { noteFailure, requeue, takeReports } from "./clientErrors";
import { m } from "./messages";
import { PROTOCOL } from "./terminalSocket";

// The page's own codes: rcman was not reached, the sign-in has ended, rcman
// answered in a way the page does not understand, or a file opened did not arrive whole.
const CUT_SHORT = "cut_short";
export const UNREACHABLE = "unreachable";
export const SIGNED_OUT = "signed_out";
// The problem rcman answers a request with no identity with (backend/rcman/identity.py).
const NOT_AUTHENTICATED = "not_authenticated";
export const UNEXPECTED_RESPONSE = "unexpected_response";
// How long a report may take to send before it is given up, to be sent later.
export const REPORT_TIMEOUT_MS = 10_000;
// The statuses at which an answer that is not JSON is the proxy in front of
// rcman saying it could not reach it; rcman's own answers are JSON.
const PROXY_FAILED = new Set([502, 503, 504]);

export type FieldError = { field: string; message: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public title: string,
    public errors: FieldError[] = [],
    public extra: Record<string, unknown> = {},
  ) {
    super(title);
  }
}

type Query = Record<string, string | number | boolean | undefined>;

// A path with its query: a value undefined is left out, and so is an empty one, but for those
// named in `kept`, as a workspace's files' path, which is empty for the top.
function withQuery(path: string, query?: Query, kept: readonly string[] = []): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && (value !== "" || kept.includes(key))) params.set(key, String(value));
  }
  return params.size ? `${path}?${params}` : path;
}
// The query value of the Files tab's requests that names the path, given even when empty.
const FILES_PATH = ["path"];

// Where files are asked for: a workspace's (backend/rcman/routers/files.py), and those of the
// space everyone shares (routers/shared.py), each the base of `api.files` and `downloadUrl`.
export const filesOf = (workspace: number) => `/api/workspaces/${workspace}/files`;
export const SHARED_FILES = "/api/shared/files";

// The address of a download, which the browser itself asks for (browser.download), so that it
// saves the answer as it streams in: a file's or a folder's path, or the selection that
// `api.files.checkChosen` answered.
export const downloadUrl = (base: string, what: { path: string } | { selection: string }) =>
  withQuery(`${base}/download`, what, FILES_PATH);

// Problem details as the server sent them, in a failed response or in an
// answer that reports one, as an ApiError.
export function problemFrom(data: unknown, status: number): ApiError {
  const {
    status: _status,
    code,
    title,
    errors,
    type: _type,
    ...extra
  } = (data ?? {}) as Record<string, unknown>;
  void _status;
  void _type;
  return new ApiError(
    status,
    typeof code === "string" ? code : UNEXPECTED_RESPONSE,
    typeof title === "string" ? title : m.unexpectedResponse,
    Array.isArray(errors) ? (errors as FieldError[]) : [],
    extra,
  );
}

// A request; a quiet one, reporting failures itself, neither notes a failure
// nor sends the reports. With `blob` a good answer is its bytes, a Blob of the answer's type, and
// `signal` ends the request: that is no failure, and what it rejects with is the signal's reason.
async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  query?: Query,
  {
    quiet = false,
    kept = [],
    blob = false,
    signal,
  }: { quiet?: boolean; kept?: readonly string[]; blob?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const url = withQuery(path, query, kept);
  // Written before anything is sent: a body that cannot be written is the page's fault. A file
  // is sent as it is, which the browser streams from the disk.
  const raw = body instanceof Blob;
  const sent = body === undefined || raw ? undefined : JSON.stringify(body);
  const started = performance.now();
  const note = (kind: string, cause: unknown, answer?: Response) => {
    if (quiet) return;
    const status = answer?.status;
    const contentType = answer?.headers.get("content-type");
    noteFailure({
      kind,
      method,
      path,
      status,
      contentType,
      elapsedMs: performance.now() - started,
      cause,
    });
  };
  // A report is given up after REPORT_TIMEOUT_MS, so that one never answered
  // does not hold up those after it.
  const abort = new AbortController();
  const timer = quiet ? setTimeout(() => abort.abort(), REPORT_TIMEOUT_MS) : undefined;
  let response: Response | undefined;
  let text: string;
  try {
    response = await fetch(url, {
      method,
      credentials: "same-origin",
      // Signed out, the proxy in front of rcman redirects to sign in, elsewhere;
      // rcman's own routes never redirect.
      redirect: "manual",
      headers: raw
        ? { "content-type": "application/octet-stream" }
        : sent === undefined
          ? {}
          : { "content-type": "application/json" },
      body: raw ? body : sent,
      signal: signal ?? abort.signal,
    });
    if (response.type === "opaqueredirect") {
      note(SIGNED_OUT, undefined);
      throw new ApiError(0, SIGNED_OUT, m.signedOut);
    }
    if (blob && response.ok) {
      const bytes = await response.blob();
      void sendReports();
      return bytes as T;
    }
    text = await response.text();
  } catch (cause) {
    if (cause instanceof ApiError || signal?.aborted) throw cause;
    // an answer begun and cut: rcman, which cut it, logged why
    if (blob && response?.ok) throw new ApiError(response.status, CUT_SHORT, m.filesOpenCut);
    note(UNREACHABLE, cause, response);
    throw new ApiError(response?.status ?? 0, UNREACHABLE, m.unreachable);
  } finally {
    clearTimeout(timer);
  }
  const { status } = response;
  let data: unknown;
  let unreadable: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch (cause) {
    unreadable = cause;
  }
  if (!response.ok) {
    if (data === undefined && PROXY_FAILED.has(status)) {
      note(UNREACHABLE, unreadable, response);
      throw new ApiError(status, UNREACHABLE, m.unreachable);
    }
    const problem = problemFrom(data, status);
    if (problem.code === UNEXPECTED_RESPONSE) note(UNEXPECTED_RESPONSE, unreadable, response);
    // An ended or refused Microsoft session reaches rcman itself, which answers that no one is
    // signed in: the same ended sign-in as the proxy's redirect above.
    if (problem.code === NOT_AUTHENTICATED) {
      note(SIGNED_OUT, undefined, response);
      throw new ApiError(status, SIGNED_OUT, m.signedOut);
    }
    throw problem;
  }
  if (unreadable !== undefined) {
    note(UNEXPECTED_RESPONSE, unreadable, response);
    throw new ApiError(status, UNEXPECTED_RESPONSE, m.unexpectedResponse);
  }
  if (!quiet) void sendReports();
  return data as T;
}

// The sender sending now, if one is; each is numbered, so that one the tests
// forgot (forgetSending) stops at its next report.
let sending: number | null = null;
let senders = 0;

// The failures noted, sent to rcman one at a time, by one sender at a time,
// until none are left. A report rcman refuses is dropped; once rcman is not
// reached, or the sign-in has ended, it and those not yet sent wait for the
// next request that works.
async function sendReports() {
  if (sending !== null) return;
  const sender = ++senders;
  sending = sender;
  try {
    for (let reports = takeReports(); reports.length > 0; reports = takeReports()) {
      for (const [i, report] of reports.entries()) {
        if (sending !== sender) return;
        try {
          await request("POST", "/api/client-errors", report, undefined, { quiet: true });
        } catch (error) {
          if (
            error instanceof ApiError &&
            (error.code === UNREACHABLE || error.code === SIGNED_OUT)
          ) {
            // A sender forgotten meanwhile drops what it holds.
            if (sending === sender) requeue(reports.slice(i));
            return;
          }
        }
      }
    }
  } finally {
    if (sending === sender) sending = null;
  }
}

// Forgets the sender sending now, for the tests.
export function forgetSending() {
  sending = null;
}

// The address of a workspace's terminal, beside the page: wss for a page on https.
export function terminalUrl(workspace: number, at: Location = window.location): string {
  const scheme = at.protocol === "https:" ? "wss:" : "ws:";
  const query = new URLSearchParams({ [PROTOCOL.query]: String(workspace) });
  return `${scheme}//${at.host}${PROTOCOL.path}?${query}`;
}

// The Terminal tab's WebSocket to a workspace's shell, its binary frames read as bytes. A
// refused upgrade only closes it, telling the page no more; src/Terminal.tsx notes that.
function openTerminal(workspace: number): WebSocket {
  const socket = new WebSocket(terminalUrl(workspace));
  socket.binaryType = "arraybuffer";
  return socket;
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query),
  // A read that is expected to fail for a while, as across a restart of rcman: its failures
  // are the caller's to judge, so it notes none and sends no reports.
  poll: <T>(path: string, query?: Query) =>
    request<T>("GET", path, undefined, query, { quiet: true }),
  post: <T>(path: string, body: unknown = {}) => request<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  delete: <T>(path: string, query?: Query) => request<T>("DELETE", path, undefined, query),
  openTerminal,
  // Files, at the base address of a workspace's or the shared space's (filesOf, SHARED_FILES): a
  // folder listed, or the one a file is in by the file's path, either from the top or in full, as a
  // link has it, a download looked at before it starts, of one path or of several entries of a
  // folder, a file opened in the page, its bytes typed as the server judged them, until `signal`
  // ends it, entries of a folder deleted, and a file uploaded into a folder, its body the file as
  // it is; with no progress, since only fetch can be told not to follow the sign-in's redirect.
  files: {
    list: <T>(base: string, path: string) =>
      request<T>("GET", base, undefined, { path }, { kept: FILES_PATH }),
    check: <T>(base: string, path: string) =>
      request<T>("GET", `${base}/download/check`, undefined, { path }, { kept: FILES_PATH }),
    checkChosen: <T>(base: string, path: string, names: string[]) =>
      request<T>("POST", `${base}/download/check`, { path, names }),
    open: (base: string, path: string, signal: AbortSignal) =>
      request<Blob>(
        "GET",
        `${base}/open`,
        undefined,
        { path },
        {
          kept: FILES_PATH,
          blob: true,
          signal,
        },
      ),
    remove: <T>(base: string, path: string, names: string[]) =>
      request<T>("POST", `${base}/delete`, { path, names }),
    upload: <T>(base: string, path: string, file: File, overwrite: boolean) =>
      request<T>(
        "PUT",
        base,
        file,
        { path, name: file.name, overwrite },
        {
          kept: FILES_PATH,
        },
      ),
  },
};
