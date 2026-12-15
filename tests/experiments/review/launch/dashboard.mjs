export function dashboard(workspace) {
  return {
    heading: `Workpace: ${workspace.name}`,
    status: `Refreshed: ${new Date(workspace.lastSuccess).toISOString()}`,
    setup: '/setup',
  };
}
