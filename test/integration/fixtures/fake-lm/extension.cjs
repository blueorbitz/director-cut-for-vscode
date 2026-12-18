// TEST ONLY. A scripted language model provider, vendor "dc-fake". Never shipped (test/** is in .vscodeignore).
const vscode = require('vscode');

const info = (id, name, toolCalling, maxInputTokens = 8000) => ({
  id,
  name,
  family: 'dc-fake',
  version: '1',
  maxInputTokens,
  maxOutputTokens: 1000,
  isUserSelectable: true,
  capabilities: { toolCalling }
});

const MODELS = [
  info('tools', 'DC Fake Tools', true),
  info('plain', 'DC Fake Plain', false),
  info('blocked', 'DC Fake Blocked', true),
  info('slow', 'DC Fake Slow', true),
  // Behaves like the AWS Bedrock chat extension: the message after tool calls must hold tool results only.
  info('strict', 'DC Fake Strict Results', true),
  // Echoes the modelOptions it got, so a test can see the output token request.
  info('opts', 'DC Fake Options', true),
  // The scripted crew (test/e2e): answers by role. 'script-slow' waits before each answer so a build can be paused or killed.
  info('script', 'DC Scripted Crew', true, 200000),
  info('script-slow', 'DC Scripted Crew (slow)', true, 200000),
  // A scripted model without tool calling: the product must refuse it.
  info('script-plain', 'DC Scripted No Tools', false, 200000)
];

const textOf = (m) => m.content.filter((p) => p instanceof vscode.LanguageModelTextPart).map((p) => p.value).join('');

const { scriptedReply } = require('./script.cjs');

async function scripted(model, messages, progress, token) {
  if (model.id === 'script-slow') {
    const wait = Number(process.env.DC_LM_DELAY_MS || 1500);
    const end = Date.now() + wait;
    while (Date.now() < end) {
      if (token.isCancellationRequested) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const plain = messages.map((m) => ({
    role: m.role === vscode.LanguageModelChatMessageRole.Assistant ? 'assistant' : 'user',
    parts: m.content.map((p) => {
      if (p instanceof vscode.LanguageModelTextPart) return { type: 'text', text: p.value };
      if (p instanceof vscode.LanguageModelToolCallPart) return { type: 'toolCall', name: p.name, input: p.input };
      if (p instanceof vscode.LanguageModelToolResultPart) return { type: 'toolResult', text: p.content.map((c) => (c instanceof vscode.LanguageModelTextPart ? c.value : '')).join('') };
      return { type: 'other' };
    })
  }));
  const reply = scriptedReply(plain);
  if (process.env.DC_LM_LOG) {
    try {
      require('node:fs').appendFileSync(process.env.DC_LM_LOG, JSON.stringify({ at: new Date().toISOString(), role: reply.role, call: reply.call && reply.call.name, text: reply.text }) + '\n');
    } catch {
      // logging is best effort
    }
  }
  if (reply.text) progress.report(new vscode.LanguageModelTextPart(reply.text));
  if (reply.call) progress.report(new vscode.LanguageModelToolCallPart('call-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6), reply.call.name, reply.call.input));
}

function activate(context) {
  const provider = {
    provideLanguageModelChatInformation: async () => MODELS,
    provideTokenCount: async (_model, text) => (typeof text === 'string' ? text.length : 10),
    provideLanguageModelChatResponse: async (model, messages, options, progress, token) => {
      if (model.id === 'script' || model.id === 'script-slow') return scripted(model, messages, progress, token);
      if (model.id === 'blocked') throw vscode.LanguageModelError.Blocked('scripted block');
      if (model.id === 'opts') {
        progress.report(new vscode.LanguageModelTextPart('OPTS:' + JSON.stringify(options.modelOptions || {})));
        return;
      }
      if (model.id === 'strict') {
        messages.forEach((m, i) => {
          if (m.role !== vscode.LanguageModelChatMessageRole.Assistant || !m.content.some((p) => p instanceof vscode.LanguageModelToolCallPart)) return;
          const next = messages[i + 1];
          if (!next || next.content.some((p) => !(p instanceof vscode.LanguageModelToolResultPart))) {
            throw new Error('Invalid request: Tool call part must be followed by a User message with a LanguageModelToolResultPart with a matching callId.');
          }
        });
      }
      if (model.id === 'slow') {
        for (let i = 0; i < 50; i++) {
          if (token.isCancellationRequested) return;
          progress.report(new vscode.LanguageModelTextPart(`tick${i} `));
          await new Promise((r) => setTimeout(r, 100));
        }
        return;
      }
      const last = messages[messages.length - 1];
      const result = last.content.find((p) => p instanceof vscode.LanguageModelToolResultPart);
      if (result) {
        // Copilot Auto needs a text part next to tool results. Report whether the client kept one.
        const hasText = last.content.some((p) => p instanceof vscode.LanguageModelTextPart && p.value.trim().length > 0);
        const value = result.content.map((p) => p.value).join('');
        progress.report(new vscode.LanguageModelTextPart(`RESULT:${value} hasText:${hasText}`));
        return;
      }
      const prompt = textOf(last);
      if (options.tools && options.tools.some((t) => t.name === 'add_numbers') && /add/i.test(prompt)) {
        progress.report(new vscode.LanguageModelTextPart('Calling the tool. '));
        progress.report(new vscode.LanguageModelToolCallPart('call-1', 'add_numbers', { a: 17, b: 25 }));
        return;
      }
      progress.report(new vscode.LanguageModelTextPart(`fake says: ${prompt}`));
    }
  };
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider('dc-fake', provider));
}

function deactivate() {}
module.exports = { activate, deactivate };
