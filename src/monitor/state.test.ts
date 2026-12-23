import { expect, test } from 'vitest';
import { type DeviceState, nextState } from './state.ts';

// Returns the state after each check
function runChecks(from: DeviceState, checks: ('ok' | 'fail')[]) {
  let current = { state: from, consecutiveFailures: 0 };
  const states: DeviceState[] = [];
  for (const check of checks) {
    current = nextState(current, check === 'ok');
    states.push(current.state);
  }
  return states;
}

test('a new device is UP on its first success', () => {
  expect(runChecks('UNKNOWN', ['ok'])).toEqual(['UP']);
});

test('a new device that never answers stays UNKNOWN until the failure threshold', () => {
  expect(runChecks('UNKNOWN', ['fail', 'fail', 'fail'])).toEqual(['UNKNOWN', 'UNKNOWN', 'DOWN']);
});

test('goes DOWN only after consecutive failures', () => {
  expect(runChecks('UP', ['fail', 'fail', 'fail'])).toEqual(['UP', 'UP', 'DOWN']);
});

test('a success in between resets the failure count', () => {
  expect(runChecks('UP', ['fail', 'fail', 'ok', 'fail', 'fail']).at(-1)).toBe('UP');
});

test('recovers on the first successful check and resets failures', () => {
  expect(nextState({ state: 'DOWN', consecutiveFailures: 3 }, true)).toEqual({
    state: 'UP',
    consecutiveFailures: 0,
  });
});
