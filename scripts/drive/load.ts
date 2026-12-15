import { BASE_TIMEOUT_MS, type LoadPolicy } from '../../e2e/load-guard';

export function loadLine(policy: LoadPolicy): { factor: number; line: string } {
  const where = `1-min load ${policy.load1.toFixed(1)} on ${policy.cores} cores`;
  if (!policy.enabled) return { factor: 1, line: `${where}; the load guard is off (E2E_LOAD_GUARD=0), so waits are as set` };
  if (policy.high) {
    const factor = policy.timeoutMs / BASE_TIMEOUT_MS;
    return {
      factor,
      line: `${where} is above the soft line ${policy.soft.toFixed(1)}, so every wait is ${factor === 2 ? 'doubled' : `times ${factor}`}, as the e2e harness does`,
    };
  }
  return { factor: 1, line: `${where}, below the soft line ${policy.soft.toFixed(1)}, so waits are as set` };
}
