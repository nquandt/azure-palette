// Harness mock for Ask: a scripted model and the read-only ARM answers it needs.
import type { Mock } from './types.ts';

interface Msg {
  role: string;
  content: string | null;
}

const OWNER = '8e3af657-a8ff-443c-a75c-2fe8c4bcb635';
const READER = 'acdd72a7-3385-48ef-bd42-f606fba81ae7';
const CONTRIB = 'b24988ac-6180-42a0-ab88-20f7382dd24c';

export const askMock: Mock = {
  ask(ctx, request) {
    const messages = ((request as { messages?: Msg[] }).messages ?? []) as Msg[];
    const user = JSON.parse(messages.find((m) => m.role === 'user')?.content ?? '{}') as { resources?: Array<{ id: string; name: string; type: string }> };
    const res = user.resources ?? [];
    const rg = res.find((r) => r.type === 'microsoft.resources/subscriptions/resourcegroups') ?? res[0];
    // First reply: read the role assignments and the activity log of the matched resource group.
    if (!messages.some((m) => m.role === 'tool')) {
      if (!rg) return { role: 'assistant', content: JSON.stringify({ answer: 'I found no resource in your index that the question names.', steps: [], actions: [] }) };
      return {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'call_1', type: 'function', function: { name: 'get_role_assignments', arguments: JSON.stringify({ scope: rg.id }) } },
          { id: 'call_2', type: 'function', function: { name: 'get_activity_log', arguments: JSON.stringify({ scope: rg.id, hours: 1 }) } },
        ],
      };
    }
    // Second reply: the answer.
    ctx.log('ASK mock: final answer');
    const sub = rg!.id.split('/')[2];
    const name = rg!.name;
    return {
      role: 'assistant',
      content: JSON.stringify({
        answer: `Sam has **Reader** on \`${name}\`, so the deployment fails with \`AuthorizationFailed\` on \`Microsoft.Resources/deployments/write\`.\n\nThe activity log shows 3 failed deployments by sam@contoso.com in the last hour. Contributor was removed from the group orders-deployers yesterday.`,
        steps: [
          `Give sam **Contributor** on \`${name}\` (or add sam back to the orders-deployers group).`,
          'Run the deployment again.',
        ],
        actions: [
          { type: 'open', id: rg!.id, page: 'iam', label: `Open access control (IAM) of ${name}` },
          { type: 'open', id: rg!.id, page: 'activity', label: 'Open the activity log' },
          {
            type: 'copy',
            text: `az role assignment create --assignee sam@contoso.com --role Contributor --scope /subscriptions/${sub}/resourceGroups/${name}`,
            label: 'Copy az command',
          },
          // Not in the index: the palette drops this button.
          { type: 'open', id: '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/evil', label: 'Bad' },
        ],
      }),
    };
  },
  arm(_ctx, method, path) {
    if (method !== 'GET') return undefined;
    if (/\/providers\/Microsoft\.Authorization\/roleAssignments\?/i.test(path)) {
      const scope = path.replace('https://management.azure.com', '').split('/providers/Microsoft.Authorization')[0]!;
      const ra = (id: string, role: string, principalType: string) => ({
        id: `${scope}/providers/Microsoft.Authorization/roleAssignments/${id}`,
        properties: { roleDefinitionId: `/providers/Microsoft.Authorization/roleDefinitions/${role}`, principalId: id, principalType, scope },
      });
      return { status: 200, body: { value: [ra('a1b2c3d4-0000-0000-0000-000000000001', READER, 'User'), ra('a1b2c3d4-0000-0000-0000-000000000002', OWNER, 'Group'), ra('a1b2c3d4-0000-0000-0000-000000000003', CONTRIB, 'ServicePrincipal')] } };
    }
    if (/\/providers\/Microsoft\.Insights\/eventtypes\/management\/values\?/i.test(path)) {
      const ev = (min: number, op: string, status: string, caller: string) => ({
        eventTimestamp: new Date(Date.now() - min * 60_000).toISOString(),
        operationName: { value: op, localizedValue: op },
        status: { value: status, localizedValue: status },
        caller,
        resourceId: '/subscriptions/x/resourceGroups/rg-orders-prod/providers/Microsoft.Resources/deployments/orders-api',
        properties: { statusMessage: status === 'Failed' ? '{"error":{"code":"AuthorizationFailed"}}' : '' },
      });
      return { status: 200, body: { value: [ev(5, 'Microsoft.Resources/deployments/write', 'Failed', 'sam@contoso.com'), ev(22, 'Microsoft.Resources/deployments/write', 'Failed', 'sam@contoso.com'), ev(48, 'Microsoft.Resources/deployments/write', 'Failed', 'sam@contoso.com')] } };
    }
    return undefined;
  },
};
