// The existing backend-only workflow holds the project-scoped read credential.
import { execFileSync } from 'node:child_process';

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const dispatch = gh(['workflow', 'run', 'ios-testflight.yml', '--ref', 'main', '-f', 'backend_check_only=true']);
const runId = dispatch.match(/actions\/runs\/(\d+)/)?.[1];
if (!runId) throw new Error('Could not identify the dispatched backend check: ' + dispatch);
console.log(dispatch);
execFileSync('gh', ['run', 'watch', runId, '--exit-status', '--interval', '20'], { stdio: 'inherit' });
const { headSha, jobs } = JSON.parse(gh(['run', 'view', runId, '--json', 'headSha,jobs']));
if (
  headSha !== process.argv[2] ||
  !jobs.some((job) => job.name === 'verify_backend' && job.conclusion === 'success') ||
  !jobs.some((job) => job.name === 'build_and_submit' && job.conclusion === 'skipped')
) {
  throw new Error('Backend-only verification did not pass for the release commit.');
}
