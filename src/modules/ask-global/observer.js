/* Always-on source observer for the side-question records module. */

import React from "react";

/**
 * Publish the DSH session and workspace snapshots for origin projection.
 *
 * The records module does not depend on the sessions module's runtime, so it
 * subscribes to the same official hooks in its own overlay slot. The published
 * snapshot stays null while this module is switched off or not yet registered.
 */
export function createAskRecordsOriginObserver(shared) {
  return function AskRecordsOriginObserver({ useSessions, useWorkspaces }) {
    const sessions = useSessions((value) => value);
    const workspaces = useWorkspaces((value) => value);
    React.useEffect(() => {
      shared.publish({ sessions, workspaces });
    }, [shared, sessions, workspaces]);
    React.useEffect(() => () => shared.publish(null), [shared]);
    return null;
  };
}
