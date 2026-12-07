import os from "node:os";
import path from "node:path";

export const VERSION = "1.3.5";
/** Where the release file is: the card says how to install, and the README line is checked against this. */
export const INSTALL_URL = `https://github.com/rotemalt/sparelimit/releases/download/v${VERSION}/sparelimit-${VERSION}.tgz`;
/** The public privacy page, named in the optional-count offer. */
export const PRIVACY_URL = "https://rotemalt.github.io/sparelimit/privacy.html";

// Runtime state (live snapshots read by the dashboard) lives here, never in the install dir or git.
export const STATE_DIR = process.env.SPARELIMIT_HOME || path.join(os.homedir(), ".sparelimit");

export const METHOD_FOOTER = "How every number here is computed, and what exact / derived / estimated mean: `sparelimit method`.";
