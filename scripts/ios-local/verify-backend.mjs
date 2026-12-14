// The existing backend-only workflow holds the project-scoped read credential.
import { execFileSync } from 'node:child_process';

const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const dispatch = gh(['workflow', 'run', 'testflight-backend.yml', '--ref', 'main']);
const runId = dispatch.match(/actions\/runs\/(\d+)/)?.[1];
if (!runId) throw new Error('Could not identify the dispatched backend check: ' + dispatch);
console.log(dispatch);
execFileSync('gh', ['run', 'watch', runId, '--exit-status', '--interval', '20'], { stdio: 'inherit' });
const { headSha, jobs } = JSON.parse(gh(['run', 'view', runId, '--json', 'headSha,jobs']));
if (
  headSha !== process.argv[2] ||
  jobs.length !== 1 ||
  jobs[0].name !== 'verify_backend' ||
  jobs[0].conclusion !== 'success'
) {
  throw new Error('Backend-only verification did not pass for the release commit.');
}
