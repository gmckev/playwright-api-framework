import type { FullResult, Reporter } from '@playwright/test/reporter';
import { appendFileSync, existsSync, readFileSync, rmSync } from 'fs';
import { SCENARIO_LOG } from './api';

// Adds up the reward of each unique X-Scenario-Code seen during the run.
class ScoreReporter implements Reporter {
  onBegin() {
    rmSync(SCENARIO_LOG, { force: true });
  }

  onEnd(result: FullResult) {
    const rewards = new Map<string, number>();
    if (existsSync(SCENARIO_LOG)) {
      for (const line of readFileSync(SCENARIO_LOG, 'utf8').split('\n')) {
        const [code, reward] = line.split(' ');
        if (code) rewards.set(code, Number(reward));
      }
    }
    const total = [...rewards.values()].reduce((sum, r) => sum + r, 0);

    console.log('\nScenario codes:');
    for (const code of [...rewards.keys()].sort()) {
      console.log(`  ${code.padEnd(28)}${rewards.get(code)}`);
    }
    console.log(`\nUnique codes: ${rewards.size}`);
    console.log(`Total score: ${total}`);
    console.log(`Tests: ${result.status}\n`);

    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Total score: **${total}** (${rewards.size} unique codes)\n`);
    }
  }
}

export default ScoreReporter;
