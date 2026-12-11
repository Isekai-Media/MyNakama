/**
 * The logs folder and the bug report file over HTTP (the daemon half). The daemon says where its
 * logs folder is so the shell can open it, and writes ONE bug report file on request into a folder the user can find.
 * Nothing is sent anywhere: the user attaches the file themselves, and a security problem is pointed at the private
 * route, never at public issues.
 */

/** `GET /api/logs/folder`: the one `<dataDir>/logs` folder the rotating log file writes to. */
export interface LogsFolderView {
  path: string;
}

/** `POST /api/logs/bug-report`: the user says whether this is a security problem before the file is written. */
export interface BugReportRequest {
  security: boolean;
}

/** Where to take the file: a public issue, or the private route for a security problem. */
export interface BugReportShare {
  kind: 'public-issue' | 'private-security';
  /** One plain sentence; for a security problem it names SECURITY.md and never public issues. */
  text: string;
}

export interface BugReportWritten {
  ok: true;
  /** The file written. */
  path: string;
  /** The folder it is in, for "show in folder". */
  folder: string;
  bytes: number;
  /** A plain list of what the file contains, shown before the user shares it. */
  contents: string[];
  /** Always true: the logs can hold what was said to and by the companion. */
  mayHoldConversation: true;
  /** True when an oversized log was cut from its oldest end to fit the cap. */
  cut: boolean;
  share: BugReportShare;
  /** The words above are drafts until the public text is settled. */
  wordingDraft: true;
}

export interface BugReportFailed {
  ok: false;
  /** One plain sentence. */
  message: string;
}

/** The folder under the data dir the reports go to (beside `logs`, never inside it, so the log's own cap holds). */
export const BUG_REPORT_DIR_NAME = 'bug-reports';
/** The stated cap on one report file. */
export const BUG_REPORT_MAX_BYTES = 2 * 1024 * 1024;
