// Runs under Paseo's bundled Electron/Node runtime (or a configured Node runtime).
// The installed client owns daemon discovery/authentication; no credentials reach the browser.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const cliDist = process.env.VIVARIUM_PASEO_CLIENT;
if (!cliDist) throw new Error('VIVARIUM_PASEO_CLIENT is required');
const { connectToDaemon } = await import(pathToFileURL(join(cliDist, 'utils/client.js')).href);
const { selectDaemonTarget } = await import(pathToFileURL(join(cliDist, 'utils/daemon-target.js')).href);
let input = '';
for await (const chunk of process.stdin) input += chunk;
const request = JSON.parse(input);
const client = await connectToDaemon({ target: selectDaemonTarget(
  process.env.VIVARIUM_PASEO_HOME ? { home: process.env.VIVARIUM_PASEO_HOME } : {},
), timeout: 10000 });
try {
  let result;
  if (request.op === 'list') {
    const payload = await client.fetchAgents({ filter: { includeArchived: false } });
    result = payload.entries.map(({ agent }) => ({
      id: agent.id, title: agent.title, provider: agent.provider,
      model: agent.runtimeInfo?.model ?? agent.model, status: agent.status, cwd: agent.cwd,
    }));
  } else {
    const found = await client.fetchAgent({ agentId: request.id });
    if (!found || found.agent.id !== request.id) throw new Error('Exact agent not found');
    const agent = found.agent;
    if (request.op === 'inspect') {
      const timeline = await client.fetchAgentTimeline(agent.id, {
        direction: 'tail', limit: 60, projection: 'projected', timeout: 10000,
      });
      result = {
        agent: {
          id: agent.id, title: agent.title, provider: agent.provider, model: agent.runtimeInfo?.model ?? agent.model,
          cwd: agent.cwd, status: agent.status, archivedAt: agent.archivedAt,
          createdAt: agent.createdAt, updatedAt: agent.updatedAt, pendingPermissions: agent.pendingPermissions,
        },
        items: timeline.entries.map(entry => entry.item)
          .filter(item => item.type === 'user_message' || item.type === 'assistant_message')
          .map(item => ({ type: item.type, text: item.text, messageId: item.messageId })),
      };
    } else if (request.op === 'send') {
      if (agent.archivedAt || agent.status === 'closed') throw new Error('Agent is closed or archived');
      if (agent.pendingPermissions?.length) throw new Error('Resolve the pending request first');
      await client.sendAgentMessage(agent.id, request.text);
      result = { accepted: true };
    } else if (request.op === 'permission') {
      const pending = agent.pendingPermissions?.find(item => item.id === request.requestId);
      if (!pending) throw new Error('Request is no longer pending');
      await client.respondToPermission(agent.id, pending.id, request.response);
      result = { accepted: true };
    } else throw new Error('Unsupported operation');
  }
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, error: error?.message ?? 'Paseo request failed' }));
  process.exitCode = 1;
} finally {
  await client.close();
}
