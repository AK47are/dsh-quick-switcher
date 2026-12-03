/* Static host module list for the host entry. */

import ask from "./ask/host.js";
import files from "./files/host.js";
import workspacePath from "./workspace-path/host.js";

export const hostModules = [ask, files, workspacePath];
