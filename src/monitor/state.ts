export const deviceStates = ['UNKNOWN', 'UP', 'DOWN'] as const;

export type DeviceState = (typeof deviceStates)[number];

interface StateCounts {
  state: DeviceState;
  consecutiveFailures: number;
}

const DOWN_AFTER_FAILURES = 3;

export function nextState(current: StateCounts, reachable: boolean): StateCounts {
  if (reachable) {
    return { state: 'UP', consecutiveFailures: 0 };
  }

  const consecutiveFailures = current.consecutiveFailures + 1;
  return {
    state: consecutiveFailures >= DOWN_AFTER_FAILURES ? 'DOWN' : current.state,
    consecutiveFailures,
  };
}
